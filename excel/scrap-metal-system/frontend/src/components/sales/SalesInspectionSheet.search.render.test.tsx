// @vitest-environment jsdom
//
// 売鉄記録の検索（第 3 便 F）のうち、一覧（SalesInspectionSheet）が持つ判断を見る:
// ① 探している間は検索口（全期間）を読み、期間の口は読まない。後端が返した組は全部並べる
// ② 当たった所を黄色にする: 行に出ている値（合計・車番・品名）はその場で／
//    行に出ていない値（入金の額・1 枚の伝票の合計・仕切書の合計・伝票番号）は買主の席の右の定位置に一言＋title に全文
// ③ 件数は並べた仕切の数。上限で切ったら「出していない組の数」も頁へ伝える
// ④ 0 件と読めなかったは別（読めなかったら failed を伝え、空の文は出さない）
// ⑤ 2026-11-01 より前の組は「旧・未照合」で並べ、どの数にも入れない（裁定 263）
// ⑥ 直して合計が変わっても行は消えない（111）
// ⑦ 快捷键「検索欄へ」は抽屉を閉じて頁へ渡す
// 名前・車番・額は全部架空。
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InspectionItem, InspectionSlip } from '../../api/salesRecords';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';
import { parseLedgerSearch, ledgerSearchKey } from '../../utils/saleLedgerSearch';

const api = vi.hoisted(() => ({ sheet: vi.fn(), search: vi.fn(), correct: vi.fn(), check: vi.fn(), uncheck: vi.fn(), putStatement: vi.fn(), recordPayment: vi.fn(), putTerms: vi.fn(), receivables: vi.fn(), voidPayment: vi.fn(), settlePaymentRequest: vi.fn(), history: vi.fn(), originals: vi.fn(), originalContent: vi.fn(), addOriginal: vi.fn(), retireOriginal: vi.fn() }));
const products = vi.hoisted(() => ({ getAll: vi.fn() }));
vi.mock('../../api/salesRecords', () => ({ salesInspectionApi: api }));
vi.mock('../../api/slips', () => ({ slipApi: { confirmSaleRecord: vi.fn() } }));
vi.mock('../../api/products', () => ({ productApi: products }));
vi.mock('../../utils/saleOriginalFile', () => ({ prepareOriginal: vi.fn() }));
const prefs = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../api/uiPrefs', () => ({ uiPrefsApi: { get: (k: string) => prefs.get(k), put: vi.fn(() => Promise.resolve()) } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
import SalesInspectionSheet, { resetProductsCacheForTest, type LedgerSearchInfo } from './SalesInspectionSheet';

const item = (o: Partial<InspectionItem> = {}): InspectionItem => ({
  id: 1, lineNo: 1, productId: 10, productName: '架空新断', grossWeight: 5210, emptyWeight: 2980, dustRate: 0,
  dustDeduction: 0, weightDeduction: 20, netWeight: 2210, unitPrice: 50.5, priceTaxMode: 'EXCL', amount: 111605,
  unit: 'kg', splitOfLineNo: null, ...o,
});
// 1 枚の合計: 2210 × 50.5 = 111,605 → 外税 11,161 → ¥122,766
const slip = (o: Partial<InspectionSlip> = {}): InspectionSlip => ({
  slipId: 1, slipNo: 91201, transactionDate: '2026-11-10T10:00:00', customerId: 7, customerName: '架空メタル商会',
  plateNo: '1234', status: 'PRINTED', version: 3, taxRate: 10, taxAmount: 11161, totalAmount: 122766, inSales: true,
  legacy: false, lock: null, checkedAt: null, checkedBy: null, baselineJson: null, items: [item()], ...o,
});
const recv = (o: Record<string, unknown> = {}) => ({ shipmentId: 501, shipmentNo: 'SH-1', total: 122766, paid: 0, dueDate: '2026-12-10',
  status: 'awaiting_payment', invoiced: false, payments: [], ...o });
const pay = { paymentId: 55, paymentDate: '2026-11-11', method: 'BANK_TRANSFER', allocated: 100000, amount: 100000, operatorName: null, notes: null };

// 組 A（11-10・架空メタル商会・2 枚＝¥245,532・入金 ¥100,000・仕切書 ¥245,000）
// 組 B（11-09・架空スチール・1 枚・車番 0012・架空ダライ粉）
// 組 C（10-14・架空メタル商会・1 枚 ＝ 起点 11-01 より前）
const A1 = () => slip({ receivable: recv({ paid: 100000, payments: [pay] }) as InspectionSlip['receivable'] });
const A2 = () => slip({ slipId: 2, slipNo: 91202, plateNo: '5678' });
const B = () => slip({ slipId: 3, slipNo: 91300, customerId: 8, customerName: '架空スチール', transactionDate: '2026-11-09T09:00:00', plateNo: '0012',
  items: [item({ id: 3, productId: 11, productName: '架空ダライ粉' })] });
const C = () => slip({ slipId: 4, slipNo: 90100, transactionDate: '2026-10-14T10:00:00', plateNo: '4321' });
const STATEMENTS = [{ date: '2026-11-10', customerId: 7, total: 245000, updatedAt: '2026-11-10T12:00:00', updatedBy: '架空担当' }];
const BASE = { ledgerStart: '2026-11-01', buyers: [], originalLinks: [] };

function mount(text: string, list: InspectionSlip[], extra: Record<string, unknown> = {}, props: { customerId?: number | null; productName?: string | null } = {}) {
  const search = parseLedgerSearch(text);
  if (!search) throw new Error('検索の字が読めない');
  api.search.mockResolvedValue({ data: { slips: list, statements: STATEMENTS, ...BASE, hitGroups: undefined, truncated: false, ...extra } });
  const infos: LedgerSearchInfo[] = [];
  const onPageAction = vi.fn();
  const scope = { customerId: props.customerId ?? null, productName: props.productName ?? null };
  // 期間は同じ物を渡し続ける（頁と同じ。描くたびに新しい物を渡すと、それだけで読み直しが走って範囲の読み直しを見分けられない）
  const period = { year: 2026, month: 10 };
  const view = render(<SalesInspectionSheet period={period} customerId={scope.customerId} productName={scope.productName} search={search}
    onSearchInfo={i => infos.push(i)} onPageAction={onPageAction} onVoid={vi.fn()} onChanged={vi.fn()} />);
  /** 同じ検索のまま、選んでいる買主・品目だけ替える（作り直さずに） */
  const rescope = (customerId: number | null, productName: string | null) => view.rerender(
    <SalesInspectionSheet period={period} customerId={customerId} productName={productName} search={search}
      onSearchInfo={i => infos.push(i)} onPageAction={onPageAction} onVoid={vi.fn()} onChanged={vi.fn()} />);
  /** 同じ検索のまま、頁の年度・月だけ替える（頁は検索中も年度・月を触れる） */
  const reperiod = (next: { year: number; month: number }) => view.rerender(
    <SalesInspectionSheet period={next} customerId={scope.customerId} productName={scope.productName} search={search}
      onSearchInfo={i => infos.push(i)} onPageAction={onPageAction} onVoid={vi.fn()} onChanged={vi.fn()} />);
  return { search, infos, onPageAction, key: ledgerSearchKey(search, scope), rescope, reperiod };
}
const rowOf = async (date: string, name: string) => (await screen.findByRole('button', { name: `${date} ${name} を開く` })).closest('tr') as HTMLElement;
const marks = (row: HTMLElement) => [...row.querySelectorAll('mark')].map(m => m.getAttribute('data-testid'));

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorName: '架空担当' });
  api.receivables.mockResolvedValue({ data: { receivables: {}, locks: {}, buyers: [] } });
  api.settlePaymentRequest.mockResolvedValue({ data: { recorded: false } });
  api.history.mockResolvedValue({ data: { events: [] } });
  api.originals.mockResolvedValue({ data: { originals: [], links: [] } });
  prefs.get.mockResolvedValue(null);
  resetProductsCacheForTest();
  products.getAll.mockResolvedValue({ data: [{ id: 10, name: '架空新断' }, { id: 11, name: '架空ダライ粉' }] });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('売鉄記録の検索 — 一覧', () => {
  it('① 探している間は検索口だけを読む（期間の口は読まない）。組の合計に当たれば合計の席だけが黄色', async () => {
    const { infos, key } = mount('¥245,532', [A1(), A2()]);
    const row = await rowOf('2026-11-10', '架空メタル商会');
    expect(api.search).toHaveBeenCalledWith({ amountLo: 245532, amountHi: 245532 });
    expect(api.sheet).not.toHaveBeenCalled();
    expect(marks(row)).toEqual(['sales-ledger-hit-total']);
    expect(within(row).getByTestId('sales-ledger-hit-total').textContent).toBe('¥245,532');
    // 最後の席（状態）には何も足さない
    expect(row.lastElementChild?.querySelector('mark')).toBeNull();
    await waitFor(() => expect(infos.at(-1)).toEqual({ key, shown: 1, truncated: false, more: 0 }));
  });

  it('② 入金の額に当たった: 行には出ていない数なので、買主の席の右に「入金 ¥100,000」・title に日付つきの全文。行は増えない', async () => {
    mount('10万', [A1(), A2(), B()]);
    const row = await rowOf('2026-11-10', '架空メタル商会');
    const note = within(row).getByTestId('sales-ledger-hit-note');
    expect(note.textContent).toContain('入金 ¥100,000');
    expect(note.getAttribute('title')).toBe('2026-11-11 の入金 ¥100,000 に一致');
    expect(marks(row)).toEqual(['sales-ledger-hit-note']);
    // 買主の名前は同じ席に残る・一覧の行数は組の数のまま（後端が返した組は当たりの印が無くても並べる）
    expect(within(row).getByRole('button', { name: '2026-11-10 架空メタル商会 を開く' }).textContent).toContain('架空メタル商会');
    expect(document.querySelectorAll('[data-ledger-row]')).toHaveLength(2);
    expect(marks(await rowOf('2026-11-09', '架空スチール'))).toEqual([]);
  });

  it('② 1 枚の伝票の合計・仕切書の合計に当たった: どちらも一言で言い、2 つ以上は「他 n」＋title に全部', async () => {
    mount('¥122,766', [A1(), A2()]);
    const row = await rowOf('2026-11-10', '架空メタル商会');
    const note = within(row).getByTestId('sales-ledger-hit-note');
    expect(note.textContent).toContain('伝票 No.91201 ¥122,766');
    expect(note.getAttribute('title')).toBe('伝票 No.91201 の合計 ¥122,766 に一致／伝票 No.91202 の合計 ¥122,766 に一致');
    expect(within(row).queryByTestId('sales-ledger-hit-total')).toBeNull();
    cleanup();

    mount('24.5万', [A1(), A2()]);
    const row2 = await rowOf('2026-11-10', '架空メタル商会');
    // 24.5万＝245,000〜245,999: 組の合計 ¥245,532 と仕切書 ¥245,000 の両方
    expect(marks(row2).sort()).toEqual(['sales-ledger-hit-note', 'sales-ledger-hit-total']);
    expect(within(row2).getByTestId('sales-ledger-hit-note').getAttribute('title')).toBe('仕切書の合計 ¥245,000 に一致');
  });

  it('② 伝票番号・車番・品名: 5 桁以上は伝票番号（＋金額）・4 桁までは車番（＋金額）・字は品名', async () => {
    const byNo = mount('91202', [A1(), A2()]);
    expect(byNo.search).toMatchObject({ slipNo: 91202, plate: null });
    const row = await rowOf('2026-11-10', '架空メタル商会');
    expect(within(row).getByTestId('sales-ledger-hit-note').getAttribute('title')).toBe('伝票 No.91202 に一致');
    cleanup();

    mount('5678', [A1(), A2()]);
    const row2 = await rowOf('2026-11-10', '架空メタル商会');
    expect(api.search).toHaveBeenLastCalledWith({ amountLo: 5678, amountHi: 5678, plate: '5678' });
    // 当たった車番を先頭へ出して黄色に（2 台目でも見える）
    expect(within(row2).getByTestId('sales-ledger-hit-plate').textContent).toBe('5678');
    expect(marks(row2)).toEqual(['sales-ledger-hit-plate']);
    cleanup();

    mount('12', [B()]);
    expect(within(await rowOf('2026-11-09', '架空スチール')).getByTestId('sales-ledger-hit-plate').textContent).toBe('0012');
    cleanup();

    mount('ダライ', [B()]);
    expect(within(await rowOf('2026-11-09', '架空スチール')).getByTestId('sales-ledger-hit-product').textContent).toBe('架空ダライ粉');
    cleanup();

    // 当たった品名が 2 行目でも、その品名を出して黄色に（1 行目の品名を黄色にしない）
    mount('ダライ', [slip({ slipId: 5, slipNo: 91400, customerId: 8, customerName: '架空スチール', transactionDate: '2026-11-08T09:00:00',
      items: [item(), item({ id: 6, lineNo: 2, productId: 11, productName: '架空ダライ粉' })] })]);
    const row3 = await rowOf('2026-11-08', '架空スチール');
    expect(within(row3).getByTestId('sales-ledger-hit-product').textContent).toBe('架空ダライ粉');
    expect(within(row3).getByTestId('sales-ledger-hit-product').closest('td')?.getAttribute('title')).toBe('架空ダライ粉');
  });

  it('③ 上限で切ったとき: 並べた数と、出していない組の数を頁へ伝える', async () => {
    const { infos, key } = mount('架空', [A1(), A2(), B()], { hitGroups: 39, truncated: true });
    await rowOf('2026-11-10', '架空メタル商会');
    await waitFor(() => expect(infos.at(-1)).toEqual({ key, shown: 2, truncated: true, more: 37 }));
  });

  it('④ 0 件は「全期間を探しましたが…」。買主で絞っていて 0 件なら、絞り込みのせいだと言う', async () => {
    const all = mount('¥999', []);
    expect((await screen.findByTestId('sales-ledger-empty')).textContent).toBe('全期間を探しましたが、当てはまる仕切はありません');
    await waitFor(() => expect(all.infos.at(-1)).toEqual({ key: all.key, shown: 0, truncated: false, more: 0 }));
    cleanup();

    // 当たった組はあるが、選んでいる買主（8）の物ではない
    const narrowed = mount('¥245,532', [A1(), A2()], {}, { customerId: 8 });
    expect((await screen.findByTestId('sales-ledger-empty')).textContent).toContain('選んでいる買主・品目の中には、当てはまる仕切はありません');
    await waitFor(() => expect(narrowed.infos.at(-1)).toMatchObject({ shown: 0 }));
  });

  it('③ 選んでいる買主・品目は後端へ渡す（後端が上限で切る前に当てる）。答えの鍵にも範囲が入り、範囲を替えたら探し直す', async () => {
    const { infos, key, search, rescope } = mount('架空', [A1(), A2()], { hitGroups: 1 }, { customerId: 7, productName: '架空新断' });
    await rowOf('2026-11-10', '架空メタル商会');
    expect(api.search).toHaveBeenCalledTimes(1);
    expect(api.search).toHaveBeenLastCalledWith({ text: '架空', customerId: 7, productName: '架空新断' });
    await waitFor(() => expect(infos.at(-1)).toEqual({ key, shown: 1, truncated: false, more: 0 }));
    expect(key).toBe(JSON.stringify({ text: '架空', customerId: 7, productName: '架空新断' }));

    // 買主を替える: 前の答えを前端で絞り直すのではなく、その範囲で探し直す（切られた組を取り戻せるのは後端だけ）
    api.search.mockResolvedValue({ data: { slips: [B()], statements: [], ...BASE, hitGroups: 1, truncated: false } });
    rescope(8, null);
    await rowOf('2026-11-09', '架空スチール');
    expect(api.search).toHaveBeenCalledTimes(2);
    expect(api.search).toHaveBeenLastCalledWith({ text: '架空', customerId: 8 });
    await waitFor(() => expect(infos.at(-1)).toEqual({ key: ledgerSearchKey(search, { customerId: 8, productName: null }), shown: 1, truncated: false, more: 0 }));
    expect(api.sheet).not.toHaveBeenCalled();
  });

  it('③ 期間の一覧（探していないとき）は、買主を替えても読み直さない（今までどおり前端で絞る）', async () => {
    api.sheet.mockResolvedValue({ data: { slips: [A1(), A2(), B()], statements: STATEMENTS, ...BASE } });
    const props = { period: { year: 2026, month: 11 }, productName: null, onVoid: vi.fn(), onChanged: vi.fn() };
    const view = render(<SalesInspectionSheet {...props} customerId={null} />);
    await rowOf('2026-11-09', '架空スチール');
    view.rerender(<SalesInspectionSheet {...props} customerId={7} />);
    await waitFor(() => expect(screen.queryByRole('button', { name: '2026-11-09 架空スチール を開く' })).toBeNull());
    await rowOf('2026-11-10', '架空メタル商会');
    expect(api.sheet).toHaveBeenCalledTimes(1);
    expect(api.search).not.toHaveBeenCalled();
  });

  it('③ 探している間は、年度・月を替えても読み直さない（全期間を探しているので答えは同じ・読み直すと「元に戻す」の履歴が消える）', async () => {
    const { reperiod } = mount('架空', [A1(), A2()], { hitGroups: 1 });
    await rowOf('2026-11-10', '架空メタル商会');
    expect(api.search).toHaveBeenCalledTimes(1);
    reperiod({ year: 2026, month: 9 });
    reperiod({ year: 2025, month: 12 });
    await act(async () => { await Promise.resolve(); });
    await rowOf('2026-11-10', '架空メタル商会');
    expect(api.search).toHaveBeenCalledTimes(1);
    expect(api.sheet).not.toHaveBeenCalled();
  });

  it('③ 期間の一覧（探していないとき）は、年度・月を替えたらその期間を読み直す（今までどおり）', async () => {
    api.sheet.mockResolvedValue({ data: { slips: [A1(), A2()], statements: STATEMENTS, ...BASE } });
    const props = { customerId: null, productName: null, onVoid: vi.fn(), onChanged: vi.fn() };
    const view = render(<SalesInspectionSheet {...props} period={{ year: 2026, month: 11 }} />);
    await rowOf('2026-11-10', '架空メタル商会');
    expect(api.sheet).toHaveBeenCalledTimes(1);
    view.rerender(<SalesInspectionSheet {...props} period={{ year: 2026, month: 10 }} />);
    await waitFor(() => expect(api.sheet).toHaveBeenCalledTimes(2));
    expect(api.sheet).toHaveBeenLastCalledWith({ year: 2026, month: 10 });
  });

  it('④ 読めなかったときは 0 件と言わない: 失敗を頁へ伝え、空の文ではなく読み直しの釦を出す', async () => {
    const search = parseLedgerSearch('¥245,532');
    api.search.mockRejectedValue(new Error('network'));
    const infos: LedgerSearchInfo[] = [];
    render(<SalesInspectionSheet period={{ year: 2026, month: 10 }} customerId={null} productName={null} search={search}
      onSearchInfo={i => infos.push(i)} onVoid={vi.fn()} onChanged={vi.fn()} />);
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect(screen.queryByTestId('sales-ledger-empty')).toBeNull();
    expect(infos).toEqual([{ key: ledgerSearchKey(search), shown: 0, truncated: false, failed: true }]);
    // 期間の口へ黙って切り替えない（検索の答えとして別の表を見せない）
    expect(api.sheet).not.toHaveBeenCalled();
    // 読み直すと同じ検索をもう一度
    api.search.mockResolvedValue({ data: { slips: [A1(), A2()], statements: STATEMENTS, ...BASE } });
    fireEvent.click(screen.getByRole('button', { name: '再読み込み' }));
    await rowOf('2026-11-10', '架空メタル商会');
    expect(api.search).toHaveBeenCalledTimes(2);
  });

  it('⑤ 起点（2026-11-01）より前の組は「旧・未照合」で並べ、どの数にも入れない（裁定 263）', async () => {
    const { infos } = mount('¥122,766', [B(), C()]);
    const old = await rowOf('2026-10-14', '架空メタル商会');
    expect(within(old).getByTestId('sales-ledger-pill').getAttribute('data-kind')).toBe('old');
    expect(within(old).getByTestId('sales-ledger-hit-total').textContent).toBe('¥122,766');
    // 仕切待ちの数は 11-09 の 1 組だけ。「全部」は並べた 2 組
    expect(screen.getByTestId('sales-ledger-filter-wait').textContent).toMatch(/1$/);
    expect(screen.getByTestId('sales-ledger-filter-all').textContent).toMatch(/2$/);
    await waitFor(() => expect(infos.at(-1)).toMatchObject({ shown: 2 }));
  });

  it('⑥ 直して合計が変わっても行は消えない。黄色は合計の席から外れ、「検索時の合計」として残る', async () => {
    api.correct.mockResolvedValue({ data: { id: 3, version: 4, totalAmount: 125197, taxAmount: 11382, items: [item({ id: 3, productId: 11, productName: '架空ダライ粉', unitPrice: 51.5, amount: 113815 })] } });
    mount('¥122,766', [B()]);
    const row = await rowOf('2026-11-09', '架空スチール');
    expect(marks(row)).toEqual(['sales-ledger-hit-total']);
    fireEvent.click(within(row).getByRole('button', { name: '2026-11-09 架空スチール を開く' }));
    const line = document.querySelector<HTMLElement>('[data-slip-row="3"]') as HTMLElement;
    const price = within(line).getByLabelText('単価');
    fireEvent.focus(price); fireEvent.change(price, { target: { value: '51.5' } }); fireEvent.blur(price);
    await waitFor(() => expect(row.textContent).toContain('125,197'));
    expect(document.querySelectorAll('[data-ledger-row]')).toHaveLength(1);
    expect(within(row).queryByTestId('sales-ledger-hit-total')).toBeNull();
    expect(within(row).getByTestId('sales-ledger-hit-note').getAttribute('title')).toBe('検索した時の合計 ¥122,766 に一致（今の合計とは違います）');
    // 直しても検索口を読み直さない（打っている最中に一覧を作り直さない）
    expect(api.search).toHaveBeenCalledTimes(1);
  });

  it('⑦ 快捷键「検索欄へ」: 抽屉を閉じてから頁へ渡す（操作員が録った鍵で・既定の鍵は無い）', async () => {
    prefs.get.mockResolvedValue({ version: 1, bindings: { search: 'F9' } });
    const { onPageAction } = mount('¥245,532', [A1(), A2()]);
    const row = await rowOf('2026-11-10', '架空メタル商会');
    fireEvent.click(within(row).getByRole('button', { name: '2026-11-10 架空メタル商会 を開く' }));
    expect(screen.getByTestId('sales-ledger-drawer')).toBeTruthy();
    await waitFor(() => { fireEvent.keyDown(window, { key: 'F9' }); expect(onPageAction).toHaveBeenCalledWith('search'); });
    await waitFor(() => expect(screen.queryByTestId('sales-ledger-drawer')).toBeNull());
  });

  it('⑦ 鍵を録っていなければ、F9 を押しても何も起きない（既定の鍵を勝手に決めない・裁定 234）', async () => {
    const { onPageAction } = mount('¥245,532', [A1(), A2()]);
    await rowOf('2026-11-10', '架空メタル商会');
    fireEvent.keyDown(window, { key: 'F9' });
    await new Promise(r => setTimeout(r, 50));
    expect(onPageAction).not.toHaveBeenCalled();
  });

  it('⑧ 絞り込みの帯: 状態の釦 9 個（原本なしの確定を含む）は 1 行目を独りで使い、切替は必ずその外（1366 幅で言語ごとに行が変わらない）', async () => {
    mount('¥245,532', [A1(), A2()]);
    await rowOf('2026-11-10', '架空メタル商会');
    const group = screen.getByTestId('sales-ledger-filters');
    expect(group.querySelectorAll('button')).toHaveLength(9);
    expect(within(group).getByTestId('sales-ledger-filter-noOriginal')).toBeTruthy();
    // 1 行目を独りで使う＝幅いっぱい。帯そのものが container で、帯が 1810px 以上のときだけ横に並ぶ
    const cls = group.className.split(/\s+/);
    expect(cls).toContain('w-full');
    expect(cls).toContain('[@container_(min-width:1810px)]:w-auto');
    const bar = screen.getByTestId('sales-ledger-bar');
    expect(group.parentElement).toBe(bar);
    expect(bar.className.split(/\s+/)).toContain('[container-type:inline-size]');
    expect(group.contains(screen.getByTestId('sales-ledger-view-rows'))).toBe(false);
  });
});
