// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PurchaseMatrixResponse, QuantityAnalysis, UnitAverage } from '../types';
import { useLayoutStore } from '../stores/useLayoutStore';
const api = vi.hoisted(() => ({ getMatrix: vi.fn(), getBreakdown: vi.fn(), getCoverage: vi.fn(), getMisfiled: vi.fn(), getCellSlips: vi.fn(), getSuppliers: vi.fn() }));
const cash = vi.hoisted(() => ({ cancelLedgerEntry: vi.fn(), getLedgerQuantitySummary: vi.fn() }));
vi.mock('../api/purchaseMatrix', () => ({ purchaseMatrixApi: api }));
vi.mock('../api/cashManagement', () => ({ cashApi: cash }));
vi.mock('../components/CustomerDetailModal', () => ({ default: ({ customerId, onClose }: { customerId: number; onClose: () => void }) =>
  <div role="dialog" aria-label={`customer ${customerId}`}><button onClick={onClose}>Close customer</button></div> }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
import PurchaseMatrixPage from './PurchaseMatrixPage';
import matrixCss from '../styles/purchase-matrix.css?raw';
import '../components/ui/selectFieldTesting';

const day = new Date(Date.now() - 4 * 86400000).toISOString().slice(0, 10);
const copper = '銅・長い品名を省略せず照合するための混合単位サンプル';
const tire = 'タイヤ・16インチ以上';
const averages = (unit: string, quantity: number, avgUnitPrice: number | null): UnitAverage => ({ unit, quantity, amountWithQuantity: quantity * (avgUnitPrice ?? 0), avgUnitPrice });
function analysis(rows: [string, number][], unitAverages?: UnitAverage[], unknown = 0): QuantityAnalysis {
  return { quantityBreakdown: { quantities: rows.map(([unit, quantity]) => ({ unit, quantity })), unknownUnitRows: unknown, missingDetailSlips: 0 },
    unitAverages: unitAverages ?? rows.map(([unit, quantity]) => averages(unit, quantity, 100)), excludedAmounts: { zeroQuantityAmount: 0, unknownUnitAmount: 0 } };
}
function response(): PurchaseMatrixResponse {
  const mixed = analysis([['kg', 10], ['本', 2]], [averages('kg', 10, 120), averages('本', 2, 50)], 1);
  const tires = analysis([['本', 8]], [averages('本', 8, 75)]);
  const all = analysis([['kg', 10], ['本', 10]], [averages('kg', 10, 120), averages('本', 10, 70)], 1);
  return {
    products: [copper, tire],
    rows: [{ bucketLabel: day, bucketStart: day, bucketEnd: day,
      cells: { [copper]: { weight: 999999, avgUnitPrice: 999999, amount: 1300, count: 3, ...mixed },
        [tire]: { weight: 999999, avgUnitPrice: 999999, amount: 600, count: 1, ...tires } },
      categoryCells: { '混合分類': { weight: 999999, avgUnitPrice: 999999, amount: 1900, count: 4,
        ...analysis([['kg', 10], ['本', 10]], [averages('kg', 10, 121.23), averages('本', 10, 44.44)], 1) } },
      totalWeight: 999999, totalAmount: 1900, totalCount: 4, avgUnitPrice: 999999, ...all }],
    productTotals: [
      { productName: copper, unit: 'kg', totalWeight: 999999, totalAmount: 1300, avgUnitPrice: 999999, prevPeriodDeltaPct: 20,
        prevPeriodUnitPriceDeltaPct: 777777, unitPriceEligible: false, category: '混合分類', categoryConflict: true, ...mixed,
        previousQuantityBreakdown: analysis([['kg', 8], ['本', 1]]).quantityBreakdown,
        previousUnitAverages: [averages('kg', 8, 100)] },
      { productName: tire, unit: 'kg', totalWeight: 999999, totalAmount: 600, avgUnitPrice: 999999, prevPeriodDeltaPct: null,
        prevPeriodUnitPriceDeltaPct: 777777, unitPriceEligible: false, category: '混合分類', categoryConflict: false, ...tires },
    ],
    categoryTotals: [{ category: '混合分類', products: [copper, tire], totalWeight: 999999, totalAmount: 1900, totalCount: 4,
      avgUnitPrice: 999999, hasCategoryConflict: true, ...all }],
    grand: { totalWeight: 999999, totalAmount: 1900, totalCount: 4, avgUnitPrice: 999999, prevPeriodDeltaPct: 30,
      prevPeriodUnitPriceDeltaPct: 777777, ...all, previousUnitAverages: [averages('kg', 8, 100)] },
  };
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(yes => { resolve = yes; }); return { promise, resolve }; }
const mount = () => render(<MemoryRouter><PurchaseMatrixPage /></MemoryRouter>);
const grid = () => screen.getByTestId('purchase-matrix-grid');
const clickCopper = () => fireEvent.click(screen.getByRole('button', { name: `${day} · ${copper}` }));

beforeEach(() => {
  vi.resetAllMocks(); useLayoutStore.setState({ locale: 'ja-JP' });
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  api.getMatrix.mockResolvedValue({ data: response() });
  api.getBreakdown.mockResolvedValue({ data: [{ paymentMethod: 'CASH', totalWeight: 999999, totalAmount: 2400, ...analysis([['kg', 10], ['本', 10]]) }] });
  api.getCoverage.mockResolvedValue({ data: { totalDays: 14, coveredDays: 14, missingDays: 0, pendingCount: 0, pendingAmount: 0, pendingSlips: [] } });
  api.getMisfiled.mockResolvedValue({ data: { includedCount: 0, excludedCount: 0, rows: [] } });
  api.getSuppliers.mockResolvedValue({ data: [{ customerId: 42, customerName: '長い顧客名・照合先を省略せず表示する工業株式会社', salesPartner: true,
    slipCount: 2, lineCount: 4, totalWeight: 999999, totalAmount: 1900, avgUnitPrice: 999999, unitPricePartial: true,
    lastEntryDate: day, ...analysis([['kg', 10], ['本', 10]]) }] });
  api.getCellSlips.mockResolvedValue({ data: [{ entryId: 51, slipId: 90, slipNo: 901, customerName: '下鑽顧客', entryDate: day,
    paymentMethod: 'CASH', netWeight: 3, amount: 300, unit: 'kg', recordedUnit: null }] });
  cash.getLedgerQuantitySummary.mockResolvedValue({ data: { quantityBreakdown: { quantities: [], unknownUnitRows: 0, missingDetailSlips: 2 } } });
  cash.cancelLedgerEntry.mockResolvedValue({ data: {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('unit-aware purchase matrix as a working page', () => {
  it('renders units everywhere and uses backend category cells, never legacy weights or averages', async () => {
    mount(); await screen.findByTestId('purchase-matrix-desktop');
    expect(document.body.textContent).not.toMatch(/999,999|777777|777,777/);
    const button = screen.getByRole('button', { name: `${day} · ${copper}` });
    expect(button.textContent).toContain('10 kg'); expect(button.textContent).toContain('2 本');
    expect(button.hasAttribute('data-matrix-value-button')).toBe(true);
    expect(document.body.textContent).toContain('明細未取得の伝票が 2 件');
    fireEvent.click(screen.getByRole('button', { name: '単価' }));
    expect(button.textContent).toContain('¥120/kg'); expect(button.textContent).toContain('¥50/本');
    fireEvent.click(screen.getByRole('checkbox'));
    const categoryRow = within(grid()).getByRole('rowheader', { name: day }).closest('tr')!;
    expect(categoryRow.textContent).toContain('¥121.23/kg'); expect(categoryRow.textContent).toContain('¥44.44/本');
    expect(grid().textContent).toContain('⚠');
  });

  it('requires a unit for quantity sorting and leaves grand totals unchanged after filtering', async () => {
    mount(); await screen.findByTestId('purchase-matrix-desktop');
    const table = screen.getByTestId('purchase-matrix-desktop');
    fireEvent.change(screen.getByRole('combobox', { name: /金額/ }), { target: { value: 'weight' } });
    const unit = screen.getByRole('combobox', { name: '並べ替える単位' }) as HTMLSelectElement;
    expect(unit.value).toBe('');
    fireEvent.change(unit, { target: { value: '本' } });
    expect(within(table).getAllByRole('columnheader')[1].textContent).toContain(tire);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'タイヤ' } });
    expect(within(table).queryByRole('columnheader', { name: copper })).toBeNull();
    expect(document.body.textContent).toContain('¥1,900');
    expect(within(table).getByRole('rowheader', { name: day }).closest('tr')?.textContent).toContain('10 kg');
  });

  it('compares only matching prior unit averages and never displays missing prior periods as zero percent', async () => {
    const complete = response();
    complete.productTotals[0].quantityBreakdown!.unknownUnitRows = 0;
    api.getMatrix.mockResolvedValue({ data: complete });
    mount(); await screen.findByTestId('purchase-matrix-desktop');
    const comparisons = grid().querySelectorAll('[data-matrix-price-comparison]');
    expect(comparisons[0].textContent).toContain('kg：+20%'); expect(comparisons[0].textContent).toContain('本：—');
    expect(comparisons[1].textContent).toContain('本：—'); expect(comparisons[1].textContent).not.toContain('0%');
    const quantities = grid().querySelectorAll('[data-quantity-breakdown]');
    const comparison = [...quantities].find(element => element.textContent?.includes('+2 kg'));
    expect(comparison, 'recorded quantity comparison exists').toBeTruthy();
    expect(comparison?.textContent).toContain('前期比（数量）');
    expect(comparison?.textContent).not.toContain('前期比（金額）');
  });

  it('prepares every visible period and product for multi-page print with full quantities, prices and totals', async () => {
    const data = response();
    data.rows = Array.from({ length: 31 }, (_, index) => ({ ...data.rows[0], bucketStart: `2026-09-${String(index + 1).padStart(2, '0')}`, bucketLabel: `期間 ${index + 1}` }));
    api.getMatrix.mockResolvedValue({ data });
    mount(); await screen.findByTestId('purchase-matrix-desktop');
    expect(screen.queryByTestId('purchase-matrix-print-layout')).toBeNull();
    fireEvent(window, new Event('beforeprint'));
    const print = screen.getByTestId('purchase-matrix-print-layout');
    expect(print.querySelectorAll('.matrix-print-period')).toHaveLength(31);
    const last = print.querySelectorAll('.matrix-print-period')[30];
    expect(last.textContent).toContain('期間 31'); expect(last.textContent).toContain(copper); expect(last.textContent).toContain(tire);
    expect(last.textContent).toContain('10 kg'); expect(last.textContent).toContain('10 本'); expect(last.textContent).toContain('¥1,900');
    expect(last.textContent).toContain('¥120/kg');
    expect(print.querySelector('.matrix-print-totals')?.textContent).toContain('全品目の合計');
    expect(print.querySelector('.matrix-print-totals')?.textContent).toContain(tire);
    expect(document.body.textContent).toContain('支払方法別');
    fireEvent(window, new Event('afterprint'));
    expect(screen.queryByTestId('purchase-matrix-print-layout')).toBeNull();
    expect(screen.getByTestId('purchase-matrix-desktop')).toBeTruthy();
  });

  it('prints Japanese in an isolated body document while Chinese screen text and business names remain unchanged', async () => {
    useLayoutStore.setState({ locale: 'zh-CN' });
    const mounted = mount(); await screen.findByTestId('purchase-matrix-desktop');
    await waitFor(() => expect(api.getBreakdown).toHaveBeenCalled());
    expect(matrixCss).toMatch(/@page\s+purchase-matrix-sheet\s*\{[\s\S]*margin:\s*10mm\s*!important/);
    expect(matrixCss).toMatch(/\.matrix-print-document\s*\{[\s\S]*page:\s*purchase-matrix-sheet\s*!important/);
    const requestCount = api.getMatrix.mock.calls.length;
    expect(screen.getByRole('heading', { name: '收购记录' })).toBeTruthy();
    fireEvent(window, new Event('beforeprint'));
    const print = screen.getByTestId('purchase-matrix-print-layout');
    expect(print.parentElement).toBe(document.body);
    expect(print.getAttribute('lang')).toBe('ja');
    expect(within(print).getByRole('heading', { name: '仕入記録', hidden: true })).toBeTruthy();
    expect(print.textContent).toContain('数量・単位');
    expect(print.textContent).toContain('平均単価');
    expect(print.textContent).toContain('支払方法別');
    expect(print.textContent).not.toContain('平均单价');
    expect(print.textContent).not.toContain('数量与单位');
    expect(print.textContent).not.toContain('收购记录');
    expect(print.textContent).toContain(copper); expect(print.textContent).toContain(tire);
    expect(print.querySelectorAll('table')).toHaveLength(3);
    expect(within(print).queryByRole('button', { hidden: true })).toBeNull();
    expect(within(print).queryByRole('combobox', { hidden: true })).toBeNull();
    expect(useLayoutStore.getState().locale).toBe('zh-CN');
    expect(api.getMatrix.mock.calls.length).toBe(requestCount);
    fireEvent(window, new Event('afterprint'));
    expect(screen.queryByTestId('purchase-matrix-print-layout')).toBeNull();
    expect(screen.getByRole('heading', { name: '收购记录' })).toBeTruthy();
    mounted.unmount();
  });

  it('includes the current supplier view and already opened cell details on paper without new requests', async () => {
    mount(); await screen.findByTestId('purchase-matrix-desktop');
    clickCopper();
    const drill = await screen.findByTestId('purchase-matrix-drilldown'); await within(drill).findByText('下鑽顧客');
    const calls = api.getCellSlips.mock.calls.length;
    fireEvent.click(screen.getByRole('button', { name: '仕入先別' }));
    await screen.findByTestId('purchase-matrix-suppliers');
    fireEvent(window, new Event('beforeprint'));
    const print = screen.getByTestId('purchase-matrix-print-layout');
    expect(print.textContent).toContain('長い顧客名・照合先を省略せず表示する工業株式会社');
    expect(print.textContent).toContain('ID 42');
    expect(print.textContent).toContain('下鑽顧客');
    expect(print.textContent).toContain('No.901');
    expect(print.textContent).toContain('3 kg'); expect(print.textContent).not.toContain('単位未記録');
    expect(print.textContent).toContain('¥1,900');
    expect(print.textContent).toContain('10 本');
    expect(api.getCellSlips.mock.calls.length).toBe(calls);
    fireEvent(window, new Event('afterprint'));
  });

  it('uses independent mobile period cards with full names, quantities and all-period totals', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 });
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    const large = response(); large.grand.totalAmount = 987654321012; api.getMatrix.mockResolvedValue({ data: large });
    mount(); const mobile = await screen.findByTestId('purchase-matrix-mobile');
    expect(mobile.textContent).toContain('987,654,321,012');
    expect(screen.queryByTestId('purchase-matrix-desktop')).toBeNull();
    expect(mobile.textContent).toContain(copper); expect(mobile.textContent).toContain(tire);
    expect(mobile.textContent).toContain('全品目の合計');
    clickCopper(); await screen.findByTestId('purchase-matrix-drilldown');
    await waitFor(() => expect(screen.getByTestId('purchase-matrix-drilldown').textContent).toContain('3 kg'));
    expect(screen.getByTestId('purchase-matrix-drilldown').textContent).not.toContain('単位未記録');
  });

  it('shows supplier quantities and opens the intended customer details', async () => {
    mount(); await screen.findByTestId('purchase-matrix-desktop');
    fireEvent.click(screen.getByRole('button', { name: '仕入先別' }));
    const suppliers = await screen.findByTestId('purchase-matrix-suppliers');
    expect(suppliers.textContent).toContain('10 kg'); expect(suppliers.textContent).toContain('10 本');
    expect(suppliers.textContent).not.toContain('999,999');
    fireEvent.click(within(suppliers).getByRole('button', { name: /長い顧客名/ }));
    expect(screen.getByRole('dialog', { name: 'customer 42' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close customer' }));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('preserves a removal confirmation cancel and only calls the existing ledger API after explicit confirmation', async () => {
    mount(); await screen.findByTestId('purchase-matrix-desktop'); clickCopper();
    const drill = await screen.findByTestId('purchase-matrix-drilldown'); await within(drill).findByText('下鑽顧客');
    fireEvent.click(within(drill).getByRole('button', { name: /外す/ }));
    const dialog = screen.getByRole('dialog');
    expect(dialog.textContent).toContain('No.901'); expect(dialog.textContent).toContain('¥300'); expect(dialog.textContent).toContain('削除・作廃する操作ではありません');
    const cancel = within(dialog).getByRole('button', { name: '戻る' }); expect(document.activeElement).toBe(screen.getByTestId('ledger-cancel-reason'));
    fireEvent.click(cancel); expect(cash.cancelLedgerEntry).not.toHaveBeenCalled();
    fireEvent.click(within(drill).getByRole('button', { name: /外す/ }));
    const confirm = within(screen.getByRole('dialog')).getByTestId('ledger-cancel-confirm');
    expect(confirm).toHaveProperty('disabled', true); // 理由が空の間は確定できない
    fireEvent.change(screen.getByTestId('ledger-cancel-reason'), { target: { value: '金額の誤り' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(cash.cancelLedgerEntry).toHaveBeenCalledWith(51, '金額の誤り'));
  });

  it('exits fullscreen and focuses drilldown rather than hiding details underneath the full-screen matrix', async () => {
    mount(); await screen.findByTestId('purchase-matrix-desktop');
    fireEvent.click(screen.getByRole('button', { name: '全画面' })); expect(grid().className).toContain('fixed');
    clickCopper(); await screen.findByTestId('purchase-matrix-drilldown');
    expect(grid().className).not.toContain('fixed');
    expect(document.activeElement?.textContent).toBe(`${day} · ${copper}`);
  });

  // 🔴 期間を変える preset は「先月」を使う。既定の期間は今日−13 日〜今日なので、毎月 14 日は「今月」（1 日〜今日）と
  //    同じ期間になり再取得が起きない（2026-10-14 に main ごと赤 2）。「先月」は終わりが今日でないので既定と重ならない
  it('rejects a stale matrix response after a preset changes the period', async () => {
    const first = deferred<{ data: PurchaseMatrixResponse }>(); api.getMatrix.mockReturnValueOnce(first.promise);
    mount(); fireEvent.click(screen.getByRole('button', { name: '先月' }));
    await screen.findByTestId('purchase-matrix-desktop');
    const old = response(); old.grand.totalAmount = 8123456789;
    await act(async () => first.resolve({ data: old }));
    expect(document.body.textContent).not.toContain('8,123,456,789');
  });

  it('keeps successful supporting data visible if one endpoint fails and offers a retry', async () => {
    api.getSuppliers.mockRejectedValueOnce(new Error('unavailable'));
    mount(); await screen.findByTestId('purchase-matrix-desktop');
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.getByRole('region', { name: '支払方法別' }).textContent).toContain('¥2,400');
    fireEvent.click(screen.getByRole('button', { name: '再読み込み' }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('does not reopen a closed drilldown when its old request resolves', async () => {
    const pending = deferred<{ data: unknown[] }>(); api.getCellSlips.mockReturnValue(pending.promise);
    mount(); await screen.findByTestId('purchase-matrix-desktop'); clickCopper();
    fireEvent.click(screen.getByRole('button', { name: '明細を閉じる' }));
    await act(async () => pending.resolve({ data: [{ customerName: 'stale hidden customer' }] }));
    expect(screen.queryByTestId('purchase-matrix-drilldown')).toBeNull();
    expect(document.body.textContent).not.toContain('stale hidden customer');
  });

  it('ignores old supplier data after changing the period', async () => {
    const first = deferred<{ data: unknown[] }>(); api.getSuppliers.mockReturnValueOnce(first.promise);
    // 最高指示 111 ④: 取引先が返るまで表は骨架のまま（半分だけ先に画かない）。要求が出たことだけ待つ
    mount(); await waitFor(() => expect(api.getSuppliers).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('purchase-matrix-desktop')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '先月' }));
    await waitFor(() => expect(api.getSuppliers).toHaveBeenCalledTimes(2));
    await act(async () => first.resolve({ data: [{ customerId: 1, customerName: 'wrong old supplier' }] }));
    fireEvent.click(screen.getByRole('button', { name: '仕入先別' }));
    await screen.findByTestId('purchase-matrix-suppliers');
    expect(document.body.textContent).not.toContain('wrong old supplier');
  });

  it('marks legacy-only quantity and price contracts as unavailable without guessing kg', async () => {
    const legacy = response();
    const values = [legacy.grand, ...legacy.rows, ...Object.values(legacy.rows[0].cells), ...legacy.productTotals, ...legacy.categoryTotals];
    values.forEach(value => { value.quantityBreakdown = undefined; value.unitAverages = undefined; });
    legacy.rows[0].categoryCells = undefined;
    api.getMatrix.mockResolvedValue({ data: legacy });
    mount(); await screen.findByTestId('purchase-matrix-desktop');
    expect(grid().textContent).not.toContain('999,999');
    expect(grid().querySelector('[data-quantity-breakdown]')).toBeNull();
    expect(grid().textContent).toContain('確認');
  });

  it('retains retry controls after a main endpoint failure and does not request an invalid period', async () => {
    api.getMatrix.mockRejectedValueOnce(new Error('unavailable'));
    const { container } = mount(); await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: '再読み込み' })); await screen.findByTestId('purchase-matrix-desktop');
    const calls = api.getMatrix.mock.calls.length;
    fireEvent.click(within(container).getByTestId('date-field-clear'));
    await screen.findByRole('alert'); expect(api.getMatrix).toHaveBeenCalledTimes(calls);
  });
});
