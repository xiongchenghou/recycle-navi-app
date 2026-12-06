// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor, fireEvent, cleanup, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import PurchaseMatrixPage from './PurchaseMatrixPage';
import { purchaseMatrixApi } from '../api/purchaseMatrix';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { PurchaseMatrixResponse } from '../types';

vi.mock('../api/purchaseMatrix', () => ({
  purchaseMatrixApi: {
    getMatrix: vi.fn(),
    getBreakdown: vi.fn(),
    getCoverage: vi.fn(),
    getMisfiled: vi.fn(),
    getCellSlips: vi.fn(),
    getSuppliers: vi.fn().mockResolvedValue({ data: [] }),
  },
}));

vi.mock('../api/cashManagement', () => ({
  cashApi: { cancelLedgerEntry: vi.fn(), getLedgerQuantitySummary: vi.fn().mockResolvedValue({ data: { quantityBreakdown: { quantities: [], unknownUnitRows: 0, missingDetailSlips: 0 } } }) },
}));

const getMatrix = vi.mocked(purchaseMatrixApi.getMatrix);
const getBreakdown = vi.mocked(purchaseMatrixApi.getBreakdown);
const getCoverage = vi.mocked(purchaseMatrixApi.getCoverage);
const getMisfiled = vi.mocked(purchaseMatrixApi.getMisfiled);

function sampleResponse(): PurchaseMatrixResponse {
  const result: PurchaseMatrixResponse = {
    products: ['鉄くず', '上雑品'],
    rows: [
      {
        // ⚠️ ハードコードした日付は使わない — ページの既定 dateFrom(daysAgoStr(13))から
        // daysAgoStr(20)を除いた「バケットが選択範囲の外にはみ出すクランプ検証テスト」を
        // 追加した際、この行のバケットが範囲外に落ちると通常のドリルダウンテストまで
        // クランプの影響を受けて実行日ごとに壊れる/直る、を繰り返す(2026-09-02 実測で発覚: 4日後の
        // 2026-09-06 から機械的に赤くなる状態だった)。daysAgoStr(5) は既定範囲の中央に近く、
        // 両端から数日ぶんの余裕があるので実行日に依らず常に範囲内に収まる。
        bucketLabel: daysAgoStr(5),
        bucketStart: daysAgoStr(5),
        bucketEnd: daysAgoStr(5),
        cells: {
          '鉄くず': { weight: 3617.6, amount: 101292.8, count: 12, avgUnitPrice: 28 },
          '上雑品': { weight: 389.5, amount: 20254, count: 3, avgUnitPrice: 52 },
        },
        totalWeight: 4007.1,
        totalAmount: 121546.8,
        totalCount: 15,
        avgUnitPrice: 30.33,
      },
    ],
    productTotals: [
      { productName: '鉄くず', unit: 'kg', totalWeight: 3617.6, totalAmount: 101292.8, avgUnitPrice: 28, prevPeriodDeltaPct: 12.5, prevPeriodUnitPriceDeltaPct: 2.1, unitPriceEligible: true, category: '鉄類', categoryConflict: false },
      { productName: '上雑品', unit: 'kg', totalWeight: 389.5, totalAmount: 20254, avgUnitPrice: 52, prevPeriodDeltaPct: -4.2, prevPeriodUnitPriceDeltaPct: -1.5, unitPriceEligible: true, category: '鉄類', categoryConflict: false },
    ],
    grand: { totalWeight: 4007.1, totalAmount: 121546.8, totalCount: 15, prevPeriodDeltaPct: 8.1, avgUnitPrice: 30.33, prevPeriodUnitPriceDeltaPct: 2.0 },
    categoryTotals: [],
  };
  const quantities = (quantity: number) => ({ quantityBreakdown: { quantities: [{ unit: 'kg', quantity }], unknownUnitRows: 0, missingDetailSlips: 0 } });
  Object.assign(result.grand, quantities(4007.1));
  Object.assign(result.rows[0], quantities(4007.1));
  Object.assign(result.rows[0].cells['鉄くず'], quantities(3617.6));
  Object.assign(result.rows[0].cells['上雑品'], quantities(389.5));
  result.productTotals.forEach(total => Object.assign(total, quantities(total.totalWeight)));
  return result;
}

/**
 * 升目(データ行の <td>)は品目名テキストを持たない(品目名は列見出し <th> にしかない —
 * 実測: `screen.findByText('鉄くず')` は <th> に一意ヒットし、クリックしても何も起きない)。
 * 行ラベルセルから <tr> を辿り、products の並び順で該当列の <td> を直接クリックする。
 */
async function clickProductCell(bucketLabel: string, productIndex: number): Promise<void> {
  const labelCell = await screen.findByText(bucketLabel);
  const row = labelCell.closest('tr') as HTMLTableRowElement;
  // 先頭列(index 0)は期間ラベル。品目列は其の次から products の並び順。
  fireEvent.click(within(row).getAllByRole('button')[productIndex]);
}

/**
 * PurchaseMatrixPage.tsx 内の非公開 daysAgoStr() と同じ計算をここで再現する。
 * ページの既定 dateFrom はこの関数の呼び出し結果そのもの(daysAgoStr(13))なので、
 * クランプ後に期待する値もこの関数で計算する(ハードコードした日付だと実行日によって
 * 範囲内/範囲外が入れ替わってしまう)。
 */
function daysAgoStr(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

beforeEach(() => {
  // ⚠️ 既定言語は zh-CN(大王の指示 2026-09-01)。ボタン文言のアサーションは
  // 言語ごとに文字が違う(例: 金額/金额)ので、`LedgerStatsPanel.render.test.tsx` と
  // 同じ作法でロケールを明示的に固定する — 固定しないと既定(zh-CN)で描画され、
  // 日本語の文字列を探すアサーションが本物のバグではない理由で落ちる。
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  useLayoutStore.setState({ locale: 'ja-JP' });
  getMatrix.mockReset().mockResolvedValue({ data: sampleResponse() } as never);
  getBreakdown.mockReset().mockResolvedValue({ data: [] } as never);
  getCoverage.mockReset().mockResolvedValue({ data: { totalDays: 1, coveredDays: 1, missingDays: 0 } } as never);
  // 二重計上の警示。0件 = 帯を出さない既定
  getMisfiled.mockReset().mockResolvedValue({
    data: { includedCount: 0, includedAmount: 0, excludedCount: 0, excludedAmount: 0, rows: [] },
  } as never);
});

// ⚠️ このファイルの3テストは同じ文言(「月」等の1文字ボタン)を描画するため、
// 前のテストの DOM が残ったままだと getByRole が複数ヒットして誤って落ちる。
// 他の render.test.tsx と同じ作法で明示的に片付ける。
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('PurchaseMatrixPage', () => {
  it('読み込み後、総量ヒーローカードと升目の品目列が表示される', async () => {
    render(<MemoryRouter><PurchaseMatrixPage /></MemoryRouter>);
    await waitFor(() => expect(getMatrix).toHaveBeenCalled());
    // ⚠️ このリポジトリに @testing-library/jest-dom は入っていない
    // (grep 実測・他の render.test.tsx も全て toBeTruthy() 系で統一)ので
    // toBeInTheDocument() は使わない — 使うと「Invalid Chai property」で無条件に落ちる。
    expect(await screen.findByText('鉄くず')).toBeTruthy();
    expect(screen.getByText('上雑品')).toBeTruthy();
    // 総量ヒーローカードに合計重量が出る(4007.1kg → カンマ区切り表示のどこかに現れる)
    expect(screen.getAllByText(/4,007/).length).toBeGreaterThan(0);
  });

  it('金額切替を押すと升目の表示が金額へ変わる', async () => {
    render(<MemoryRouter><PurchaseMatrixPage /></MemoryRouter>);
    await waitFor(() => expect(getMatrix).toHaveBeenCalled());
    await screen.findByText('鉄くず');
    fireEvent.click(screen.getByRole('button', { name: /金額/ }));
    // 101,292 は鉄くずの金額。切替後に表示されること。
    // ⚠️ このサンプルは期間内が1行だけなので、行のセルと品目の計(合計行)が
    // 同じ値になり両方に "101,292" が出る — 意図した二重表示であって不具合ではない
    // (最初のテストの合計重量アサーションと同じ理由で getAllByText を使う)。
    await waitFor(() => expect(screen.getAllByText(/101,292/).length).toBeGreaterThan(0));
  });

  it('粒度を「月」に切替えると getMatrix が granularity=month で呼ばれ直す', async () => {
    render(<MemoryRouter><PurchaseMatrixPage /></MemoryRouter>);
    await waitFor(() => expect(getMatrix).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: '月' }));
    await waitFor(() =>
      expect(getMatrix).toHaveBeenLastCalledWith(
        expect.any(String), expect.any(String), 'month'));
  });

  it('升目をクリックすると、その期間・品目の伝票がドリルダウンパネルに出る', async () => {
    vi.mocked(purchaseMatrixApi.getCellSlips).mockResolvedValue({
      data: [
        {
          entryId: 51, slipId: 900, slipNo: 51879, customerName: '田中工業',
          entryDate: '2026-08-23', paymentMethod: 'CASH',
          netWeight: 3617.6, amount: 101292.8, unit: 'kg',
        },
      ],
    } as never);

    render(<MemoryRouter><PurchaseMatrixPage /></MemoryRouter>);
    await waitFor(() => expect(getMatrix).toHaveBeenCalled());
    await clickProductCell(daysAgoStr(5), 0); // 0 = '鉄くず'(products[0])

    // ⚠️ このリポジトリに @testing-library/jest-dom は入っていない
    // (このファイル冒頭の既存コメントと同じ実測結果)ので toBeInTheDocument() は使わない。
    expect(await screen.findByText('田中工業')).toBeTruthy();
    expect(purchaseMatrixApi.getCellSlips).toHaveBeenCalledWith(daysAgoStr(5), daysAgoStr(5), '鉄くず');
  });

  it('ドリルダウンパネルの「外す」を押すと cancelLedgerEntry が呼ばれ、升目が再読込される', async () => {
    const { cashApi } = await import('../api/cashManagement');
    vi.mocked(purchaseMatrixApi.getCellSlips).mockResolvedValue({
      data: [{
        entryId: 51, slipId: 900, slipNo: 51879, customerName: '田中工業',
        entryDate: '2026-08-23', paymentMethod: 'CASH',
        netWeight: 3617.6, amount: 101292.8, unit: 'kg',
      }],
    } as never);
    vi.mocked(cashApi.cancelLedgerEntry).mockResolvedValue({ data: { warning: null } } as never);

    render(<MemoryRouter><PurchaseMatrixPage /></MemoryRouter>);
    await waitFor(() => expect(getMatrix).toHaveBeenCalled());
    await clickProductCell(daysAgoStr(5), 0); // 0 = '鉄くず'(products[0])
    await screen.findByText('田中工業');

    const before = getMatrix.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: /外す/ }));
    expect(cashApi.cancelLedgerEntry).not.toHaveBeenCalled();
    fireEvent.change(screen.getByTestId('ledger-cancel-reason'), { target: { value: '二重に記入した' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: /外す/ }));

    await waitFor(() => expect(cashApi.cancelLedgerEntry).toHaveBeenCalledWith(51, '二重に記入した'));
    await waitFor(() => expect(getMatrix.mock.calls.length).toBeGreaterThan(before));
  });

  it('週境界などバケットが選択期間の外へはみ出す升目は、クランプした日付でドリルダウンを取得する(生の bucketStart は使わない)', async () => {
    // バックエンドの bucketBounds() は週/月/年粒度で暦の境界へ外側丸めするため、
    // row.bucketStart がページの dateFrom より前になりうる(バグの再現条件)。
    const clampedFrom = daysAgoStr(13); // ページ既定の dateFrom(daysAgoStr(13))と同じ計算
    const outOfRangeBucketStart = daysAgoStr(20); // dateFrom より前 = 表示範囲の外
    const boundaryResponse: PurchaseMatrixResponse = {
      products: ['鉄くず'],
      rows: [{
        bucketLabel: '週境界バケット',
        bucketStart: outOfRangeBucketStart,
        bucketEnd: clampedFrom,
        cells: { '鉄くず': { weight: 100, amount: 5000, count: 1, avgUnitPrice: 50 } },
        totalWeight: 100,
        totalAmount: 5000,
        totalCount: 1,
        avgUnitPrice: 50,
      }],
      productTotals: [
        { productName: '鉄くず', unit: 'kg', totalWeight: 100, totalAmount: 5000, avgUnitPrice: 50, prevPeriodDeltaPct: null, prevPeriodUnitPriceDeltaPct: null, unitPriceEligible: true, category: '鉄類', categoryConflict: false },
      ],
      grand: { totalWeight: 100, totalAmount: 5000, totalCount: 1, prevPeriodDeltaPct: null, avgUnitPrice: 50, prevPeriodUnitPriceDeltaPct: null },
    categoryTotals: [],
    };
    getMatrix.mockReset().mockResolvedValue({ data: boundaryResponse } as never);
    vi.mocked(purchaseMatrixApi.getCellSlips).mockResolvedValue({ data: [] } as never);

    render(<MemoryRouter><PurchaseMatrixPage /></MemoryRouter>);
    await waitFor(() => expect(getMatrix).toHaveBeenCalled());
    await clickProductCell('週境界バケット', 0);

    await waitFor(() => expect(purchaseMatrixApi.getCellSlips).toHaveBeenCalled());
    // クランプ後は選択中の dateFrom(= clampedFrom)であって、バケットの生の
    // bucketStart(outOfRangeBucketStart、表示範囲より前の日付)ではない。
    expect(purchaseMatrixApi.getCellSlips).toHaveBeenCalledWith(clampedFrom, clampedFrom, '鉄くず');
    expect(purchaseMatrixApi.getCellSlips).not.toHaveBeenCalledWith(outOfRangeBucketStart, clampedFrom, '鉄くず');
  });
});
