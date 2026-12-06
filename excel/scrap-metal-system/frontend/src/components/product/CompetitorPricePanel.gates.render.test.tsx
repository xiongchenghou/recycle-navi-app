// @vitest-environment jsdom
//
// 自社品目が特定できていない競合品目（旧 C 区）を開いても落ちないこと。
//
// なぜ要るか: 2026-08-29 の最終査読まで、後端の `GET /competitor-prices/latest` は
// `comparable` / `failedGates` を**一度も詰めていなかった**。型の上では
// `failedGates: string[]`（非 null）なので tsc も lint も何も言わないが、実際に届くのは
// `undefined` で、この表を開いた瞬間 `item.failedGates.length` が TypeError を投げ、
// **この画面が丸ごと白画面**になっていた。
//
// 後端は直した（CompetitorPriceScraperServiceLatestTest が固定）。ここで守るのは
// **もう一段下の約束**: この画面の仕事は「なぜ比較できないか」を説明することなので、
// その説明が欠けているときに自分が落ちてはいけない。説明できないのと落ちるのは別。
//
// 2026-08-30: 品目1行・競合3列の比較表へ改造したのに合わせ、自社品目名の候補すら無い行
// （並べる列が無い）だけを「自社品目が特定できていない競合品目」という別表に残した
// （旧「C区：比較の根拠にならない品目」を分割 — 名前の候補がある C 区行は新しい比較表の
// 「参考のみ」区分へ移った）。このテストが検証する「欠けていても落ちない」は変わらない。

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor, fireEvent } from '@testing-library/react';
import type { CompetitorPriceDTO } from '../../api/competitorPrices';

const getLatestAllMock = vi.fn();

vi.mock('../../api/competitorPrices', () => ({
  competitorPriceApi: {
    getLatestAll: (...a: unknown[]) => getLatestAllMock(...a),
    fetchAll: () => Promise.resolve({ data: {} }),
  },
  competitorSettingApi: {
    list: () => Promise.resolve({ data: [{ code: 'SUNBEAM', name: 'サンビーム', enabled: true, sortOrder: 1, updatedAt: null, updatedBy: null }] }),
    setEnabled: vi.fn(),
  },
}));
vi.mock('../../api/products', () => ({ productApi: { update: () => Promise.resolve({ data: {} }) } }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('../../stores/useProductStore', () => {
  const state = { products: [], categories: [], fetchProducts: vi.fn(), fetchCategories: vi.fn() };
  return { useProductStore: Object.assign((sel: (s: unknown) => unknown) => sel(state), { getState: () => state }) };
});
vi.mock('../../stores/useAuthStore', () => ({
  useAuthStore: (sel: (s: unknown) => unknown) => sel({ operatorName: 'テスト太郎' }),
}));

import CompetitorPricePanel from './CompetitorPricePanel';
import { useLayoutStore } from '../../stores/useLayoutStore';

/** 後端が 7 項目を詰め忘れた形の 1 行（2026-08-29 以前に本当に届いていた形） */
const rowWithoutGateFields = {
  id: 1,
  competitorCode: 'SUNBEAM',
  competitorName: 'サンビーム',
  productName: '雑線A',
  mappedProductName: null,
  price: 709,
  previousPrice: null,
  priceChange: null,
  priceDate: '2026-08-29',
  ourPrice: null,
  priceDiff: null,
  ourProductId: null,
  prefecture: null,
  taxBasis: null,
  priceForm: null,
  sourceUpdatedAt: null,
  normalizedPrice: null,
  // comparable / failedGates は<b>キーごと存在しない</b> — 型の穴をそのまま再現する
} as unknown as CompetitorPriceDTO;

beforeEach(() => {
  useLayoutStore.setState({ locale: 'ja-JP' });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('CompetitorPricePanel: ゲート情報が欠けていても落ちない', () => {
  it('failedGates が undefined でも C 区を開ける（旧実装は TypeError で白画面）', async () => {
    getLatestAllMock.mockResolvedValue({ data: [rowWithoutGateFields] });

    render(<CompetitorPricePanel />);

    // mappedProductName が無いので「対応する自社品目なし」へ落ちる。既定で畳まれている
    const zoneC = await screen.findByRole('button', { name: /対応する自社品目なし/ });
    expect(zoneC.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText('雑線A')).toBeNull();

    // ここが以前の事故現場。開くと failedGates を触る
    fireEvent.click(zoneC);

    await waitFor(() => expect(zoneC.getAttribute('aria-expanded')).toBe('true'));
    // 落ちずに行が描かれていること（白画面になっていたら見つからない）
    // デスクトップ表とモバイルカードは同じデータを描く。jsdom は media query を評価しないため両方が在る。
    expect(screen.getAllByText('雑線A').length).toBeGreaterThan(0);
  });

  it('failedGates が詰まっていれば理由を行ごとに書く（守りが説明を握り潰していない）', async () => {
    getLatestAllMock.mockResolvedValue({
      data: [{
        ...rowWithoutGateFields,
        comparable: false,
        failedGates: ['REGION', 'PRICE_FORM'],
      } as unknown as CompetitorPriceDTO],
    });

    render(<CompetitorPricePanel />);
    fireEvent.click(await screen.findByRole('button', { name: /対応する自社品目なし/ }));

    await waitFor(() =>
      expect(screen.getByText('地域が違う（県外の相場は根拠にできません）')).toBeTruthy());
    expect(screen.getByText('下限表示（確定価格ではありません）')).toBeTruthy();
  });
});
