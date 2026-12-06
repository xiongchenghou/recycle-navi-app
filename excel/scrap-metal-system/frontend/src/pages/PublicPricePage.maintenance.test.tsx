// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, cleanup } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PublicPricePage from './PublicPricePage';
import { publicPriceApi } from '../api/publicPrices';
import { useLayoutStore } from '../stores/useLayoutStore';

/**
 * 管理画面（/public-prices）の保守入口としての描画。
 *
 * <p>Excel 紧急モード（開閉・一次性 code・毎時提醒）は 2026-10-23 に機能ごと撤去した
 * （大王裁定）。この画面にはもう緊急モードのカードも状態の問い合わせも無い。</p>
 */

vi.mock('../api/publicPrices', () => ({
  publicPriceApi: {
    getStatus: vi.fn(),
    getRollbackTargets: vi.fn(),
    getRevisionGaps: vi.fn(),
    getCandidate: vi.fn(),
    getDiff: vi.fn(),
  },
}));

vi.mock('react-hot-toast', () => ({
  default: { success: vi.fn(), error: vi.fn() },
  toast: { success: vi.fn(), error: vi.fn() },
}));

const getStatus = vi.mocked(publicPriceApi.getStatus);
const getRollbackTargets = vi.mocked(publicPriceApi.getRollbackTargets);
const getRevisionGaps = vi.mocked(publicPriceApi.getRevisionGaps);

const STATUS = {
  publisherEnabled: false,
  publisherReadiness: 'DISABLED',
  headStatus: null,
  headRevision: null,
  mappingConfirmed: false,
  mappingVersion: null,
  coveredPublicItems: 0,
  controlledCount: 0,
  globalPriceVersion: 0,
  candidateId: null,
} as never;

async function renderPage() {
  await act(async () => {
    // ⚠️ `<MemoryRouter>` が要る。2026-08-18 に見出しを共通の `PageHeader` へ寄せた際、
    //    `PageHeader` → `BackButton` が `useLocation()` / `useNavigate()` を使うようになり、
    //    裸で render すると "useLocation() may be used only in the context of a <Router>"
    //    で 6 例まとめて落ちた。**本番コードの問題ではなく、この試験だけが素で描いていた**
    //    （全ページの中でページ丸ごとを描く試験はここだけ）。
    render(
      <MemoryRouter>
        <PublicPricePage />
      </MemoryRouter>,
    );
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  getStatus.mockResolvedValue({ data: STATUS } as never);
  getRollbackTargets.mockResolvedValue({ data: [] } as never);
  getRevisionGaps.mockResolvedValue({ data: [] } as never);
});

afterEach(() => cleanup());

describe('管理画面: 保守入口', () => {
  it('中文表示でも保守入口を示し、撤去した緊急モードの操作は出さない', async () => {
    useLayoutStore.setState({ locale: 'zh-CN' });

    await renderPage();

    expect(screen.getByText('官网公开价格管理')).toBeTruthy();
    expect(screen.getByText('管理员维护工具／日常价格公开请使用商品价格中心')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '开启模式' })).toBeNull();
    expect(
      (screen.getByRole('button', { name: '根据当前价格生成草稿' }) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  it('旧画面を保守ツールと明示し、草稿作成と rollback の日常 CTA を無条件で止める', async () => {
    getStatus.mockResolvedValue({ data: Object.assign({}, STATUS, { canPublish: true }) } as never);
    getRollbackTargets.mockResolvedValue({
      data: [{
        revision: 12,
        checksum: 'abc',
        effectiveAt: '2026-08-20T10:00:00+09:00',
        reason: '確認用',
        actorLoginCode: 'admin',
      }],
    } as never);

    await renderPage();

    expect(screen.getByText('管理者向け保守ツール／日常の価格公開は商品価格センターで行います')).toBeTruthy();
    expect(screen.getByText(/草稿作成・プレビュー発行・最終公開・ロールバック/)).toBeTruthy();
    expect((screen.getByRole('button', { name: '現在の価格から草稿を作る' }) as HTMLButtonElement).disabled)
      .toBe(true);
    expect((screen.getByRole('button', { name: 'この版へ戻す候補を作る' }) as HTMLButtonElement).disabled)
      .toBe(true);
  });
});
