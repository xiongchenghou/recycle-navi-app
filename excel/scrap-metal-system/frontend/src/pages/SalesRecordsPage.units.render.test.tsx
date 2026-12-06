// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import type { SalesRecordRow, SalesRecordSummary, SalesByProduct, SalesByCustomer, SalesMonthlyPoint, SalesWarnings, SalesQuantityAnalysis } from '../api/salesRecords';
import * as csv from '../utils/salesRecords';

const api = vi.hoisted(() => ({ summary: vi.fn(), list: vi.fn(), byCustomer: vi.fn(), byProduct: vi.fn(), monthly: vi.fn(), warnings: vi.fn() }));
const customers = vi.hoisted(() => vi.fn());
const voidSlip = vi.hoisted(() => vi.fn());
// 裁定 261〔仮番〕: 画面の本体は仕切書の一覧（SalesInspectionSheet）。この試験は「集計」の窓の中を見るので、一覧は空で返す
const sheet = vi.hoisted(() => vi.fn());
const prefs = vi.hoisted(() => vi.fn());
vi.mock('../api/salesRecords', () => ({ salesRecordApi: api, salesInspectionApi: { sheet: () => sheet(), history: () => Promise.resolve({ data: { events: [] } }) } }));
vi.mock('../api/products', () => ({ productApi: { getAll: () => Promise.resolve({ data: [] }) } }));
vi.mock('../api/uiPrefs', () => ({ uiPrefsApi: { get: () => prefs(), put: () => Promise.resolve() } }));
vi.mock('../api/customers', () => ({ customerApi: { listSalesPartners: customers } }));
vi.mock('../api/slips', () => ({ slipApi: { delete: voidSlip } }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
import SalesRecordsPage from './SalesRecordsPage';
import { menuOptionLabels } from '../components/ui/selectFieldTesting';

const longName = '非常に長い買主株式会社・金属リサイクル事業部・横浜営業所';
const productName = 'タイヤ大（16インチ以上）・長い品名を省略しない';
const analysis = (): SalesQuantityAnalysis => ({ quantityBreakdown: { quantities: [{ unit: 'kg', quantity: 10 }, { unit: '本', quantity: 3 }], unknownUnitRows: 1, missingDetailSlips: 1 },
  taxBasisGroups: [
    { taxBasis: 'EXCLUSIVE', unitAverages: [{ unit: 'kg', quantity: 10, amountWithQuantity: 1200, avgUnitPrice: 120 }], excludedAmounts: { zeroQuantityAmount: -50, unknownUnitAmount: 330 } },
    { taxBasis: 'INCLUSIVE', unitAverages: [{ unit: 'kg', quantity: 10, amountWithQuantity: 1320, avgUnitPrice: 132 }, { unit: '本', quantity: 3, amountWithQuantity: 120, avgUnitPrice: 40 }], excludedAmounts: { zeroQuantityAmount: 0, unknownUnitAmount: 0 } },
  ] });
const summary = (): SalesRecordSummary => ({ slipCount: 3, totalInclTax: 987654321012, taxAmount: 100, totalExclTax: 900, netWeight: 999999, rescuedCount: 1, ...analysis() });
const rows = (): SalesRecordRow[] => Array.from({ length: 7 }, (_, index) => ({ slipId: 91, slipNo: 901, transactionDate: '2026-09-06T12:00:00+09:00', customerId: 42, customerName: longName,
  lineNo: index + 1, productName: index === 0 ? productName : `品目 ${index + 1}`, category: '金属', grossWeight: 15, emptyWeight: 2, dustRate: 20,
  dustDeduction: 3, weightDeduction: 1, netWeight: index === 4 ? -2 : index === 5 ? 0 : 10, unitPrice: 88, amount: index === 4 ? -200 : index === 5 ? -50 : 880,
  taxRate: index === 6 ? null : 10, explicitSale: index !== 6, recordedUnit: index === 2 ? null : index === 3 ? ' ' : index === 1 ? 'kg' : '本' }));
const products = (): SalesByProduct[] => [{ productName, category: '混合', lineCount: 7, netWeight: 888888, lineAmount: 2400, avgUnitPrice: 777777, mixedTax: true, ...analysis() },
  { productName: null, category: null, lineCount: 1, netWeight: 777777, lineAmount: -50, avgUnitPrice: null, mixedTax: false, ...analysis() }];
const buyers = (): SalesByCustomer[] => [{ customerId: 42, customerName: longName, slipCount: 2, totalInclTax: 987654321012, netWeight: 666666, lastDate: '2026-09-06', ...analysis() },
  { customerId: null, customerName: null, slipCount: 1, totalInclTax: -200, netWeight: 555555, lastDate: null, ...analysis() }];
const monthly = (): SalesMonthlyPoint[] => Array.from({ length: 12 }, (_, index) => ({ year: index < 4 ? 2026 : 2027, month: (8 + index) % 12 + 1, fiscalIndex: index,
  slipCount: index < 2 ? 1 : 0, totalInclTax: index === 0 ? -200 : index === 1 ? 1100 : 0, netWeight: 444444,
  ...(index < 2 ? analysis() : { quantityBreakdown: { quantities: [], unknownUnitRows: 0, missingDetailSlips: 0 }, taxBasisGroups: [] }) }));
const warnings = (): SalesWarnings => ({ misclassified: [], misclassifiedAmount: 0, unlinkedSaleCount: 1, epoch: '2026-09-01' });
const page = (list = rows(), total = list.length) => ({ data: { list, total, page: 0, size: 100, totalPages: Math.ceil(total / 100) } });
function deferred<T>() { let resolve!: (value: T) => void; let reject!: (error: Error) => void; const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; }); return { promise, resolve, reject }; }
function mount() { return render(<MemoryRouter><SalesRecordsPage /></MemoryRouter>); }
const openStats = async () => { if (!screen.queryByTestId('sales-records-stats')) fireEvent.click(await screen.findByTestId('sales-records-stats-open')); };
const ready = async () => { await openStats(); return screen.findByTestId('sales-records-desktop-rows'); };
const chooseView = async (name: string) => { fireEvent.click(screen.getByRole('radio', { name })); await waitFor(() => expect(screen.queryByText('読み込み中…')).toBeNull()); };
const confirmDialog = () => screen.getAllByRole('dialog').find(d => d.textContent?.includes('作廃する')) as HTMLElement;
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('localStorage', { getItem: vi.fn(() => null), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() });
  // 既定の表示は検収（裁定 258〔仮番〕）。この試験は以前からの明細一覧を見るので、明細一覧を開いていた状態から始める
  vi.stubGlobal('sessionStorage', { getItem: vi.fn((key: string) => (key.startsWith('sales-records-view-v1') ? JSON.stringify({ view: 'rows' }) : null)), setItem: vi.fn(), removeItem: vi.fn(), clear: vi.fn() });
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1440 });
  useLayoutStore.setState({ locale: 'ja-JP' }); useAuthStore.setState({ role: 'ADMIN', operatorName: '担当太郎' });
  api.summary.mockResolvedValue({ data: summary() }); api.list.mockResolvedValue(page()); api.byProduct.mockResolvedValue({ data: products() });
  api.byCustomer.mockResolvedValue({ data: buyers() }); api.monthly.mockResolvedValue({ data: monthly() }); api.warnings.mockResolvedValue({ data: warnings() });
  customers.mockResolvedValue({ data: [{ id: 42, name: longName }] }); voidSlip.mockResolvedValue({ data: null });
  sheet.mockResolvedValue({ data: { slips: [], statements: [] } }); prefs.mockResolvedValue(null);
  Object.defineProperty(URL, 'createObjectURL', { configurable: true, value: vi.fn(() => 'blob:sales') });
  Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, value: vi.fn() });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('sales records use recorded units and distinct tax bases', () => {
  it('carries units on every desktop measurement and both prices, with seven rows; an empty unit shows kg', async () => {
    mount(); const grid = await ready();
    const records = within(grid).getAllByRole('row').slice(1);
    expect(records).toHaveLength(7);
    expect(records[0].textContent).toContain('2 本'); expect(records[0].textContent).toContain('15 本');
    expect(records[0].textContent).toContain('13 本'); expect(records[0].textContent).toContain('3 本');
    expect(records[0].textContent).toContain('10 本'); expect(records[0].textContent).toContain('¥88.00/本'); expect(records[0].textContent).toContain('¥96.80/本');
    expect(records[2].textContent).toContain('10 kg'); expect(records[2].textContent).not.toContain('単位未記録');
    expect(records[4].textContent).toContain('-2 本');
    expect(records[6].textContent).toContain('旧内税'); expect(records[6].textContent).toContain('買い手判定');
    expect(within(records[6]).getAllByRole('cell')[7].textContent).toBe('—');
    await chooseView('概要');
    expect(document.body.textContent).toContain('987,654,321,012'); expect(document.body.textContent).not.toContain('999,999');
  });

  it('gives mobile seven independent cards with full names and expandable measurements', async () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 360 });
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
    mount(); await openStats(); const mobile = await screen.findByTestId('sales-records-mobile-rows');
    const cards = within(mobile).getAllByRole('article'); expect(cards).toHaveLength(7);
    expect(screen.queryByTestId('sales-records-desktop-rows')).toBeNull();
    expect(cards[0].textContent).toContain(longName); expect(cards[0].textContent).toContain(productName);
    const details = cards[0].querySelector('details')!; expect(details.open).toBe(false);
    fireEvent.click(within(cards[0]).getByText('計量の詳細')); expect(details.open).toBe(true);
    expect(details.textContent).toContain('15 本'); expect(details.textContent).toContain('13 本'); expect(details.textContent).toContain('1 本');
    expect(cards[6].textContent).toContain('品目 7');
  });

  it('keeps inclusive and exclusive kg averages separate in product, buyer and period summaries', async () => {
    mount(); await ready(); await chooseView('概要');
    fireEvent.click(screen.getByText('期間の平均単価・税区分'));
    const period = document.querySelector('[data-sales-tax-averages]')!;
    expect(period.textContent).toContain('税抜の記録'); expect(period.textContent).toContain('税込の記録');
    expect(period.textContent).toContain('¥120/kg'); expect(period.textContent).toContain('¥132/kg'); expect(period.textContent).toContain('¥40/本');
    await chooseView('品目別'); expect(screen.getByText('品名なし')).toBeTruthy();
    expect(screen.getAllByText('税区分混在・平均単価は区分別').length).toBe(1);
    expect(document.body.textContent).not.toContain('777,777'); expect(document.body.textContent).not.toContain('888,888');
    await chooseView('買主別'); expect(screen.getByText('名称なし')).toBeTruthy();
    expect(document.body.textContent).toContain('未紐付'); expect(document.body.textContent).not.toContain('666,666');
  });

  it('renders all twelve fiscal months and retains negative money without invalid bar widths', async () => {
    mount(); await ready(); await chooseView('月次推移');
    const view = screen.getByTestId('sales-records-monthly'); expect(within(view).getAllByRole('article')).toHaveLength(12);
    expect(view.textContent).toContain('2026/09'); expect(view.textContent).toContain('2027/08');
    expect(view.textContent).toContain('200'); expect(view.textContent).not.toContain('444,444');
    expect(view.querySelector<HTMLElement>('[style]')?.style.width).not.toContain('-');
    expect(within(view).getAllByText('0').length).toBeGreaterThan(0);
  });

  it('does not infer units or averages from an older response contract', async () => {
    api.summary.mockResolvedValue({ data: { ...summary(), quantityBreakdown: undefined, taxBasisGroups: undefined } });
    api.byProduct.mockResolvedValue({ data: [{ ...products()[0], quantityBreakdown: undefined, taxBasisGroups: undefined }] });
    mount(); await ready(); await chooseView('品目別');
    expect(document.body.textContent).toContain('単位・税区分別の平均単価を確認できません');
    expect(document.body.textContent).not.toContain('777,777'); expect(document.body.textContent).not.toContain('888,888');
  });

  it('shows summary and warning failures independently while item records remain usable', async () => {
    api.summary.mockRejectedValueOnce(new Error('summary offline')); api.warnings.mockRejectedValueOnce(new Error('warnings offline'));
    // 明細行の表は集計の失敗と関係なく出る
    mount(); await ready(); await chooseView('概要'); expect(screen.getByRole('button', { name: '集計を再読み込み' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '確認事項を再読み込み' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '集計を再読み込み' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '集計を再読み込み' })).toBeNull());
    expect(document.body.textContent).toContain('987,654,321,012');
  });

  it('retries failed buyer and product options without treating failures as empty lists', async () => {
    customers.mockRejectedValueOnce(new Error('buyers offline')); api.byProduct.mockRejectedValueOnce(new Error('products offline'));
    mount(); fireEvent.click(await screen.findByRole('button', { name: '買主候補を再読み込み' }));
    fireEvent.click(screen.getByRole('button', { name: '品目候補を再読み込み' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: '品目候補を再読み込み' })).toBeNull());
    expect(menuOptionLabels()).toContain(productName);
    expect(menuOptionLabels(screen.getByLabelText('買主で絞り込み'))).toContain(longName);
  });

  it('ignores old summary, warnings and product options after the fiscal period changes', async () => {
    const oldSummary = deferred<{ data: SalesRecordSummary }>(); const oldWarnings = deferred<{ data: SalesWarnings }>(); const oldOptions = deferred<{ data: SalesByProduct[] }>();
    api.summary.mockReturnValueOnce(oldSummary.promise); api.warnings.mockReturnValueOnce(oldWarnings.promise); api.byProduct.mockReturnValueOnce(oldOptions.promise);
    mount(); await ready();
    const fy = screen.getByLabelText('会計年度') as HTMLSelectElement;
    fireEvent.change(fy, { target: { value: Number(fy.value) + 1 } }); await ready();
    await act(async () => {
      oldSummary.resolve({ data: { ...summary(), totalInclTax: 123456789 } });
      oldWarnings.resolve({ data: { ...warnings(), misclassified: [{ slipId: 888, slipNo: 888, transactionDate: '2020-01-01', customerName: 'old', totalAmount: 1 }] } });
      oldOptions.resolve({ data: [{ ...products()[0], productName: '古い候補' }] });
    });
    await chooseView('概要');
    expect(document.body.textContent).toContain('987,654,321,012');
    expect(document.body.textContent).not.toContain('123,456,789'); expect(screen.queryByText('No.888')).toBeNull(); expect(screen.queryByText('古い候補')).toBeNull();
  });

  it('🔴 作廃の後の取り直しで、確認事項の枠を消して出し直さない（裁定 120 ②・111）', async () => {
    const flagged = (slipNo: number): SalesWarnings => ({ ...warnings(), misclassified: [{ slipId: slipNo, slipNo, transactionDate: '2026-09-06', customerName: 'x', totalAmount: 1 }], misclassifiedAmount: 1 });
    api.warnings.mockResolvedValueOnce({ data: flagged(701) });
    mount(); await ready(); await chooseView('概要');
    expect(screen.getByText('No.701')).toBeTruthy();
    const again = deferred<{ data: SalesWarnings }>(); api.warnings.mockReturnValueOnce(again.promise);
    await chooseView('明細一覧');
    fireEvent.click(within(await screen.findByTestId('sales-records-desktop-rows')).getAllByRole('button', { name: '作廃' })[0]);
    await act(async () => { fireEvent.click(within(confirmDialog()).getByRole('button', { name: '作廃する' })); });
    await waitFor(() => expect(api.warnings).toHaveBeenCalledTimes(2));
    await chooseView('概要');
    // 待っている間: 前の枠はそのまま・「取得中」は読み上げ用（sr-only）だけで流れに行を足さない
    expect(screen.getByText('No.701')).toBeTruthy();
    const loadingLine = screen.getByText('確認事項を取得中…');
    expect(loadingLine.className).toContain('sr-only');
    await act(async () => again.resolve({ data: flagged(702) }));
    expect(screen.queryByText('No.701')).toBeNull(); expect(screen.getByText('No.702')).toBeTruthy();
    expect(screen.queryByText('確認事項を取得中…')).toBeNull();
  });

  it('keeps row errors visible and retryable instead of showing a false empty state', async () => {
    api.list.mockRejectedValueOnce(new Error('list offline')); mount(); await openStats();
    fireEvent.click(await screen.findByRole('button', { name: '売鉄記録を再読み込み' })); await ready();
    expect(screen.queryByText('この期間の売鉄記録はありません')).toBeNull();
  });

  it('requires explicit whole-slip void confirmation and prevents repeated submissions', async () => {
    const pending = deferred<unknown>(); voidSlip.mockReturnValue(pending.promise);
    mount(); const grid = await ready(); fireEvent.click(within(grid).getAllByRole('button', { name: '作廃' })[0]);
    const dialog = confirmDialog(); expect(dialog.textContent).toContain('No.901'); expect(dialog.textContent).toContain(longName);
    expect(dialog.textContent).toContain('7 行'); expect(dialog.textContent).toContain('伝票全体');
    const cancel = within(dialog).getByRole('button', { name: 'キャンセル' }); expect(document.activeElement).toBe(cancel);
    fireEvent.click(cancel); expect(voidSlip).not.toHaveBeenCalled();
    fireEvent.click(within(grid).getAllByRole('button', { name: '作廃' })[0]);
    const confirm = within(confirmDialog()).getByRole('button', { name: '作廃する' });
    fireEvent.click(confirm); fireEvent.click(confirm);
    expect(voidSlip).toHaveBeenCalledOnce(); expect(voidSlip).toHaveBeenCalledWith(91, '売鉄記録画面から作廃', '担当太郎');
    await act(async () => pending.resolve({})); expect(screen.queryAllByRole('dialog').some(d => d.textContent?.includes('作廃する'))).toBe(false);
  });

  it('exports all matching pages with the unchanged CSV function and captured buyer/product filters', async () => {
    const exportRows = vi.spyOn(csv, 'salesRowsToCsv'); vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    api.list.mockImplementation(params => Promise.resolve(params.size === 500 ? page([rows()[params.page]], 2) : page()));
    mount(); await ready(); fireEvent.change(screen.getByLabelText('買主で絞り込み'), { target: { value: '42' } });
    fireEvent.change(screen.getByLabelText('品目で絞り込み'), { target: { value: productName } }); await ready();
    // CSV は「その他」の中（裁定 261〔仮番〕）
    fireEvent.change(screen.getByLabelText('その他'), { target: { value: 'csv' } });
    await waitFor(() => expect(exportRows).toHaveBeenCalledOnce());
    expect(exportRows.mock.calls[0][0]).toHaveLength(2);
    expect(api.list.mock.calls.filter(call => call[0].size === 500).map(call => [call[0].page, call[0].customerId, call[0].productName])).toEqual([[0, 42, productName], [1, 42, productName]]);
  });

  it.each([{ locale: 'zh-CN' as const, title: '销售记录', view: '按品目', basis: '未税记录' }, { locale: 'en-US' as const, title: 'Sales records', view: 'By product', basis: 'Recorded excluding tax' }])('translates operational controls and unit tax labels in $locale', async ({ locale, title, view, basis }) => {
    useLayoutStore.setState({ locale }); mount(); await ready();
    expect(screen.getByRole('heading', { name: title })).toBeTruthy();
    fireEvent.click(screen.getByRole('radio', { name: view }));
    await waitFor(() => expect(screen.getAllByText(basis).length).toBeGreaterThan(0));
    expect(document.body.textContent).not.toContain('salesRecords.'); expect(screen.queryByText('平均単価・税区分')).toBeNull();
  });
});

describe('売鉄記録 v7 の画面の殻（裁定 261〔仮番〕）', () => {
  it('集計の釦の点は確認事項があるときだけ見える（席は常に取ってある＝111）', async () => {
    mount();
    await waitFor(() => expect(api.warnings).toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve, 0));
    expect(screen.getByTestId('sales-records-stats-dot').className).toContain('invisible');
    cleanup();

    api.warnings.mockResolvedValue({ data: { ...warnings(), misclassified: [{ slipId: 1, slipNo: 101, transactionDate: '2026-10-01', customerName: '架空商店', totalAmount: 1000 }], misclassifiedAmount: 1000 } });
    mount();
    await waitFor(() => expect(screen.getByTestId('sales-records-stats-dot').className).not.toContain('invisible'));
    expect(screen.getByTestId('sales-records-stats-open').textContent).toContain('確認事項 1 件');
  });

  it('「その他」から使い方と快捷键が開く（表面に釦を増やさない）', async () => {
    mount();
    fireEvent.change(screen.getByLabelText('その他'), { target: { value: 'help' } });
    const help = await screen.findByRole('dialog', { name: '？使い方' });
    expect(help.textContent).toContain('一覧は仕切書 1 枚（日付 × 買主）で 1 行です');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '？使い方' })).toBeNull());

    fireEvent.change(screen.getByLabelText('その他'), { target: { value: 'shortcuts' } });
    await waitFor(() => expect(screen.getAllByRole('dialog').some(d => d.textContent?.includes('次の仕切待ちを開く'))).toBe(true));
  });

  it('抽屉の上に快捷键で開いた集計は、Escape 1 回でそれだけ閉じる（下の抽屉は残る・PR #1522 査読）', async () => {
    prefs.mockResolvedValue({ version: 1, bindings: { stats: 'F8' } });
    sheet.mockResolvedValue({ data: { statements: [], slips: [{
      slipId: 1, slipNo: 91201, transactionDate: '2026-10-14T10:00:00', customerId: 7, customerName: '架空メタル商会', plateNo: '1234', status: 'PRINTED',
      version: 3, taxRate: 10, taxAmount: 11161, totalAmount: 122766, inSales: true, legacy: false, lock: null, checkedAt: null, checkedBy: null, baselineJson: null,
      items: [{ id: 1, lineNo: 1, productId: 10, productName: '架空新断', grossWeight: 5210, emptyWeight: 2980, dustRate: 0, dustDeduction: 0, weightDeduction: 20,
        netWeight: 2210, unitPrice: 50.5, priceTaxMode: 'EXCL', amount: 111605, unit: 'kg', splitOfLineNo: null }],
    }] } });
    mount();
    fireEvent.click(await screen.findByRole('button', { name: '2026-10-14 架空メタル商会 を開く' }));
    expect(screen.getByTestId('sales-ledger-drawer')).toBeTruthy();
    await new Promise(resolve => setTimeout(resolve, 0)); // 録ったキーを読み終える
    fireEvent.keyDown(window, { key: 'F8' });
    await screen.findByTestId('sales-records-stats');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('sales-records-stats')).toBeNull());
    expect(screen.queryByTestId('sales-ledger-drawer')).not.toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('sales-ledger-drawer')).toBeNull());
  });
});
