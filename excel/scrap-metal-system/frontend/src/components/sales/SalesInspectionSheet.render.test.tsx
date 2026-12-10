// @vitest-environment jsdom
//
// 売鉄記録の検収（裁定 258〔仮番〕）。守るのは:
// ① 打った値が自動で保存され、後端へ送る形（版数・行・うちの行）が正しいこと
// ② 仕切書の合計が 0 円差なら Enter で組ごと確認済になること
// ③ 正味がマイナスの伝票は保存も確認もしないこと（後端の門と同じ）
// ④ 請求書に載った伝票は欄が読み取りのみで、直せない理由が出ること
// ⑤ 保存が返った後も行の key が変わらない＝打っている欄からカーソルが飛ばないこと
// 名前・車番は全部架空。
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InspectionItem, InspectionSlip } from '../../api/salesRecords';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';

const api = vi.hoisted(() => ({ sheet: vi.fn(), correct: vi.fn(), check: vi.fn(), uncheck: vi.fn(), putStatement: vi.fn(), recordPayment: vi.fn(), putTerms: vi.fn(), receivables: vi.fn(), voidPayment: vi.fn(), settlePaymentRequest: vi.fn(), history: vi.fn(), originals: vi.fn(), originalContent: vi.fn(), addOriginal: vi.fn(), retireOriginal: vi.fn(), documents: vi.fn(), printDocument: vi.fn(), documentPdf: vi.fn(), taxAck: vi.fn() }));
const products = vi.hoisted(() => ({ getAll: vi.fn() }));
const slips = vi.hoisted(() => ({ confirmSaleRecord: vi.fn() }));
vi.mock('../../api/salesRecords', () => ({ salesInspectionApi: api }));
vi.mock('../../api/slips', () => ({ slipApi: slips }));
vi.mock('../../api/products', () => ({ productApi: products }));
// 画像の加工（canvas）は jsdom に無い。原本の取り込みは送る形だけを見る
const prep = vi.hoisted(() => ({ prepareOriginal: vi.fn() }));
vi.mock('../../utils/saleOriginalFile', () => prep);
const prefs = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../api/uiPrefs', () => ({ uiPrefsApi: { get: (k: string) => prefs.get(k), put: vi.fn(() => Promise.resolve()) } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
import { toast } from 'sonner';
import SalesInspectionSheet, { resetProductsCacheForTest } from './SalesInspectionSheet';

const item = (o: Partial<InspectionItem> = {}): InspectionItem => ({
  id: 1, lineNo: 1, productId: 10, productName: '架空新断', grossWeight: 5210, emptyWeight: 2980, dustRate: 0,
  dustDeduction: 0, weightDeduction: 20, netWeight: 2210, unitPrice: 50.5, priceTaxMode: 'EXCL', amount: 111605,
  unit: 'kg', splitOfLineNo: null, ...o,
});
const slip = (o: Partial<InspectionSlip> = {}): InspectionSlip => ({
  slipId: 1, slipNo: 91201, transactionDate: '2026-10-14T10:00:00', customerId: 7, customerName: '架空メタル商会',
  plateNo: '1234', status: 'PRINTED', version: 3, taxRate: 10, taxAmount: 11161, totalAmount: 122766, inSales: true,
  legacy: false, lock: null, checkedAt: null, checkedBy: null, baselineJson: null, items: [item()], ...o,
});

function mount(list: InspectionSlip[], statements: unknown[] = [], extra: Record<string, unknown> = {}) {
  api.sheet.mockResolvedValue({ data: { slips: list, statements, ...extra } });
  const onChanged = vi.fn();
  render(<SalesInspectionSheet period={{ year: 2026, month: 10 }} customerId={null} productName={null} onVoid={vi.fn()} onChanged={onChanged} />);
  return { onChanged };
}
// 裁定 261〔仮番〕: 一覧は仕切書 1 枚 1 行。明細は行を押して右の抽屉で直す
const openDrawer = async (label = '2026-10-14 架空メタル商会 を開く') => {
  if (!screen.queryByTestId('sales-ledger-drawer')) fireEvent.click(await screen.findByRole('button', { name: label }));
  return screen.getByTestId('sales-ledger-drawer');
};
const firstRow = async (slipId = 1) => {
  await screen.findByTestId('sales-inspection-sheet');
  await openDrawer();
  const row = document.querySelector<HTMLElement>(`[data-slip-row="${slipId}"]`);
  if (!row) throw new Error('row not found');
  return row;
};
/** 少なく入った時だけ「残りは未収で残す」を選ぶ（裁定 261③ より前の一部入金と同じ扱い・この試験の主題ではない） */
const keepRestUnpaid = (root: HTMLElement) => { const b = within(root).queryByTestId('ledger-pay-short-keep'); if (b) fireEvent.click(b); };
const type = (input: HTMLElement, text: string) => {
  fireEvent.focus(input);
  fireEvent.change(input, { target: { value: text } });
  fireEvent.blur(input);
};

// 「今日」を固定する（期日超過の判断は jstToday() と比べる）。実時計のままだと、組の既定の期日（recv の 2026-12-10）を
// 本物の今日が越えた日から ㊺ が赤くなった（2026-12-11 Nightly full）。Date だけ偽にし、待ち合わせ（setTimeout）は実時計のまま
const TODAY = new Date('2026-11-20T12:00:00+09:00');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: TODAY });
  vi.resetAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorName: '架空担当' });
  api.check.mockResolvedValue({ data: { checked: 1 } });
  api.putStatement.mockResolvedValue({ data: null });
  api.receivables.mockResolvedValue({ data: { receivables: {}, locks: {}, buyers: [] } });
  api.settlePaymentRequest.mockResolvedValue({ data: { recorded: false } });
  prefs.get.mockResolvedValue(null);
  api.history.mockResolvedValue({ data: { events: [] } });
  api.originals.mockResolvedValue({ data: { originals: [], links: [] } });
  api.documents.mockResolvedValue({ data: { documents: [], confirmed: false } });
  api.taxAck.mockResolvedValue({ data: { acked: 1 } });
  resetProductsCacheForTest();
  sessionStorage.clear();  // 入金の請求の鍵（utils/salePayment）を前の試験から持ち越さない
  products.getAll.mockResolvedValue({ data: [{ id: 10, name: '架空新断', saleDeductionRate: 1 }, { id: 11, name: '架空ダライ粉' }] });
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('売鉄記録の検収', () => {
  it('① 単価を打つと 0.7 秒後に版数つきで保存し、後端の合計で版数を進める', async () => {
    api.correct.mockResolvedValue({ data: { id: 1, version: 4, totalAmount: 125197, taxAmount: 11382, items: [item({ unitPrice: 51.5, amount: 113815 })] } });
    const { onChanged } = mount([slip()]);
    const row = await firstRow();
    type(within(row).getByLabelText('単価'), '51.5');
    await waitFor(() => expect(api.correct).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect(api.correct).toHaveBeenCalledWith(1, { version: 3, items: [expect.objectContaining({
      itemId: 1, productName: '架空新断', grossWeight: 5210, emptyWeight: 2980, ownDeduction: 20, unitPrice: 51.5, priceTaxMode: 'EXCL', splitOf: null,
    })] });
    await waitFor(() => expect(within(row).getByText('保存済')).toBeTruthy());
    expect(onChanged).toHaveBeenCalled();
    // 画面の合計は前端の計算（後端と同じ口径）: 2210 × 51.5 = 113815 → 外税 round(11381.5)=11382 → 125197
    expect(row.textContent).toContain('125,197');
  });

  it('① うち: 元の行から 300kg を別の品名で分けると、元の行の位置を splitOf で送る', async () => {
    api.correct.mockResolvedValue({ data: { id: 1, version: 4, totalAmount: 1, taxAmount: 0, items: [item(), item({ id: 2, lineNo: 2 })] } });
    mount([slip()]);
    const row = await firstRow();
    fireEvent.click(within(row).getByRole('button', { name: 'うち' }));
    const table = row.closest('table') as HTMLTableElement;
    const childRow = table.querySelectorAll('tbody tr')[2] as HTMLElement; // 0 は組の帯・1 は元の行
    type(within(childRow).getAllByLabelText('品名')[0], '架空ダライ粉');
    type(within(childRow).getByLabelText('正味'), '300');
    type(within(childRow).getByLabelText('単価'), '30');
    await waitFor(() => expect(api.correct).toHaveBeenCalled(), { timeout: 2000 });
    const body = api.correct.mock.calls.at(-1)?.[1] as { items: Array<Record<string, unknown>> };
    expect(body.items).toHaveLength(2);
    expect(body.items[1]).toMatchObject({ itemId: null, productName: '架空ダライ粉', grossWeight: 300, emptyWeight: 0, unitPrice: 30, splitOf: 1 });
    expect(body.items[0]).toMatchObject({ itemId: 1, ownDeduction: 20 });
  });

  it('② 仕切書の合計がこちらと同じなら Enter で組ごと確認済にする（版数を添える）', async () => {
    mount([slip(), slip({ slipId: 2, slipNo: 91202, version: 5, plateNo: '5678' })]);
    await firstRow();
    const input = screen.getByLabelText('2026-10-14 架空メタル商会 の仕切書の合計');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '245532' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(api.check).toHaveBeenCalledWith([{ slipId: 1, version: 3 }, { slipId: 2, version: 5 }]));
    expect(api.putStatement).toHaveBeenCalledWith({ date: '2026-10-14', customerId: 7, total: 245532 });
    expect(screen.getByTestId('sales-inspection-match').textContent).toContain('一致');
  });

  it('② 10 円以内の端数は 1 回目の Enter では確認せず、もう一度 Enter で確認する', async () => {
    mount([slip()]);
    await firstRow();
    const input = screen.getByLabelText('2026-10-14 架空メタル商会 の仕切書の合計');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '122760' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(screen.getByTestId('sales-inspection-match').textContent).toContain('もう一度 Enter'));
    expect(api.check).not.toHaveBeenCalled();
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(api.check).toHaveBeenCalledWith([{ slipId: 1, version: 3 }]));
  });

  it('③ 正味がマイナスの伝票は保存せず（未保存）、確認の釦も押せない', async () => {
    mount([slip()]);
    const row = await firstRow();
    type(within(row).getByLabelText('正味'), '3000');
    // 3000 は重量 2230 を超えるので重量を 3000 に置き換える（マイナスにはならない）→ 次に空車重量を足してマイナスへ
    fireEvent.click(screen.getByRole('button', { name: '詳細（重量も）' }));
    type(within(row).getByLabelText('空車重量'), '4000');
    await waitFor(() => expect(within(row).getByText('未保存')).toBeTruthy(), { timeout: 2000 });
    expect(api.correct).not.toHaveBeenCalled();
    expect((within(row).getByRole('button', { name: '確認' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('④ 請求書に載った伝票は欄が読み取りのみで、直せない理由を出す', async () => {
    mount([slip({ lock: 'INVOICED' })]);
    const row = await firstRow();
    expect((within(row).getByLabelText('単価') as HTMLInputElement).readOnly).toBe(true);
    expect(within(row).getByText('🔒 直せない')).toBeTruthy();
    expect(within(row).queryByRole('button', { name: 'うち' })).toBeNull();
  });

  it('⑥ StrictMode の付け外しの後でも読み込みの結果を描く（骨組みのまま止まらない・11-10 実測）', async () => {
    api.sheet.mockResolvedValue({ data: { slips: [slip()], statements: [] } });
    render(<StrictMode><SalesInspectionSheet period={{ year: 2026, month: 10 }} customerId={null} productName={null} onVoid={vi.fn()} onChanged={vi.fn()} /></StrictMode>);
    await waitFor(() => expect(document.querySelector('[data-ledger-row]')).not.toBeNull());
    expect(screen.queryByTestId('sales-inspection-loading')).toBeNull();
    await openDrawer();
    expect(document.querySelector('[data-slip-row="1"]')).not.toBeNull();
  });

  it('⑦ 保存が 0.7 秒より遅くても、同じ伝票の 2 回目は 1 回目が返って版数が進んでから送る（PR #1504 査読）', async () => {
    let resolve!: (v: unknown) => void;
    api.correct.mockReturnValueOnce(new Promise(r => { resolve = r; }))
      .mockResolvedValueOnce({ data: { id: 1, version: 5, totalAmount: 1, taxAmount: 0, items: [item({ unitPrice: 52 })] } });
    mount([slip()]);
    const row = await firstRow();
    type(within(row).getByLabelText('単価'), '51.5');
    await waitFor(() => expect(api.correct).toHaveBeenCalledTimes(1), { timeout: 2000 });
    type(within(row).getByLabelText('単価'), '52');
    await new Promise(r => setTimeout(r, 1000));
    expect(api.correct).toHaveBeenCalledTimes(1); // 在途の間は送らない（送れば同じ版数で 409）
    await act(async () => { resolve({ data: { id: 1, version: 4, totalAmount: 1, taxAmount: 0, items: [item({ unitPrice: 51.5 })] } }); });
    await waitFor(() => expect(api.correct).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect(api.correct.mock.calls[1][1]).toMatchObject({ version: 4, items: [expect.objectContaining({ unitPrice: 52 })] });
    await waitFor(() => expect(within(row).getByText('保存済')).toBeTruthy());
    // 保存し直した後は確認できる（予約の札が残って「保存中」のまま止まらない）
    fireEvent.click(within(row).getByRole('button', { name: '確認' }));
    await waitFor(() => expect(api.check).toHaveBeenCalledWith([{ slipId: 1, version: 5 }]));
  });

  it('⑧ 保存に失敗した伝票は確認しない（画面の値と DB の値が違うまま確認済にしない・PR #1504 査読）', async () => {
    api.correct.mockRejectedValue({ response: { status: 500, data: { message: '架空の失敗' } } });
    mount([slip()]);
    const row = await firstRow();
    type(within(row).getByLabelText('単価'), '51.5');
    await waitFor(() => expect(api.correct).toHaveBeenCalledTimes(1), { timeout: 2000 });
    await new Promise(r => setTimeout(r, 50));
    fireEvent.click(within(row).getByRole('button', { name: '確認' }));
    await new Promise(r => setTimeout(r, 50));
    expect(api.check).not.toHaveBeenCalled();
  });

  it('⑨ 消して保存した行を元に戻すと、新しい行として送る（消えた明細 ID を送らない・PR #1504 査読）', async () => {
    const two = slip({ items: [item(), item({ id: 2, lineNo: 2, productName: '架空ダライ粉', unitPrice: 30 })] });
    api.correct.mockResolvedValueOnce({ data: { id: 1, version: 4, totalAmount: 1, taxAmount: 0, items: [item()] } })
      .mockResolvedValueOnce({ data: { id: 1, version: 5, totalAmount: 1, taxAmount: 0, items: [item(), item({ id: 3, lineNo: 2 })] } });
    mount([two]);
    const row = await firstRow();
    const table = row.closest('table') as HTMLTableElement;
    fireEvent.click(within(table.querySelectorAll('tbody tr')[2] as HTMLElement).getByRole('button', { name: '「架空ダライ粉」の行を消す' }));
    await waitFor(() => expect(api.correct).toHaveBeenCalledTimes(1), { timeout: 2000 });
    await waitFor(() => expect(within(row).getByText('保存済')).toBeTruthy());
    fireEvent.click(within(screen.getByTestId('sales-ledger-drawer')).getAllByTitle(/架空ダライ粉/).find(el => el.tagName === 'BUTTON') as HTMLElement);
    await waitFor(() => expect(api.correct).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect((api.correct.mock.calls[1][1] as { items: Array<{ itemId: number | null }> }).items.map(x => x.itemId)).toEqual([1, null]);
  });

  it('⑩ 打ってすぐ画面を離れても（絞り込み・月の切替で外れても）予約していた保存は送る（PR #1504 査読）', async () => {
    api.correct.mockResolvedValue({ data: { id: 1, version: 4, totalAmount: 1, taxAmount: 0, items: [item({ unitPrice: 51.5 })] } });
    mount([slip()]);
    const row = await firstRow();
    type(within(row).getByLabelText('単価'), '51.5');
    cleanup();
    await waitFor(() => expect(api.correct).toHaveBeenCalledTimes(1));
    expect(api.correct.mock.calls[0][1]).toMatchObject({ version: 3, items: [expect.objectContaining({ unitPrice: 51.5 })] });
  });

  it('⑤ 保存が返っても行は作り直さない（足したばかりの行でも、次の欄のカーソルが残る）', async () => {
    let resolve!: (v: unknown) => void;
    api.correct.mockReturnValue(new Promise(r => { resolve = r; }));
    mount([slip()]);
    const row = await firstRow();
    fireEvent.click(within(row).getByRole('button', { name: '＋品名' }));
    const table = row.closest('table') as HTMLTableElement;
    const added = table.querySelectorAll('tbody tr')[2] as HTMLElement;
    type(within(added).getAllByLabelText('品名')[0], '架空ダライ粉');
    type(within(added).getByLabelText('単価'), '30');
    await waitFor(() => expect(api.correct).toHaveBeenCalled(), { timeout: 2000 });
    const net = within(added).getByLabelText('正味');
    net.focus();
    // 後端は足した行へ id 2 を振って返す（前端の行の key は保存の前と同じでなければならない）
    await act(async () => { resolve({ data: { id: 1, version: 4, totalAmount: 1, taxAmount: 0, items: [item(), item({ id: 2, lineNo: 2, productName: '架空ダライ粉', unitPrice: 30 })] } }); });
    await waitFor(() => expect(within(row).getByText('保存済')).toBeTruthy());
    expect(document.body.contains(net)).toBe(true);
    expect(document.activeElement).toBe(net);
    // id は渡っている: 次の保存では itemId 2 で送る
    type(within(added).getByLabelText('単価'), '31');
    await waitFor(() => expect(api.correct).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect((api.correct.mock.calls[1][1] as { items: Array<{ itemId: number | null }> }).items.map(x => x.itemId)).toEqual([1, 2]);
  });

  it('⑪ 一覧は仕切書 1 枚 1 行（伝票 2 枚でも 1 行）。仕切書を打つまで買主 kg は「—」・札は仕切待ち・絞りの数が合う', async () => {
    mount([slip(), slip({ slipId: 2, slipNo: 91202, plateNo: '1234' }), slip({ slipId: 3, slipNo: 91203, customerId: 8, customerName: '架空鋼材', transactionDate: '2026-10-15T09:00:00', checkedAt: '2026-10-15T12:00:00' })]);
    const list = await screen.findByTestId('sales-ledger-list');
    const rows = list.querySelectorAll<HTMLElement>('[data-ledger-row]');
    expect(rows).toHaveLength(2);
    const first = Array.from(rows).find(r => r.textContent?.includes('架空メタル商会')) as HTMLElement;
    expect(first.textContent).toContain('1234'); // 同じ車番は 1 つ
    expect(first.textContent?.match(/1234/g)).toHaveLength(1);
    expect(first.textContent).toContain('4,420'); // 当社 kg 2210 × 2
    expect(within(first).getByTitle('仕切書を打つまで買主の重さは分かりません').textContent).toBe('—');
    expect(within(first).getByTestId('sales-ledger-pill').textContent).toBe('仕切待ち');
    expect(screen.getByRole('button', { name: /仕切待ち/ }).textContent).toContain('1');
    expect(screen.getByRole('button', { name: /確定済/ }).textContent).toContain('1');
    // 絞ると 1 行だけ残る
    fireEvent.click(screen.getByRole('button', { name: /確定済/ }));
    expect(screen.getByTestId('sales-ledger-list').querySelectorAll('[data-ledger-row]')).toHaveLength(1);
    expect(screen.getByTestId('sales-ledger-list').textContent).toContain('架空鋼材');
  });

  it('⑫ 抽屉は浮き層（一覧を押し下げない）・Escape で閉じて元の釦へカーソルを戻す・開くと仕切書の合計にカーソル', async () => {
    mount([slip()]);
    const opener = await screen.findByRole('button', { name: '2026-10-14 架空メタル商会 を開く' });
    opener.focus();
    fireEvent.click(opener);
    const drawer = screen.getByTestId('sales-ledger-drawer');
    expect(drawer.getAttribute('role')).toBe('dialog');
    await waitFor(() => expect(document.activeElement).toBe(within(drawer).getByLabelText('2026-10-14 架空メタル商会 の仕切書の合計')));
    expect(screen.getByTestId('sales-ledger-list').closest('[aria-hidden="true"]')).not.toBeNull();
    // 何も打っていない欄からの Escape は 1 回で閉じる
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('sales-ledger-drawer')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '2026-10-14 架空メタル商会 を開く' }));
  });

  it('⑫b クリックで釦にカーソルが乗らない（Safari）・開く前に別の行にカーソルがあっても、閉じたら開いていた行の釦へ戻す', async () => {
    mount([slip(), slip({ slipId: 2, slipNo: 91202, transactionDate: '2026-10-13T10:00:00' })]);
    const other = await screen.findByRole('button', { name: '2026-10-13 架空メタル商会 を開く' });
    other.focus();
    fireEvent.click(screen.getByRole('button', { name: '2026-10-14 架空メタル商会 を開く' }));
    const drawer = screen.getByTestId('sales-ledger-drawer');
    await waitFor(() => expect(drawer.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('sales-ledger-drawer')).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '2026-10-14 架空メタル商会 を開く' }));
  });

  it('⑫c 打ちかけ（Enter も離れもせず）のまま快捷键で次の仕切へ移っても・抽屉を閉じても、打った値を保存する（PR #1522 査読）', async () => {
    prefs.get.mockResolvedValue({ version: 1, bindings: { nextOpen: 'F7', details: 'F6' } });
    api.correct.mockResolvedValue({ data: { id: 1, version: 4, totalAmount: 1, taxAmount: 0, items: [item({ unitPrice: 51.5 })] } });
    mount([slip(), slip({ slipId: 2, slipNo: 91202, transactionDate: '2026-10-13T10:00:00' })]);
    const row = await firstRow();
    await new Promise(r => setTimeout(r, 0)); // 録ったキーを読み終える
    const price = within(row).getByLabelText('単価') as HTMLInputElement;
    price.focus();
    fireEvent.change(price, { target: { value: '51.5' } });
    fireEvent.keyDown(window, { key: 'F7' });
    await waitFor(() => expect(screen.getByTestId('sales-ledger-drawer').getAttribute('aria-label')).toContain('2026-10-13'));
    await waitFor(() => expect(api.correct).toHaveBeenCalledTimes(1), { timeout: 2000 });
    expect(api.correct.mock.calls[0]).toEqual([1, expect.objectContaining({ items: [expect.objectContaining({ unitPrice: 51.5 })] })]);
    // 閉じる快捷键でも同じ
    const row2 = document.querySelector<HTMLElement>('[data-slip-row="2"]') as HTMLElement;
    const price2 = within(row2).getByLabelText('単価') as HTMLInputElement;
    price2.focus();
    fireEvent.change(price2, { target: { value: '60' } });
    fireEvent.keyDown(window, { key: 'F6' });
    await waitFor(() => expect(screen.queryByTestId('sales-ledger-drawer')).toBeNull());
    await waitFor(() => expect(api.correct).toHaveBeenCalledTimes(2), { timeout: 2000 });
    expect(api.correct.mock.calls[1]).toEqual([2, expect.objectContaining({ items: [expect.objectContaining({ unitPrice: 60 })] })]);
  });

  it('⑬ 仕切書と 1 円も違わず自動で確定したら、「確定を戻す」の付いた知らせを出し、押すと戻す', async () => {
    const { toast } = await import('sonner');
    api.uncheck.mockResolvedValue({ data: null });
    mount([slip()]);
    await firstRow();
    const input = screen.getByLabelText('2026-10-14 架空メタル商会 の仕切書の合計');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '122766' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(api.check).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('仕切書と合ったので 1 枚を確定しました', expect.objectContaining({ action: expect.objectContaining({ label: '確定を戻す' }) })));
    const call = vi.mocked(toast.success).mock.calls.find(c => c[0] === '仕切書と合ったので 1 枚を確定しました');
    (call?.[1] as unknown as { action: { onClick: () => void } }).action.onClick();
    await waitFor(() => expect(api.uncheck).toHaveBeenCalled());
  });

  // ===== 第 2 便（入金・旧い未照合・検収の指摘 ①②③） =====
  const recv = (o: Record<string, unknown> = {}) => ({ shipmentId: 501, shipmentNo: 'SH-1', total: 122766, paid: 0, dueDate: '2026-12-10',
    status: 'awaiting_payment', invoiced: false, payments: [], ...o });
  const START = { ledgerStart: '2026-11-01', buyers: [{ customerId: 7, closingDay: 20, paymentDay: 10 }] };

  it('⑭ 確定した組は開いても仕切書の合計にカーソルを置かず、欄は読むだけ（指摘 ①）', async () => {
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    const input = within(drawer).getByLabelText('2026-11-04 架空メタル商会 の仕切書の合計') as HTMLInputElement;
    await waitFor(() => expect(document.activeElement).toBe(drawer));
    expect(input.readOnly).toBe(true);
    expect(input.dataset.autofocus).toBeUndefined();
  });

  it('⑮ 表を作り直しても（月の切替・StrictMode）商品の候補は 1 回しか取らない（指摘 ③）', async () => {
    api.sheet.mockResolvedValue({ data: { slips: [slip()], statements: [] } });
    const props = { period: { year: 2026, month: 10 }, customerId: null, productName: null, onVoid: vi.fn(), onChanged: vi.fn() };
    const { rerender } = render(<StrictMode><SalesInspectionSheet key="a" {...props} /></StrictMode>);
    await screen.findByTestId('sales-ledger-list');
    rerender(<StrictMode><SalesInspectionSheet key="b" {...props} /></StrictMode>);
    await screen.findByTestId('sales-ledger-list');
    expect(products.getAll).toHaveBeenCalledTimes(1);
  });

  it('⑯ 抽屉の伝票に何を直したか（消した品名と kg）が出る・一覧の差の欄にも同じ文（指摘 ②）', async () => {
    const baselineJson = JSON.stringify([{ productName: '架空新断', netWeight: 2210, unitPrice: 50.5, amount: 111605 }, { productName: '架空アルミ缶', netWeight: 141, unitPrice: 120, amount: 16920 }]);
    mount([slip({ baselineJson })]);
    const list = await screen.findByTestId('sales-ledger-list');
    expect(within(list).getByTitle('架空アルミ缶 141 kg を削除').textContent).toBe('−141');
    const drawer = await openDrawer();
    expect(within(drawer).getByTestId('sales-ledger-changes').textContent).toBe('直した所：架空アルミ缶 141 kg を削除');
  });

  it('㊶ 抽屉を開いたまま直して保存すると、少し待って経緯を読み直す。読み直す間も前の並びは出したまま（A #1570 ②・111）', async () => {
    api.history.mockResolvedValue({ data: { events: [{ kind: 'audit', at: '2026-10-14T10:00:00', action: 'CREATE', slipId: 1, slipNo: 91201, by: '架空担当' }] } });
    api.correct.mockResolvedValue({ data: { id: 1, version: 4, totalAmount: 125197, taxAmount: 11382, items: [item({ unitPrice: 51.5, amount: 113815 })] } });
    mount([slip()]);
    const row = await firstRow();
    const hist = await screen.findByTestId('ledger-history');
    await waitFor(() => expect(api.history).toHaveBeenCalledTimes(1));
    const shown = await waitFor(() => { const t = hist.textContent ?? ''; expect(t).toContain('10/14 10:00'); return t; });
    type(within(row).getByLabelText('単価'), '51.5');
    await waitFor(() => expect(within(row).getByText('保存済')).toBeTruthy(), { timeout: 2000 });
    // 保存の直後（0.5 秒）はまだ読まない（打つたびに読み直さない）・前の並びはそのまま
    await act(() => new Promise(r => setTimeout(r, 500)));
    expect(api.history).toHaveBeenCalledTimes(1);
    expect(hist.textContent).toBe(shown);
    await waitFor(() => expect(api.history).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(api.history).toHaveBeenLastCalledWith([1]);
  });

  it('⑰ 11/1 より前の仕切待ちは「旧・未照合」で、仕切待ちの数に入らない（開けば確定できる）', async () => {
    mount([slip(), slip({ slipId: 2, slipNo: 91202, transactionDate: '2026-11-04T10:00:00' })], [], START);
    const list = await screen.findByTestId('sales-ledger-list');
    const kinds = Array.from(list.querySelectorAll<HTMLElement>('[data-testid="sales-ledger-pill"]')).map(p => p.textContent);
    expect(kinds.sort()).toEqual(['仕切待ち', '旧・未照合']);
    expect(screen.getByTestId('sales-ledger-filter-wait').textContent).toContain('1');
    const drawer = await openDrawer();
    expect((within(drawer).getByLabelText('2026-10-14 架空メタル商会 の仕切書の合計') as HTMLInputElement).readOnly).toBe(false);
  });

  it('⑱ 確定した組の抽屉で入金を記録すると、残っている伝票へ額を送り、売掛金の欄だけ取り直す・旧い記録なしは「記録なし」', async () => {
    api.recordPayment.mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    api.receivables.mockResolvedValue({ data: { receivables: { '1': recv({ paid: 100000, status: 'partial_paid' }) }, locks: { '1': 'RECEIVED' }, buyers: START.buyers } });
    mount([
      slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() }),
      slip({ slipId: 2, slipNo: 91202, customerId: 8, customerName: '架空鋼材', transactionDate: '2026-10-10T10:00:00', checkedAt: '2026-10-11T09:00:00', receivable: recv({ shipmentId: 502 }) }),
    ], [], START);
    const list = await screen.findByTestId('sales-ledger-list');
    const old = Array.from(list.querySelectorAll<HTMLElement>('[data-ledger-row]')).find(r => r.textContent?.includes('架空鋼材')) as HTMLElement;
    expect(within(old).getByTitle('入金の記録なし（この頃の入金はこの画面で付けていません）').textContent).toBe('記録なし');
    expect(screen.getByTestId('sales-ledger-filter-payWait').textContent).toContain('¥122,766');
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    expect(within(drawer).getByTestId('ledger-pay-terms').textContent).toBe('毎月 20 日 締め・翌月 10 日 入金');
    expect((within(drawer).getByTestId('ledger-pay-amount') as HTMLInputElement).value).toBe('122766');
    fireEvent.change(within(drawer).getByTestId('ledger-pay-amount'), { target: { value: '100,000' } });
    keepRestUnpaid(drawer);
    const calls = api.sheet.mock.calls.length;
    fireEvent.click(within(drawer).getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledWith(expect.objectContaining({ customerId: 7, slipIds: [1], amount: 100000, method: 'BANK_TRANSFER' })));
    await waitFor(() => expect(api.receivables).toHaveBeenCalledWith([1]));
    await waitFor(() => expect(within(drawer).getByTestId('ledger-pay-section').textContent).toContain('¥22,766'));
    expect(api.sheet.mock.calls.length).toBe(calls);
  });

  it('⑳ 入金の前に別の組の打ちかけを保存し切り、入金の後も表を取り直さない（打った値が残る・Codex P1）', async () => {
    api.correct.mockResolvedValue({ data: { id: 2, version: 6, totalAmount: 125197, taxAmount: 11382, items: [item({ id: 2, unitPrice: 51.5, amount: 113815 })] } });
    api.recordPayment.mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    mount([
      slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() }),
      slip({ slipId: 2, slipNo: 91202, version: 5, plateNo: '5678', transactionDate: '2026-11-06T10:00:00', items: [item({ id: 2 })] }),
    ], [], START);
    await screen.findByTestId('sales-ledger-list');
    const d2 = await openDrawer('2026-11-06 架空メタル商会 を開く');
    type(within(d2.querySelector<HTMLElement>('[data-slip-row="2"]') as HTMLElement).getByLabelText('単価'), '51.5');
    fireEvent.click(within(d2).getAllByRole('button').find(b => b.getAttribute('aria-label')?.includes('Esc')) as HTMLElement);
    const d1 = await openDrawer('2026-11-04 架空メタル商会 を開く');
    await waitFor(() => expect(d1.querySelector('[data-slip-row="1"]')).not.toBeNull());
    fireEvent.click(within(d1).getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalled());
    expect(api.correct).toHaveBeenCalledWith(2, expect.objectContaining({ version: 5 }));
    expect(api.correct.mock.invocationCallOrder[0]).toBeLessThan(api.recordPayment.mock.invocationCallOrder[0]);
    await waitFor(() => expect(api.receivables).toHaveBeenCalledWith([1, 2]));
    expect(api.sheet).toHaveBeenCalledTimes(1);
    fireEvent.click(within(d1).getAllByRole('button').find(b => b.getAttribute('aria-label')?.includes('Esc')) as HTMLElement);
    const again = await openDrawer('2026-11-06 架空メタル商会 を開く');
    await waitFor(() => expect((within(again.querySelector<HTMLElement>('[data-slip-row="2"]') as HTMLElement).getByLabelText('単価') as HTMLInputElement).value).toBe('51.5'));
  });

  it('㉑ 直して保存すると売掛金の欄だけ取り直し、打っていない入金の額は新しい残に合わせる（Codex P2）', async () => {
    api.correct.mockResolvedValue({ data: { id: 1, version: 4, totalAmount: 125197, taxAmount: 11382, items: [item({ unitPrice: 51.5, amount: 113815 })] } });
    api.receivables.mockResolvedValue({ data: { receivables: { '1': recv({ total: 125197 }) }, locks: { '1': null }, buyers: START.buyers } });
    mount([slip({ transactionDate: '2026-11-04T10:00:00', receivable: recv() })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    expect((within(drawer).getByTestId('ledger-pay-amount') as HTMLInputElement).value).toBe('122766');
    type(within(drawer.querySelector<HTMLElement>('[data-slip-row="1"]') as HTMLElement).getByLabelText('単価'), '51.5');
    await waitFor(() => expect(api.receivables).toHaveBeenCalledWith([1]), { timeout: 2000 });
    await waitFor(() => expect((within(drawer).getByTestId('ledger-pay-amount') as HTMLInputElement).value).toBe('125197'));
    expect(api.sheet).toHaveBeenCalledTimes(1);
  });

  it('㉒ 入金の釦を続けて 2 回押しても入金は 1 本だけ送る（後端は冪等でない・A 11-11）', async () => {
    let resolvePay: (v: unknown) => void = () => {};
    api.recordPayment.mockImplementation(() => new Promise(r => { resolvePay = r; }));
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    const submit = within(drawer).getByTestId('ledger-pay-submit');
    // act を通さず同じ瞬間に 2 回（描画で釦が無効になる前・実機の速い連打や Enter の連続と同じ）
    submit.click(); submit.click();
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalled());
    await new Promise(r => setTimeout(r, 20));
    fireEvent.click(submit);
    expect(api.recordPayment).toHaveBeenCalledTimes(1);
    resolvePay({ data: { paymentId: 9, allocations: [] } });
    await waitFor(() => expect(api.receivables).toHaveBeenCalled());
  });

  it('㉓ 組を跨いだ入金を 1 組の抽屉で取り消すときは、まるごと外れると言い、連帯する組を日付・買主・額で並べ、その買主の伝票を全部取り直す（A・線主 11-11）', async () => {
    api.voidPayment.mockResolvedValue({ data: { paymentId: 9, slipIds: [1, 2] } });
    const pay = (allocated: number) => ({ paymentId: 9, paymentDate: '2026-11-08', method: 'BANK_TRANSFER', allocated, amount: 150000, operatorName: null, notes: null });
    mount([
      slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv({ paid: 122766, status: 'settled', payments: [pay(122766)] }) }),
      slip({ slipId: 2, slipNo: 91202, plateNo: '5678', transactionDate: '2026-11-06T10:00:00', checkedAt: '2026-11-07T09:00:00', receivable: recv({ shipmentId: 502, paid: 27234, payments: [pay(27234)] }) }),
    ], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    const voidBtn = within(within(drawer).getByTestId('ledger-pay-list')).getByRole('button', { name: '取り消す' });
    fireEvent.click(voidBtn);
    expect(within(drawer).getByTestId('ledger-pay-section').textContent).toContain('取り消すと入金 ¥150,000 がまるごと外れます');
    const spread = within(drawer).getByTestId('ledger-void-spread');
    expect(spread.textContent).toContain('次の 2 組から外れます');
    expect([...spread.querySelectorAll('li')].map(li => li.textContent)).toEqual(['11/04架空メタル商会¥122,766', '11/06架空メタル商会¥27,234']);
    fireEvent.click(within(within(drawer).getByTestId('ledger-pay-list')).getByRole('button', { name: 'もう一度で取消' }));
    await waitFor(() => expect(api.voidPayment).toHaveBeenCalledWith(9));
    await waitFor(() => expect(api.receivables).toHaveBeenCalledWith([1, 2]));
    expect(toast.success).toHaveBeenCalledWith('2 組の入金を取り消しました。通帳どおり入れ直してください', expect.anything());
  });

  it('㉗ この表に無い組にも充てた入金は、見えない分の額も並べ、1 組しか見えなくても「2 組」と数える（線主 11-11）', async () => {
    api.voidPayment.mockResolvedValue({ data: { paymentId: 9, slipIds: [1, 99] } });
    const pay = { paymentId: 9, paymentDate: '2026-11-08', method: 'BANK_TRANSFER', allocated: 122766, amount: 150000, operatorName: null, notes: null };
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv({ paid: 122766, status: 'settled', payments: [pay] }) })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    fireEvent.click(within(within(drawer).getByTestId('ledger-pay-list')).getByRole('button', { name: '取り消す' }));
    expect(within(drawer).getByTestId('ledger-void-spread').textContent).toContain('ほか（この表に無い組） ¥27,234');
    fireEvent.click(within(within(drawer).getByTestId('ledger-pay-list')).getByRole('button', { name: 'もう一度で取消' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('2 組の入金を取り消しました。通帳どおり入れ直してください', expect.anything()));
  });

  it('㊷ 浮き層の上に別の窓（条件の窓）が重なっている間の Esc は、その窓だけ閉じる。「もう一度で取消」の待ちは解かない（A #1547）', async () => {
    const pay = { paymentId: 9, paymentDate: '2026-11-08', method: 'BANK_TRANSFER', allocated: 122766, amount: 150000, operatorName: null, notes: null };
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv({ paid: 122766, status: 'settled', payments: [pay] }) })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    fireEvent.click(within(within(drawer).getByTestId('ledger-pay-list')).getByRole('button', { name: '取り消す' }));
    expect(within(drawer).getByTestId('ledger-void-spread')).toBeTruthy();
    // 待ちの上に条件の窓を重ねる（jsdom の click は blur を起こさないので、待ちは残ったまま重なる）
    fireEvent.click(within(within(drawer).getByTestId('ledger-pay-section')).getByRole('button', { name: '変更' }));
    const dialog = await screen.findByRole('dialog', { name: '架空メタル商会 の締め・支払日' });
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: '架空メタル商会 の締め・支払日' })).toBeNull());
    expect(dialog.isConnected).toBe(false);
    expect(within(drawer).getByTestId('ledger-void-spread')).toBeTruthy();
    expect(within(within(drawer).getByTestId('ledger-pay-list')).getByRole('button', { name: 'もう一度で取消' })).toBeTruthy();
    expect(screen.getByTestId('sales-ledger-drawer')).toBeTruthy();
    // 次の Esc で待ちだけ解け、その次で抽屉が閉じる
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(within(drawer).queryByTestId('ledger-void-spread')).toBeNull());
    expect(screen.getByTestId('sales-ledger-drawer')).toBeTruthy();
    expect(api.voidPayment).not.toHaveBeenCalled();
  });

  it('㊸ 取り消す前の浮き層: 表に無い組と、どこにも充てていない分は別の行（未充当が 0 なら行を出さない・線主 11-11 (b)）', async () => {
    // 入金 150,000 = この組 100,000 ＋ 表に無い組 30,000 ＋ どこにも充てていない 20,000
    const pay = { paymentId: 9, paymentDate: '2026-11-08', method: 'BANK_TRANSFER', allocated: 100000, amount: 150000, unapplied: 20000, operatorName: null, notes: null };
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv({ paid: 100000, status: 'partial_paid', payments: [pay] }) })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    fireEvent.click(within(within(drawer).getByTestId('ledger-pay-list')).getByRole('button', { name: '取り消す' }));
    const spread = within(drawer).getByTestId('ledger-void-spread');
    expect(spread.textContent).toContain('次の 2 組から外れます');
    expect(within(spread).getByTestId('ledger-void-unseen').textContent).toBe('ほか（この表に無い組） ¥30,000');
    expect(within(spread).getByTestId('ledger-void-unapplied').textContent).toBe('未充当（充て先のない分） ¥20,000');
  });

  it('㊹ 仮の期日: 条件が未設定で翌月末のままなら、日付の横に「仮」・期日超過は「仮の期日を過ぎています」・条件の一文も仮と言う。約束した日は従来どおり（席は同じ）', async () => {
    const unset = { ledgerStart: '2026-11-01', buyers: [{ customerId: 7, closingDay: null, paymentDay: null }] };
    mount([slip({ transactionDate: '2026-11-02T10:00:00', checkedAt: '2026-11-03T09:00:00', receivable: recv({ dueDate: '2026-11-03', dueBasis: 'NEXT_MONTH_END' }) })], [], unset);
    const drawer = await openDrawer('2026-11-02 架空メタル商会 を開く');
    const tag = within(drawer).getByTestId('ledger-due-provisional');
    expect(tag.textContent).toBe('仮');
    expect(tag.className).not.toContain('invisible');
    expect(tag.className).toContain('w-6');
    expect(within(drawer).getByTestId('ledger-due-overdue').textContent).toBe('仮の期日を過ぎています');
    expect(within(drawer).getByTestId('ledger-due-overdue').className).toContain('h-4');
    expect(within(drawer).getByTestId('ledger-pay-terms').textContent).toBe('締め・支払日 未設定（翌月末を仮の期日にしています）');
    const pill = document.querySelector<HTMLElement>('[data-ledger-row] [data-testid="sales-ledger-pill"]');
    expect([pill?.dataset.kind, pill?.textContent, pill?.title]).toEqual(['overdue', '仮の期日超過', '仮の期日を過ぎています']);
    expect(pill?.className).toContain('w-[6.5rem]');
    cleanup();

    // 買主の条件から引いた期日: 札は席だけ（見えない）・一言は従来の字
    mount([slip({ transactionDate: '2026-11-02T10:00:00', checkedAt: '2026-11-03T09:00:00', receivable: recv({ dueDate: '2026-11-03', dueBasis: 'TERMS' }) })], [], START);
    const firm = await openDrawer('2026-11-02 架空メタル商会 を開く');
    const seat = within(firm).getByTestId('ledger-due-provisional');
    expect(seat.className).toContain('invisible');
    expect(seat.className).toContain('w-6');
    expect(seat.getAttribute('aria-hidden')).toBe('true');
    expect(within(firm).getByTestId('ledger-due-overdue').textContent).toBe('（期日超過）');
    const firmPill = document.querySelector<HTMLElement>('[data-ledger-row] [data-testid="sales-ledger-pill"]');
    expect([firmPill?.textContent, firmPill?.dataset.provisional]).toEqual(['期日超過', undefined]);
  });

  it('㊺ 買主カード: 条件が未設定なら、置いている仮の期日を一文で言う（伝票日＋30 日の枝はそう言う）', async () => {
    const unset = { ledgerStart: '2026-11-01', buyers: [{ customerId: 7, closingDay: null, paymentDay: null }] };
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv({ dueBasis: 'PLUS_30' }) })], [], unset);
    await screen.findByTestId('sales-inspection-sheet');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    expect((await screen.findByTestId('ledger-buyer-terms')).textContent).toBe('締め・支払日 未設定（伝票日＋30 日を仮の期日にしています）');
    expect(screen.getByTestId('ledger-buyer-overdue').className).toContain('invisible');
    cleanup();

    // 仮の期日を過ぎた買主: 札は同じ幅のまま「仮の期日超過」
    mount([slip({ transactionDate: '2026-11-02T10:00:00', checkedAt: '2026-11-03T09:00:00', receivable: recv({ dueDate: '2026-11-03', dueBasis: 'NEXT_MONTH_END' }) })], [], unset);
    await screen.findByTestId('sales-inspection-sheet');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    const late = await screen.findByTestId('ledger-buyer-overdue');
    expect([late.textContent, late.title]).toEqual(['仮の期日超過', '仮の期日を過ぎています']);
    expect(late.className).toContain('w-[5.5rem]');
    expect(late.className).not.toContain('invisible');
  });

  it('㊺b 払い終えた組: 条件が未設定でも、条件の一文は「未設定」だけ（仮の期日の半句を出さない）。残っている組は従来どおり仮と言う（線主 11-12）', async () => {
    const unset = { ledgerStart: '2026-11-01', buyers: [{ customerId: 7, closingDay: null, paymentDay: null }] };
    const paidPay = { paymentId: 9, paymentDate: '2026-11-08', method: 'BANK_TRANSFER', allocated: 122766, amount: 122766, unapplied: 0, operatorName: null, notes: null };
    const paid = () => slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv({ paid: 122766, status: 'settled', dueBasis: 'NEXT_MONTH_END', payments: [paidPay] }) });
    mount([paid()], [], unset);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    const terms = within(drawer).getByTestId('ledger-pay-terms');
    expect(terms.textContent).toBe('締め・支払日 未設定');
    expect(terms.textContent).not.toContain('仮');
    // 「仮」の札は席だけ（111・見えない）
    expect(within(drawer).getByTestId('ledger-due-provisional').className).toContain('invisible');
    cleanup();

    // 買主カードも、全部払い終えていれば「未設定」だけ
    mount([paid()], [], unset);
    await screen.findByTestId('sales-inspection-sheet');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    expect((await screen.findByTestId('ledger-buyer-terms')).textContent).toBe('締め・支払日 未設定');
    cleanup();

    // 同じ買主に残っている組が在れば、その組の仮の期日で言う（払い終えた組は数えない）
    mount([paid(), slip({ slipId: 2, slipNo: 2, transactionDate: '2026-11-06T10:00:00', checkedAt: '2026-11-07T09:00:00', receivable: recv({ shipmentId: 502, dueBasis: 'PLUS_30' }) })], [], unset);
    await screen.findByTestId('sales-inspection-sheet');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    expect((await screen.findByTestId('ledger-buyer-terms')).textContent).toBe('締め・支払日 未設定（伝票日＋30 日を仮の期日にしています）');
  });

  it('㊺c 記録なし（旧い組・入金の記録なし）は仮の期日を言わない: 抽屉は「未設定」だけ・入金予定日「—」・札は席だけ。払い終えた＋記録なしだけの買主も「未設定」だけ。売掛金なしの組が 1 つでも在れば従来どおり仮と言う（裁定 263 の適用・線主 11-12）', async () => {
    const unset = { ledgerStart: '2026-11-01', buyers: [{ customerId: 7, closingDay: null, paymentDay: null }] };
    const paidPay = { paymentId: 9, paymentDate: '2026-11-08', method: 'BANK_TRANSFER', allocated: 122766, amount: 122766, unapplied: 0, operatorName: null, notes: null };
    const paid = () => slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv({ paid: 122766, status: 'settled', dueBasis: 'NEXT_MONTH_END', payments: [paidPay] }) });
    // 起点（11-01）より前・確定済・1 円も入っていない＝記録なし。売掛金は系統の仮の期日（翌月末）を持っている
    const noRecord = () => slip({ slipId: 3, slipNo: 3, transactionDate: '2026-10-14T10:00:00', checkedAt: '2026-10-15T09:00:00', receivable: recv({ shipmentId: 503, dueDate: '2026-11-30', dueBasis: 'NEXT_MONTH_END' }) });
    mount([noRecord()], [], unset);
    const drawer = await openDrawer('2026-10-14 架空メタル商会 を開く');
    const terms = within(drawer).getByTestId('ledger-pay-terms');
    expect(terms.textContent).toBe('締め・支払日 未設定');
    expect(within(drawer).getByTestId('ledger-pay-due').textContent?.startsWith('—')).toBe(true);
    expect(within(drawer).getByTestId('ledger-due-provisional').className).toContain('invisible');
    cleanup();

    // 払い終えた組＋記録なしの組だけの買主 → 「未設定」だけ（卡上の未入金 ¥0 と食い違わない）
    mount([paid(), noRecord()], [], unset);
    await screen.findByTestId('sales-inspection-sheet');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    expect((await screen.findByTestId('ledger-buyer-terms')).textContent).toBe('締め・支払日 未設定');
    cleanup();

    // 売掛金がまだ無い組（none）が 1 つでも在れば、これから立つ分の既定で仮と言う（従来どおり）
    mount([paid(), noRecord(), slip({ slipId: 4, slipNo: 4, transactionDate: '2026-11-06T10:00:00', checkedAt: '2026-11-07T09:00:00', receivable: null })], [], unset);
    await screen.findByTestId('sales-inspection-sheet');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    expect((await screen.findByTestId('ledger-buyer-terms')).textContent).toBe('締め・支払日 未設定（翌月末を仮の期日にしています）');
  });

  it('㉙ 取り消す前の浮き層が出ている間の Esc は浮き層だけ閉じ、抽屉は残す。2 回目の Esc で抽屉が閉じる（線主 11-11 実画面）', async () => {
    const pay = { paymentId: 9, paymentDate: '2026-11-08', method: 'BANK_TRANSFER', allocated: 122766, amount: 150000, operatorName: null, notes: null };
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv({ paid: 122766, status: 'settled', payments: [pay] }) })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    fireEvent.click(within(within(drawer).getByTestId('ledger-pay-list')).getByRole('button', { name: '取り消す' }));
    expect(within(drawer).getByTestId('ledger-void-spread')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(within(drawer).queryByTestId('ledger-void-spread')).toBeNull());
    expect(screen.getByTestId('sales-ledger-drawer')).toBeTruthy();
    expect(within(within(drawer).getByTestId('ledger-pay-list')).getByRole('button', { name: '取り消す' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('sales-ledger-drawer')).toBeNull());
    expect(api.voidPayment).not.toHaveBeenCalled();
  });

  it('㉚ 買主カードから入金した後、残を読み直し終わるまでその買主の「入金を記録」は押せず、読めなければ「残を読み直す」で読み直せる（Codex P2・古い残で 2 本目を立てない）', async () => {
    api.recordPayment.mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    let failRead: (e: unknown) => void = () => {};
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })], [], START);
    await screen.findByTestId('sales-ledger-list');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    const record = () => screen.getByTestId('ledger-buyer-record') as HTMLButtonElement;
    expect(record().disabled).toBe(false);
    fireEvent.click(record());
    api.receivables.mockImplementationOnce(() => new Promise((_, rej) => { failRead = rej; }));
    fireEvent.click(await screen.findByTestId('ledger-buyer-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(record().textContent).toBe('残を読み直し中…'));
    expect(record().disabled).toBe(true);
    fireEvent.click(record());
    expect(screen.queryByTestId('ledger-buyer-pay-submit')).toBeNull();
    await act(async () => { failRead(new Error('net')); });
    await waitFor(() => expect(record().textContent).toBe('残を読み直す'));
    expect(record().disabled).toBe(false);
    fireEvent.click(record());
    expect(screen.queryByTestId('ledger-buyer-pay-submit')).toBeNull();
    await waitFor(() => expect(record().textContent).toBe('入金を記録'));
    expect(api.receivables).toHaveBeenCalledTimes(2);
    expect(api.recordPayment).toHaveBeenCalledTimes(1);
  });

  it('㉛ 買主カードの入金を送っている間に対話框を閉じても、返るまでその買主の「入金を記録」は塞いだまま。送れなければ元に戻る（Codex P1）', async () => {
    let settle: { ok: (v: unknown) => void; ng: (e: unknown) => void } = { ok: () => {}, ng: () => {} };
    api.recordPayment.mockImplementation(() => new Promise((ok, ng) => { settle = { ok, ng }; }));
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })], [], START);
    await screen.findByTestId('sales-ledger-list');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    const record = () => screen.getByTestId('ledger-buyer-record') as HTMLButtonElement;
    const sendOnce = async () => {
      fireEvent.click(record());
      fireEvent.click(await screen.findByTestId('ledger-buyer-pay-submit'));
      await waitFor(() => expect(api.recordPayment).toHaveBeenCalled());
      fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
      await waitFor(() => expect(screen.queryByTestId('ledger-buyer-pay-submit')).toBeNull());
    };
    // 1) 送れなかった: 返るまで塞ぎ、返ったら元の「入金を記録」
    await sendOnce();
    expect(record().disabled).toBe(true);
    fireEvent.click(record());
    expect(screen.queryByTestId('ledger-buyer-pay-submit')).toBeNull();
    await act(async () => { settle.ng({ response: { status: 500, data: { message: 'down' } } }); });
    await waitFor(() => expect(record().textContent).toBe('入金を記録'));
    expect(record().disabled).toBe(false);
    expect(api.recordPayment).toHaveBeenCalledTimes(1);
    // 2) 送れた: 閉じた後に返っても、残を読み直してから戻る
    await sendOnce();
    expect(record().disabled).toBe(true);
    await act(async () => { settle.ok({ data: { paymentId: 9, allocations: [] } }); });
    await waitFor(() => expect(api.receivables).toHaveBeenCalled());
    await waitFor(() => expect(record().textContent).toBe('入金を記録'));
    expect(api.recordPayment).toHaveBeenCalledTimes(2);
  });

  it('㉘ この組だけの入金の取消は並べる窓を出さず、いつもの一言。保存待ちの明細があっても「額を確かめて」で止めず保存してから取り消す（A 11-11）', async () => {
    api.voidPayment.mockResolvedValue({ data: { paymentId: 9, slipIds: [1] } });
    api.correct.mockResolvedValue({ data: { id: 1, version: 4, totalAmount: 122766, taxAmount: 0, items: [item({ unitPrice: 51.5 })] } });
    const pay = { paymentId: 9, paymentDate: '2026-11-08', method: 'BANK_TRANSFER', allocated: 1000, amount: 1000, operatorName: null, notes: null };
    mount([slip({ receivable: recv({ paid: 1000, payments: [pay] }) })], [], START); // 10/14 の旧・未照合: 直せて、入金も付く
    const drawer = await openDrawer();
    type(within(drawer.querySelector<HTMLElement>('[data-slip-row="1"]') as HTMLElement).getByLabelText('単価'), '51.5');
    fireEvent.click(within(within(drawer).getByTestId('ledger-pay-list')).getByRole('button', { name: '取り消す' }));
    expect(within(drawer).queryByTestId('ledger-void-spread')).toBeNull();
    fireEvent.click(within(within(drawer).getByTestId('ledger-pay-list')).getByRole('button', { name: 'もう一度で取消' }));
    await waitFor(() => expect(api.voidPayment).toHaveBeenCalledWith(9));
    expect(api.correct).toHaveBeenCalled();
    expect(toast).not.toHaveBeenCalledWith(expect.stringContaining('残を読み直しました'), expect.anything());
    expect(toast.success).toHaveBeenCalledWith('入金を取り消しました', expect.anything());
  });

  it('㉔ 送る伝票の保存が衝突（409）したままなら入金を送らず、まだ保存できていないと言う（A 11-11）', async () => {
    api.correct.mockRejectedValue({ response: { status: 409, data: { message: '版数が違います' } } });
    mount([slip({ receivable: recv() })], [], START); // 10/14 の旧・未照合: 直せて、入金も付けられる
    const drawer = await openDrawer();
    type(within(drawer.querySelector<HTMLElement>('[data-slip-row="1"]') as HTMLElement).getByLabelText('単価'), '51.5');
    await waitFor(() => expect(api.correct).toHaveBeenCalled(), { timeout: 2000 });
    await waitFor(() => expect(within(drawer).getByRole('button', { name: '読み込み直す' })).toBeTruthy());
    fireEvent.click(within(drawer).getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('まだ保存できていない明細'), expect.anything()));
    expect(api.recordPayment).not.toHaveBeenCalled();
  });

  it('㉕ 押した時に送る伝票の保存が残っていれば（在途中にまた打った分まで）出し切り、残を取り直して止める。もう一度押すと新しい残で送る（Codex P2）', async () => {
    let first: (v: unknown) => void = () => {};
    api.correct
      .mockImplementationOnce(() => new Promise(r => { first = r; }))
      .mockResolvedValue({ data: { id: 1, version: 5, totalAmount: 130000, taxAmount: 0, items: [item({ unitPrice: 52 })] } });
    api.recordPayment.mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    mount([slip({ receivable: recv() })], [], START);
    const drawer = await openDrawer();
    const price = () => within(drawer.querySelector<HTMLElement>('[data-slip-row="1"]') as HTMLElement).getByLabelText('単価');
    type(price(), '51.5');
    await waitFor(() => expect(api.correct).toHaveBeenCalledTimes(1), { timeout: 2000 });
    type(price(), '52'); // 1 本目が在途の間に打つ → 返った後に「もう一度」
    api.receivables.mockResolvedValue({ data: { receivables: { '1': recv({ total: 130000 }) }, locks: { '1': null }, buyers: START.buyers } });
    fireEvent.click(within(drawer).getByTestId('ledger-pay-submit'));
    await new Promise(r => setTimeout(r, 20));
    expect(api.recordPayment).not.toHaveBeenCalled();
    first({ data: { id: 1, version: 4, totalAmount: 1, taxAmount: 0, items: [item({ unitPrice: 51.5 })] } });
    await waitFor(() => expect(toast).toHaveBeenCalledWith(expect.stringContaining('残を読み直しました'), expect.anything()));
    expect(api.correct).toHaveBeenCalledTimes(2);
    expect(api.correct.mock.calls[1][1]).toMatchObject({ version: 4 });
    expect(api.recordPayment).not.toHaveBeenCalled();
    await waitFor(() => expect((within(drawer).getByTestId('ledger-pay-amount') as HTMLInputElement).value).toBe('130000'));
    fireEvent.click(within(drawer).getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledWith(expect.objectContaining({ slipIds: [1], amount: 130000 })));
  });

  it('㉖ 入金の後に残の取り直しが失敗しても、送った額は空にして同じ額の 2 本目を押せないようにする（Codex P1）', async () => {
    api.recordPayment.mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    api.receivables.mockRejectedValue(new Error('network'));
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv({ total: 100000 }) })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    fireEvent.change(within(drawer).getByTestId('ledger-pay-amount'), { target: { value: '20000' } });
    keepRestUnpaid(drawer);
    fireEvent.click(within(drawer).getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(api.receivables).toHaveBeenCalled());
    // 読み直せなければ、釦は「残を読み直す」に変わり、押しても入金は送らず残を読み直すだけ（#1548 の後・買主カードと同じ錠）
    await waitFor(() => expect(within(drawer).getByTestId('ledger-pay-submit').textContent).toBe('残を読み直す'));
    expect((within(drawer).getByTestId('ledger-pay-amount') as HTMLInputElement).value).toBe('');
    const reads = api.receivables.mock.calls.length;
    within(drawer).getByTestId('ledger-pay-submit').click();
    await waitFor(() => expect(api.receivables.mock.calls.length).toBe(reads + 1));
    expect(api.recordPayment).toHaveBeenCalledTimes(1);
  });

  it('㉜ 抽屉で入金を送っている間に抽屉を閉じて開き直しても、買主カードへ移っても、返るまで 2 本目は送れない（Codex P1・入口は全部同じ錠）', async () => {
    let settle: (v: unknown) => void = () => {};
    api.recordPayment.mockImplementation(() => new Promise(ok => { settle = ok; }));
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv({ total: 100000 }) })], [], START);
    let drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    fireEvent.change(within(drawer).getByTestId('ledger-pay-amount'), { target: { value: '10000' } });
    keepRestUnpaid(drawer);
    fireEvent.click(within(drawer).getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(1));
    fireEvent.click(within(drawer).getAllByRole('button').find(b => b.getAttribute('aria-label')?.includes('Esc')) as HTMLElement);
    await waitFor(() => expect(screen.queryByTestId('sales-ledger-drawer')).toBeNull());
    drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    const submit = within(drawer).getByTestId('ledger-pay-submit') as HTMLButtonElement;
    expect(submit.textContent).toBe('残を読み直し中…');
    expect(submit.disabled).toBe(true);
    submit.click();
    fireEvent.click(within(drawer).getAllByRole('button').find(b => b.getAttribute('aria-label')?.includes('Esc')) as HTMLElement);
    await waitFor(() => expect(screen.queryByTestId('sales-ledger-drawer')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    const card = screen.getByTestId('ledger-buyer-record') as HTMLButtonElement;
    expect(card.disabled).toBe(true);
    fireEvent.click(card);
    expect(screen.queryByTestId('ledger-buyer-pay-submit')).toBeNull();
    expect(api.recordPayment).toHaveBeenCalledTimes(1);
    await act(async () => { settle({ data: { paymentId: 9, allocations: [] } }); });
    await waitFor(() => expect((screen.getByTestId('ledger-buyer-record') as HTMLButtonElement).textContent).toBe('入金を記録'));
  });

  it('㉞ 入金を送っている間は、快捷键の「入金を記録」でも同じ買主の入金窓を開かない（Codex P1 #1549・入口は全部同じ錠）', async () => {
    prefs.get.mockResolvedValue({ version: 1, bindings: { recordPayment: 'F8' } });
    let settle: (v: unknown) => void = () => {};
    api.recordPayment.mockImplementation(() => new Promise(ok => { settle = ok; }));
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv({ total: 100000 }) })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    await new Promise(r => setTimeout(r, 0)); // 録ったキーを読み終える
    fireEvent.change(within(drawer).getByTestId('ledger-pay-amount'), { target: { value: '10000' } });
    keepRestUnpaid(drawer);
    fireEvent.click(within(drawer).getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(1));
    fireEvent.click(within(drawer).getAllByRole('button').find(b => b.getAttribute('aria-label')?.includes('Esc')) as HTMLElement);
    await waitFor(() => expect(screen.queryByTestId('sales-ledger-drawer')).toBeNull());
    fireEvent.keyDown(window, { key: 'F8' });
    await new Promise(r => setTimeout(r, 0));
    expect(screen.queryByTestId('ledger-buyer-pay-submit')).toBeNull();
    expect(api.recordPayment).toHaveBeenCalledTimes(1);
    await act(async () => { settle({ data: { paymentId: 9, allocations: [] } }); });
    await waitFor(() => expect(api.receivables).toHaveBeenCalled());
    fireEvent.keyDown(window, { key: 'F8' });
    await waitFor(() => expect(screen.getByTestId('ledger-buyer-pay-submit')).toBeTruthy());
  });

  // 裁定 261③: 少なく入った時は「振込手数料として締める」「残りは未収で残す」の 2 釦で人が選ぶ（既定なし・勝手に締めない）
  it('56 抽屉で少なく入れると、一言の席が 2 釦になり、どちらも押すまで送れない・手数料を選ぶと差額を fee で送る・打ち直したら選び直し', async () => {
    api.recordPayment.mockResolvedValue({ data: { paymentId: 9, allocations: [], fee: 2766 } });
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    const submit = () => within(drawer).getByTestId('ledger-pay-submit') as HTMLButtonElement;
    expect(within(drawer).queryByTestId('ledger-pay-short')).toBeNull();
    fireEvent.change(within(drawer).getByTestId('ledger-pay-amount'), { target: { value: '120,000' } });
    const group = within(drawer).getByTestId('ledger-pay-short');
    // 席: 釦の行の中で一言（h-5）と差し替え・高さは h-8（行の高さを決める入金の釦 min-h-touch より低い＝下を動かさない・111）
    expect(group.className).toContain('h-8');
    expect(group.parentElement).toBe(submit().parentElement);
    expect(group.getAttribute('aria-label')).toBe('¥2,766 少なく入りました。手数料で締めるか、未収で残すかを選んでください');
    const fee = within(drawer).getByTestId('ledger-pay-short-fee');
    const keep = within(drawer).getByTestId('ledger-pay-short-keep');
    expect(fee.textContent).toBe('手数料 ¥2,766 で締める');
    expect(keep.textContent).toBe('¥2,766 は未収で残す');
    expect([fee.getAttribute('aria-pressed'), keep.getAttribute('aria-pressed')]).toEqual(['false', 'false']);
    expect(submit().disabled).toBe(true);
    fireEvent.click(submit());
    expect(api.recordPayment).not.toHaveBeenCalled();
    fireEvent.click(fee);
    expect(fee.getAttribute('aria-pressed')).toBe('true');
    expect(submit().disabled).toBe(false);
    // 額を打ち直して差額が変われば、選んだのはもう効かない
    fireEvent.change(within(drawer).getByTestId('ledger-pay-amount'), { target: { value: '121,000' } });
    expect(within(drawer).getByTestId('ledger-pay-short-fee').getAttribute('aria-pressed')).toBe('false');
    expect(submit().disabled).toBe(true);
    fireEvent.change(within(drawer).getByTestId('ledger-pay-amount'), { target: { value: '120000' } });
    fireEvent.click(within(drawer).getByTestId('ledger-pay-short-fee'));
    fireEvent.click(submit());
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledWith(expect.objectContaining({ slipIds: [1], amount: 120000, fee: 2766 })));
  });

  it('60 釦の外から submit を呼んでも（将来の Enter 送信など）、少なく入って扱いを選んでいなければ送らない（最後の守り・A #1619 F8）', async () => {
    api.recordPayment.mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    fireEvent.change(within(drawer).getByTestId('ledger-pay-amount'), { target: { value: '120,000' } });
    const btn = within(drawer).getByTestId('ledger-pay-submit') as HTMLButtonElement;
    expect(btn.disabled).toBe(true);
    // disabled の釦は click を通さないので、React が持つ onClick を直に呼ぶ（釦の外から submit が呼ばれた形）
    const propsKey = Object.keys(btn).find(k => k.startsWith('__reactProps'));
    expect(propsKey, 'React の props が読めない（母数）').toBeTruthy();
    const onClick = (btn as unknown as Record<string, { onClick?: () => void }>)[propsKey!].onClick;
    expect(typeof onClick).toBe('function');
    await act(async () => { onClick!(); await Promise.resolve(); });
    expect(api.recordPayment).not.toHaveBeenCalled();
    // 陽性対照: 選べば同じ呼び方で送る（呼び方が空振りしていない）
    fireEvent.click(within(drawer).getByTestId('ledger-pay-short-keep'));
    const onClick2 = (within(drawer).getByTestId('ledger-pay-submit') as unknown as Record<string, { onClick?: () => void }>)[propsKey!].onClick;
    await act(async () => { onClick2!(); await Promise.resolve(); });
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(1));
    expect(api.recordPayment.mock.calls[0][0]).not.toHaveProperty('fee');
  });

  it('57 ちょうど・多い・未入力では 2 釦を出さない／「未収で残す」は fee を送らない（今までの一部入金）', async () => {
    api.recordPayment.mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    const amount = within(drawer).getByTestId('ledger-pay-amount');
    expect((amount as HTMLInputElement).value).toBe('122766');
    expect(within(drawer).queryByTestId('ledger-pay-short')).toBeNull();
    fireEvent.change(amount, { target: { value: '130000' } });
    expect(within(drawer).queryByTestId('ledger-pay-short')).toBeNull();
    expect(within(within(drawer).getByTestId('ledger-pay-section')).getByRole('status').textContent).toContain('¥122,766');
    fireEvent.change(amount, { target: { value: '' } });
    expect(within(drawer).queryByTestId('ledger-pay-short')).toBeNull();
    fireEvent.change(amount, { target: { value: '100000' } });
    fireEvent.click(within(drawer).getByTestId('ledger-pay-short-keep'));
    fireEvent.click(within(drawer).getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(1));
    expect(api.recordPayment.mock.calls[0][0]).not.toHaveProperty('fee');
  });

  it('58 買主の窓: 1 組なら手数料も選べる・2 組を選んでいる間は「手数料で締めるのは 1 組ずつ」で押せず「未収で残す」だけ（一括で消し込まない）', async () => {
    api.recordPayment.mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    mount([
      slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() }),
      slip({ slipId: 2, slipNo: 91202, transactionDate: '2026-11-06T10:00:00', checkedAt: '2026-11-07T09:00:00', receivable: recv({ shipmentId: 502, total: 50000 }) }),
    ], [], START);
    await screen.findByTestId('sales-ledger-list');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    fireEvent.click(screen.getByTestId('ledger-buyer-record'));
    const submit = await screen.findByTestId('ledger-buyer-pay-submit') as HTMLButtonElement;
    const rowsBox = screen.getByTestId('ledger-buyer-rows');
    const boxes = within(rowsBox).getAllByRole('checkbox') as HTMLInputElement[];
    // 2 組を選んで少なく入れる
    for (const b of boxes) if (!b.checked) fireEvent.click(b);
    fireEvent.change(screen.getByTestId('ledger-buyer-pay-amount'), { target: { value: '170000' } });
    const status = screen.getByTestId('ledger-buyer-pay-status');
    expect(status.className).toContain('h-8');
    // 押せない釦を置かず、同じ席で「なぜ・どうすれば」を言う（線主 11-13・111）
    expect(within(status).queryByTestId('ledger-buyer-pay-short-fee')).toBeNull();
    const why = within(status).getByTestId('ledger-buyer-pay-short-fee-why');
    expect(why.textContent).toBe('複数の組にまたがる入金は、組ごとに入金を分けて記録すると手数料で締められます');
    expect(why.getAttribute('title')).toBe(why.textContent);
    expect(why.className).toContain('line-clamp-2');
    expect(submit.disabled).toBe(true);
    fireEvent.click(within(status).getByTestId('ledger-buyer-pay-short-keep'));
    expect(submit.disabled).toBe(false);
    // 1 組だけにすると手数料も選べる
    fireEvent.click(boxes[1]);
    fireEvent.change(screen.getByTestId('ledger-buyer-pay-amount'), { target: { value: '120000' } });
    const fee1 = within(screen.getByTestId('ledger-buyer-pay-status')).getByTestId('ledger-buyer-pay-short-fee') as HTMLButtonElement;
    expect(fee1.disabled).toBe(false);
    expect(fee1.textContent).toBe('手数料 ¥2,766 で締める');
    fireEvent.click(fee1);
    fireEvent.click(submit);
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledWith(expect.objectContaining({ slipIds: [1], amount: 120000, fee: 2766 })));
  });

  it('59 録った快捷键で「手数料で締める／未収で残す」を選べる（既定キーなし・234）・入金の行に「＋手数料」を出す', async () => {
    prefs.get.mockResolvedValue({ version: 1, bindings: { shortFee: 'F9', shortKeep: 'F10' } });
    const p = { paymentId: 5, paymentDate: '2026-11-08', method: 'BANK_TRANSFER', amount: 60000, operatorName: '架空', notes: '振込手数料 ¥1,320' };
    mount([
      slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() }),
      slip({ slipId: 2, slipNo: 91202, transactionDate: '2026-11-03T10:00:00', checkedAt: '2026-11-04T09:00:00', receivable: recv({ shipmentId: 502, total: 61320, paid: 61320, status: 'paid', payments: [{ ...p, allocated: 60000, fee: 1320 }] }) }),
    ], [], START);
    const done = await openDrawer('2026-11-03 架空メタル商会 を開く');
    expect(within(within(done).getByTestId('ledger-pay-list')).getByText(/＋手数料 ¥1,320/)).toBeTruthy();
    fireEvent.click(within(done).getAllByRole('button').find(b => b.getAttribute('aria-label')?.includes('Esc')) as HTMLElement);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    await new Promise(r => setTimeout(r, 0)); // 録ったキーを読み終える
    fireEvent.keyDown(window, { key: 'F9' });
    expect(within(drawer).queryByTestId('ledger-pay-short')).toBeNull();
    fireEvent.change(within(drawer).getByTestId('ledger-pay-amount'), { target: { value: '120000' } });
    fireEvent.keyDown(window, { key: 'F9' });
    expect(within(drawer).getByTestId('ledger-pay-short-fee').getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(window, { key: 'F10' });
    expect(within(drawer).getByTestId('ledger-pay-short-keep').getAttribute('aria-pressed')).toBe('true');
    expect(within(drawer).getByTestId('ledger-pay-short-fee').getAttribute('aria-pressed')).toBe('false');
  });

  it('㉟ 入金が立ったか分からない失敗（返事なし）の後は、錠を掛けたまま後端に確かめてから外し、次の入金は新しい鍵で送る（Codex P1 #1550・#1552）', async () => {
    api.recordPayment.mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    let settled: (v: unknown) => void = () => {};
    api.settlePaymentRequest.mockImplementationOnce(() => new Promise(ok => { settled = ok; }));
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })], [], START);
    await screen.findByTestId('sales-ledger-list');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    const record = () => screen.getByTestId('ledger-buyer-record') as HTMLButtonElement;
    fireEvent.click(record());
    fireEvent.click(await screen.findByTestId('ledger-buyer-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(1));
    const first = api.recordPayment.mock.calls[0][0].requestKey;
    await waitFor(() => expect(api.settlePaymentRequest).toHaveBeenCalledWith(first));
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    expect(record().disabled).toBe(true);
    const reads = api.receivables.mock.calls.length;
    await act(async () => { settled({ data: { recorded: true, paymentId: 7 } }); });
    await waitFor(() => expect(record().disabled).toBe(false));
    expect(api.receivables.mock.calls.length).toBeGreaterThan(reads);
    expect(toast.success).toHaveBeenCalledWith('返事の届かなかった入金は記録されていました（残を読み直します）', { id: 'ledger-pay' });
    fireEvent.click(record());
    fireEvent.click(await screen.findByTestId('ledger-buyer-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(2));
    expect(api.recordPayment.mock.calls[1][0].requestKey).not.toBe(first);
  });

  it('㊵ 確かめて立っていたと分かったら、開いたままの入金窓を閉じる（打った額で押し直して 2 本目を立てない）。立っていなければ窓と額は残す（Codex P1 #1554）', async () => {
    api.recordPayment.mockRejectedValue(new Error('timeout'));
    api.settlePaymentRequest.mockResolvedValueOnce({ data: { recorded: true, paymentId: 7 } }).mockResolvedValueOnce({ data: { recorded: false } });
    const { onChanged } = mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })], [], START);
    await screen.findByTestId('sales-ledger-list');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    const record = () => screen.getByTestId('ledger-buyer-record') as HTMLButtonElement;
    fireEvent.click(record());
    fireEvent.click(await screen.findByTestId('ledger-buyer-pay-submit'));
    await waitFor(() => expect(screen.queryByTestId('ledger-buyer-pay-submit')).toBeNull());
    expect(onChanged).toHaveBeenCalled();
    await waitFor(() => expect(record().disabled).toBe(false));
    fireEvent.click(record());
    fireEvent.click(await screen.findByTestId('ledger-buyer-pay-submit'));
    await waitFor(() => expect(api.settlePaymentRequest).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(record().dataset.sync).toBeUndefined());
    expect(screen.getByTestId('ledger-buyer-pay-submit')).toBeTruthy();
  });

  it('㊶ 抽屉から送って返事が無く、確かめて立っていたら、入金欄は新しい残で作り直され、打った額は残らない（Codex P1 #1554）', async () => {
    api.recordPayment.mockRejectedValueOnce(new Error('timeout'));
    api.settlePaymentRequest.mockResolvedValueOnce({ data: { recorded: true, paymentId: 7 } });
    api.receivables.mockResolvedValue({ data: { receivables: { '1': recv({ paid: 1000, status: 'partial_paid' }) }, locks: { '1': 'RECEIVED' }, buyers: START.buyers } });
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    fireEvent.change(within(drawer).getByTestId('ledger-pay-amount'), { target: { value: '1,000' } });
    keepRestUnpaid(drawer);
    fireEvent.click(within(drawer).getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(api.settlePaymentRequest).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(within(drawer).getByTestId('ledger-pay-section').textContent).toContain('¥121,766'));
    expect((within(drawer).getByTestId('ledger-pay-amount') as HTMLInputElement).value).not.toBe('1,000');
    expect(api.recordPayment).toHaveBeenCalledTimes(1);
  });

  it('㊴ 確かめる口が落ちたら鍵も錠も残し（読み直すの札）、押すと同じ鍵で確かめ直す', async () => {
    api.recordPayment.mockRejectedValueOnce(Object.assign(new Error('502'), { response: { status: 502 } }));
    api.settlePaymentRequest.mockRejectedValueOnce(new Error('offline'));
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })], [], START);
    await screen.findByTestId('sales-ledger-list');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    const record = () => screen.getByTestId('ledger-buyer-record') as HTMLButtonElement;
    fireEvent.click(record());
    fireEvent.click(await screen.findByTestId('ledger-buyer-pay-submit'));
    await waitFor(() => expect(api.settlePaymentRequest).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: 'やめる' }));
    await waitFor(() => expect(record().dataset.sync).toBe('stale'));
    const first = api.recordPayment.mock.calls[0][0].requestKey;
    fireEvent.click(record());
    await waitFor(() => expect(api.settlePaymentRequest).toHaveBeenCalledTimes(2));
    expect(api.settlePaymentRequest.mock.calls[1][0]).toBe(first);
    await waitFor(() => expect(record().dataset.sync).toBeUndefined());
  });

  it('㊳ 確かめていない鍵は表が建て直されても（月替え・作廃）残り、載せ直した表がその買主を塞いで確かめる（Codex P1 #1551・#1552）', async () => {
    api.recordPayment.mockRejectedValueOnce(new Error('timeout')).mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    api.settlePaymentRequest.mockRejectedValueOnce(new Error('offline'));
    const rows = [slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })];
    mount(rows, [], START);
    await screen.findByTestId('sales-ledger-list');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    fireEvent.click(screen.getByTestId('ledger-buyer-record'));
    fireEvent.click(await screen.findByTestId('ledger-buyer-pay-submit'));
    await waitFor(() => expect(api.settlePaymentRequest).toHaveBeenCalledTimes(1));
    const first = api.recordPayment.mock.calls[0][0].requestKey;
    cleanup();
    mount(rows, [], START);
    await screen.findByTestId('sales-ledger-list');
    await waitFor(() => expect(api.settlePaymentRequest).toHaveBeenCalledTimes(2));
    expect(api.settlePaymentRequest.mock.calls[1][0]).toBe(first);
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    await waitFor(() => expect((screen.getByTestId('ledger-buyer-record') as HTMLButtonElement).dataset.sync).toBeUndefined());
    fireEvent.click(screen.getByTestId('ledger-buyer-record'));
    fireEvent.click(await screen.findByTestId('ledger-buyer-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(2));
    expect(api.recordPayment.mock.calls[1][0].requestKey).not.toBe(first);
  });

  it('㊱ 後端が断った（4xx）後の入金は新しい請求の鍵で送る', async () => {
    api.recordPayment.mockRejectedValueOnce({ response: { status: 400, data: { message: '入金日に先の日付は入れられません' } } })
      .mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    api.receivables.mockResolvedValue({ data: { receivables: { '1': recv() }, locks: {}, buyers: START.buyers } });
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    fireEvent.change(within(drawer).getByTestId('ledger-pay-amount'), { target: { value: '1,000' } });
    keepRestUnpaid(drawer);
    fireEvent.click(within(drawer).getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((screen.getByTestId('ledger-pay-submit') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.change(screen.getByTestId('ledger-pay-amount'), { target: { value: '1,000' } });
    keepRestUnpaid(document.body);
    fireEvent.click(screen.getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(2));
    expect(api.recordPayment.mock.calls[1][0].requestKey).not.toBe(api.recordPayment.mock.calls[0][0].requestKey);
  });

  it('㊲ 買主の伝票が 500 枚を超えても、入金の後の残は 500 枚ずつ分けて読み直し、錠は外れる（Codex P2 #1550）', async () => {
    const many = Array.from({ length: 501 }, (_, i) => slip({ slipId: i + 1, slipNo: 92000 + i, transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00',
      receivable: recv({ shipmentId: 1000 + i, total: 1000 }) }));
    api.recordPayment.mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    api.receivables.mockImplementation((ids: number[]) => Promise.resolve({ data: {
      receivables: Object.fromEntries(ids.map(id => [String(id), recv({ shipmentId: 1000 + id, total: 1000 })])), locks: {}, buyers: START.buyers } }));
    mount(many, [], START);
    await screen.findByTestId('sales-ledger-list');
    fireEvent.click(screen.getByRole('button', { name: '買主ごと' }));
    fireEvent.click(screen.getByTestId('ledger-buyer-record'));
    fireEvent.click(await screen.findByTestId('ledger-buyer-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((screen.getByTestId('ledger-buyer-record') as HTMLButtonElement).textContent).toBe('入金を記録'));
    expect(api.receivables.mock.calls.map(c => (c[0] as number[]).length)).toEqual([500, 1]);
  });

  it('⑲ 残を超える額は送らず、理由を同じ席に出す', async () => {
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    fireEvent.change(within(drawer).getByTestId('ledger-pay-amount'), { target: { value: '200000' } });
    keepRestUnpaid(drawer);
    expect((within(drawer).getByTestId('ledger-pay-submit') as HTMLButtonElement).disabled).toBe(true);
    expect(within(drawer).getByText('残 ¥122,766 を超えています')).toBeTruthy();
  });
  it('㉝ 通信が切れたら、押し直す前にその鍵が立ったかを確かめ、押し直しは新しい鍵（同じ額でも取り違えない・Codex P1 #1552）・通ったら次も別の鍵', async () => {
    api.recordPayment.mockRejectedValueOnce(new Error('network')).mockResolvedValue({ data: { paymentId: 9, allocations: [] } });
    api.receivables.mockResolvedValue({ data: { receivables: { '1': recv({ paid: 1000, status: 'partial_paid' }) }, locks: { '1': 'RECEIVED' }, buyers: START.buyers } });
    mount([slip({ transactionDate: '2026-11-04T10:00:00', checkedAt: '2026-11-05T09:00:00', receivable: recv() })], [], START);
    const drawer = await openDrawer('2026-11-04 架空メタル商会 を開く');
    fireEvent.change(within(drawer).getByTestId('ledger-pay-amount'), { target: { value: '1,000' } });
    keepRestUnpaid(drawer);
    fireEvent.click(within(drawer).getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(1));
    await waitFor(() => expect((within(drawer).getByTestId('ledger-pay-submit') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(within(drawer).getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(2));
    const k1 = api.recordPayment.mock.calls[0][0].requestKey as string;
    const k2 = api.recordPayment.mock.calls[1][0].requestKey as string;
    expect(k1).toMatch(/^[A-Za-z0-9_-]{8,64}$/);
    expect(api.settlePaymentRequest).toHaveBeenCalledWith(k1);
    expect(api.settlePaymentRequest.mock.invocationCallOrder[0]).toBeLessThan(api.recordPayment.mock.invocationCallOrder[1]);
    expect(k2).not.toBe(k1);
    await waitFor(() => expect(within(drawer).getByTestId('ledger-pay-section').textContent).toContain('¥121,766'));
    fireEvent.change(within(drawer).getByTestId('ledger-pay-amount'), { target: { value: '500' } });
    keepRestUnpaid(drawer);
    fireEvent.click(within(drawer).getByTestId('ledger-pay-submit'));
    await waitFor(() => expect(api.recordPayment).toHaveBeenCalledTimes(3));
    expect(api.recordPayment.mock.calls[2][0].requestKey).not.toBe(k2);
  });

  it('⑮ 抽屉の下に「この仕切の経緯」を畳まずに出す: 直した所を 1 か所ずつ文で・入金は日付で（第 3 便 C+E）', async () => {
    api.history.mockResolvedValue({ data: { events: [
      { kind: 'audit', at: '2026-10-14T10:00:00', action: 'CREATE', slipId: 1, slipNo: 91201, by: '架空受付' },
      { kind: 'correct', at: '2026-10-15T16:05:00', slipId: 1, slipNo: 91201, by: '架空担当', saves: 4, known: true,
        changes: [{ kind: 'price', name: '架空新断', from: 50.5, to: 51.5 }] },
    ] } });
    mount([slip()]);
    await screen.findByTestId('sales-inspection-sheet');
    const drawer = await openDrawer();
    const box = await within(drawer).findByTestId('ledger-history');
    expect(within(box).getByRole('heading', { name: 'この仕切の経緯' })).toBeTruthy();
    expect(await within(box).findByText('No.91201 を仕切書に合わせて直した')).toBeTruthy();
    expect(within(box).getByText('架空新断 の単価 50.5 → 51.5 円')).toBeTruthy();
    expect(within(box).getByText('10/15 16:05')).toBeTruthy();
    expect(api.history).toHaveBeenCalledWith([1]);
  });

  it('⑯ 経緯を読めなければ「記録が無い」と言わず、読めなかったと言って読み直せる', async () => {
    api.history.mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce({ data: { events: [{ kind: 'audit', at: '2026-10-14T10:00:00', action: 'CREATE', slipId: 1, slipNo: 91201 }] } });
    mount([slip()]);
    await screen.findByTestId('sales-inspection-sheet');
    const drawer = await openDrawer();
    const box = await within(drawer).findByTestId('ledger-history');
    const retry = await within(box).findByRole('button', { name: 'もう一度読む' });
    expect(within(box).getByRole('alert').textContent).toMatch(/読め/);
    expect(within(box).queryByText('まだ記録がありません')).toBeNull();
    fireEvent.click(retry);
    await waitFor(() => expect(api.history).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(within(box).queryByRole('alert')).toBeNull());
    expect(within(box).queryByText('まだ記録がありません')).toBeNull();
  });

  // ── 第 3 便 D: 仕切書の原本 ──
  const mark = (name: string) => {
    const row = Array.from(screen.getByTestId('sales-ledger-list').querySelectorAll<HTMLElement>('[data-ledger-row]')).find(r => r.textContent?.includes(name));
    if (!row) throw new Error(`row not found: ${name}`);
    return within(row).getByTestId('sales-ledger-original-mark').getAttribute('data-originals');
  };
  const three = () => [
    slip(), slip({ slipId: 2, slipNo: 91202 }),
    slip({ slipId: 3, slipNo: 91203, customerId: 8, customerName: '架空鋼材', transactionDate: '2026-10-15T09:00:00', checkedAt: '2026-10-15T12:00:00' }),
    slip({ slipId: 4, slipNo: 91204, customerId: 9, customerName: '架空スチール', transactionDate: '2026-10-16T09:00:00', checkedAt: '2026-10-16T12:00:00' }),
  ];

  it('㊷ 一覧の札の隣に原本の印（在る／無い）。「原本なしの確定」は確定したのに 0 枚の仕切だけ数え、仕切待ちは数えない', async () => {
    mount(three(), [], { originalLinks: [{ originalId: 50, slipId: 3 }] });
    await screen.findByTestId('sales-ledger-list');
    expect(mark('架空メタル商会')).toBe('0');
    expect(mark('架空鋼材')).toBe('1');
    expect(mark('架空スチール')).toBe('0');
    const filter = screen.getByTestId('sales-ledger-filter-noOriginal');
    expect(filter.textContent).toBe('原本なしの確定1');
    fireEvent.click(filter);
    const rows = screen.getByTestId('sales-ledger-list').querySelectorAll('[data-ledger-row]');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('架空スチール');
  });

  it('㊷b 結びが届かない（旧い後端）間は「原本なし」と言わない: 印は席だけ・絞りの数は「—」', async () => {
    mount(three());
    await screen.findByTestId('sales-ledger-list');
    expect(mark('架空鋼材')).toBe('unknown');
    expect(mark('架空スチール')).toBe('unknown');
    expect(screen.getByTestId('sales-ledger-filter-noOriginal').textContent).toBe('原本なしの確定—');
  });

  it('㊸ 抽屉のいちばん上に原本の欄。その仕切の伝票を全部渡して読み、取り込むと一覧の印が変わり、経緯を読み直す', async () => {
    prep.prepareOriginal.mockImplementation(async (f: File) => ({ ok: true, upload: { fileName: f.name, mime: 'image/jpeg', base64: 'AQID' } }));
    api.addOriginal.mockResolvedValue({ data: { id: 60 } });
    mount(three(), [], { originalLinks: [] });
    await screen.findByTestId('sales-ledger-list');
    const drawer = await openDrawer();
    const box = await within(drawer).findByTestId('ledger-originals');
    expect(api.originals).toHaveBeenCalledWith([1, 2]);
    // 抽屉の中で原本の欄は ① 当社の計量 より前
    const firstStep = drawer.querySelector('[data-slip-row]') as HTMLElement;
    expect(box.compareDocumentPosition(firstStep) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await within(box).findByText(/まだ原本がありません/);
    expect(mark('架空メタル商会')).toBe('0');
    await waitFor(() => expect(api.history).toHaveBeenCalledTimes(1));
    api.originals.mockResolvedValue({ data: {
      originals: [{ id: 60, fileName: '架空A.jpg', mime: 'image/jpeg', byteSize: 3, sha256: 'a'.repeat(64), createdAt: '2026-11-12T09:05:00' }],
      links: [{ originalId: 60, slipId: 1 }, { originalId: 60, slipId: 2 }],
    } });
    fireEvent.change(within(box).getByTestId('ledger-originals-input'), { target: { files: [new File([new Uint8Array([1, 2, 3])], '架空A.jpg', { type: 'image/jpeg' })] } });
    await waitFor(() => expect(api.addOriginal).toHaveBeenCalledWith({ slipIds: [1, 2], file: { fileName: '架空A.jpg', mime: 'image/jpeg', base64: 'AQID' } }));
    // 1 枚が 2 台に結ばれていても印は 1 枚。ほかの仕切の印は変わらない
    await waitFor(() => expect(mark('架空メタル商会')).toBe('1'));
    expect(mark('架空鋼材')).toBe('0');
    // 経緯は少し待ってから読み直す（自動保存と同じ間合い）
    await waitFor(() => expect(api.history).toHaveBeenCalledTimes(2), { timeout: 3000 });
  });

  it('㊹ 録った快捷键で、開いている仕切の原本を追加・1 枚目を開く。原本の窓が出ている間の Esc は窓だけ閉じ、抽屉は残す', async () => {
    prefs.get.mockResolvedValue({ version: 1, bindings: { addOriginal: 'F9', openOriginal: 'F10' } });
    api.originals.mockResolvedValue({ data: {
      originals: [{ id: 60, fileName: '架空A.jpg', mime: 'image/jpeg', byteSize: 3, sha256: 'a'.repeat(64), createdAt: '2026-11-12T09:05:00' }],
      links: [{ originalId: 60, slipId: 1 }],
    } });
    api.originalContent.mockResolvedValue({ data: new Blob([new Uint8Array([1])]) });
    URL.createObjectURL = vi.fn(() => 'blob:fake');
    URL.revokeObjectURL = vi.fn();
    mount([slip()], [], { originalLinks: [{ originalId: 60, slipId: 1 }] });
    await screen.findByTestId('sales-ledger-list');
    await new Promise(r => setTimeout(r, 0)); // 録ったキーを読み終える
    // 抽屉が閉じている間は何も起きない（落ちない）
    fireEvent.keyDown(window, { key: 'F10' });
    expect(screen.queryByTestId('ledger-original-viewer')).toBeNull();
    const drawer = await openDrawer();
    await within(drawer).findByTestId('ledger-original-tile');
    const click = vi.spyOn(within(drawer).getByTestId('ledger-originals-input') as HTMLInputElement, 'click');
    fireEvent.keyDown(window, { key: 'F9' });
    expect(click).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(window, { key: 'F10' });
    await screen.findByTestId('ledger-original-viewer');
    expect(api.originalContent).toHaveBeenCalledWith(60);
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('ledger-original-viewer')).toBeNull());
    expect(screen.getByTestId('sales-ledger-drawer')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('sales-ledger-drawer')).toBeNull());
  });

  // ── 第 3 便 A: 売上明細書 ──
  const paper = () => ({ data: new Blob([new Uint8Array([37, 80, 68, 70])]), headers: { 'x-pdf-snapshot-version': '1' } });

  it('㊺ 抽屉の頭の「売上明細書」は確定前でも確定後でも同じ席に在る。押すと窓が開き、その仕切の伝票を渡して版を読むだけ（紙は作らない）。Esc は窓だけ閉じる', async () => {
    mount(three());
    await screen.findByTestId('sales-ledger-list');
    // 仕切待ち（未確定）の仕切
    const drawer = await openDrawer();
    const button = within(drawer).getByTestId('sales-ledger-document-open');
    expect(button.textContent).toBe('売上明細書');
    fireEvent.click(button);
    await screen.findByTestId('ledger-document-dialog');
    expect(api.documents).toHaveBeenCalledWith([1, 2]);
    expect(screen.getByRole('dialog', { name: '売上明細書　2026-10-14　架空メタル商会' })).toBeTruthy();
    expect(api.printDocument).not.toHaveBeenCalled();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('ledger-document-dialog')).toBeNull());
    expect(screen.getByTestId('sales-ledger-drawer')).toBeTruthy();
    // 確定した仕切でも同じ釦
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('sales-ledger-drawer')).toBeNull());
    const done = await openDrawer('2026-10-15 架空鋼材 を開く');
    expect(within(done).getByTestId('sales-ledger-document-open').textContent).toBe('売上明細書');
  });

  it('㊻ 打ちかけの単価が在るまま作ると、先に保存してから作る（紙は DB の数字で作るので、画面と違う数字の紙にしない）', async () => {
    api.correct.mockResolvedValue({ data: { id: 1, version: 4, totalAmount: 125197, taxAmount: 11382, items: [item({ unitPrice: 51.5, amount: 113815 })] } });
    api.printDocument.mockResolvedValue(paper());
    URL.createObjectURL = vi.fn(() => 'blob:fake');
    URL.revokeObjectURL = vi.fn();
    mount([slip()]);
    const row = await firstRow();
    type(within(row).getByLabelText('単価'), '51.5');
    expect(api.correct).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('sales-ledger-document-open'));
    fireEvent.click(await screen.findByTestId('ledger-document-make-BUYER'));
    await screen.findByTestId('ledger-document-pdf');
    expect(api.correct).toHaveBeenCalledTimes(1);
    expect(api.printDocument).toHaveBeenCalledWith({ slipIds: [1], audience: 'BUYER' });
    expect(api.correct.mock.invocationCallOrder[0]).toBeLessThan(api.printDocument.mock.invocationCallOrder[0]);
    // 作った後、経緯を読み直す（「第 1 版を出力」が載る）
    await waitFor(() => expect(api.history.mock.calls.length).toBeGreaterThanOrEqual(2), { timeout: 3000 });
  });

  it('㊻b 明細の保存が衝突（409）したままなら作らず、保存できていないと言う', async () => {
    api.correct.mockRejectedValue({ isAxiosError: true, response: { status: 409, data: { message: '他の人が先に直しました' } } });
    mount([slip()]);
    const row = await firstRow();
    type(within(row).getByLabelText('単価'), '51.5');
    fireEvent.click(screen.getByTestId('sales-ledger-document-open'));
    fireEvent.click(await screen.findByTestId('ledger-document-make-BUYER'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('作りませんでした'), expect.objectContaining({ id: 'ledger-doc' })));
    expect(api.printDocument).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ledger-document-pdf')).toBeNull();
  });

  it('㊼ 録った快捷键で開いている仕切の明細書の窓を開く（抽屉が閉じている間は何もしない）。別の仕切へ移ったら窓は閉じる', async () => {
    prefs.get.mockResolvedValue({ version: 1, bindings: { statementDocument: 'F9', nextOpen: 'F10' } });
    mount([slip(), slip({ slipId: 5, slipNo: 91205, customerId: 8, customerName: '架空鋼材', transactionDate: '2026-10-15T09:00:00' })]);
    await screen.findByTestId('sales-ledger-list');
    await new Promise(r => setTimeout(r, 0)); // 録ったキーを読み終える
    fireEvent.keyDown(window, { key: 'F9' });
    expect(screen.queryByTestId('ledger-document-dialog')).toBeNull();
    await openDrawer();
    fireEvent.keyDown(window, { key: 'F9' });
    await screen.findByTestId('ledger-document-dialog');
    expect(api.documents).toHaveBeenLastCalledWith([1]);
    fireEvent.keyDown(window, { key: 'F10' });
    await waitFor(() => expect(screen.queryByTestId('ledger-document-dialog')).toBeNull());
    expect(screen.getByTestId('sales-ledger-drawer').textContent).toContain('架空鋼材');
  });

  // ===== 第 3 便 B: 税理士資料を作ってある月の仕切（裁定 261） =====
  const TAX = { taxReports: { '2026-10': { yearMonth: '2026-10', version: 2, generatedAt: '2026-11-11T09:05:00.123' } } };
  const quiet = { acked: false, touched: false };

  it('㊽ 税理士資料を作っていない月の仕切には帯が無く、いつもどおり直せる', async () => {
    mount([slip()]);
    const row = await firstRow();
    expect(screen.queryByTestId('sales-ledger-tax-notice')).toBeNull();
    expect((within(row).getByLabelText('単価') as HTMLInputElement).readOnly).toBe(false);
  });

  it('㊾ 作ってある月の仕切は、開いた時から帯で 1 度聞く（月・作った日・版）。押すまでは明細と作廃が読むだけ、押すと同じ席で文が替わって直せる・押した事実を残して経緯を読み直す', async () => {
    mount([slip({ taxNotice: quiet })], [], TAX);
    const row = await firstRow();
    const bar = screen.getByTestId('sales-ledger-tax-notice');
    expect(bar.dataset.notice).toBe('ask');
    expect(bar.textContent).toContain('10 月分は税理士資料を作成済みです（11/11 第 2 版）');
    const table = row.closest('table') as HTMLElement;
    expect((within(row).getByLabelText('単価') as HTMLInputElement).readOnly).toBe(true);
    expect(within(table).getByText('＋品名').className).toContain('invisible');
    // 税区分は読むだけの字。席の幅は、押した後の釦と同じ（真のブラウザで単価の欄が 6px 動いたのを直した・111）
    const modeSeat = within(row).getByText('税抜');
    expect(modeSeat.tagName).toBe('SPAN');
    expect(modeSeat.className).toContain('w-[2.4rem]');
    const voidLink = screen.getByRole('button', { name: 'この伝票を作廃' }) as HTMLButtonElement;
    expect(voidLink.disabled).toBe(true);
    expect(voidLink.title).toContain('分かった、直す');
    await waitFor(() => expect(api.history).toHaveBeenCalledTimes(1));

    fireEvent.click(within(bar).getByRole('button', { name: '分かった、直す' }));
    expect(api.taxAck).toHaveBeenCalledWith([1]);
    // 帯は消えない（同じ席・同じ高さ）。釦は席だけ残る
    const after = screen.getByTestId('sales-ledger-tax-notice');
    expect(after.dataset.notice).toBe('known');
    expect(after.className).toContain('h-14');
    expect(after.textContent).toContain('税理士資料（11/11 第 2 版）を作成済みの月の仕切です');
    expect(screen.getByTestId('sales-ledger-tax-ack').className).toContain('invisible');
    expect((within(row).getByLabelText('単価') as HTMLInputElement).readOnly).toBe(false);
    expect(within(table).getByText('＋品名').className).not.toContain('invisible');
    expect((screen.getByRole('button', { name: 'この伝票を作廃' }) as HTMLButtonElement).disabled).toBe(false);
    const modeButton = within(row).getByRole('button', { name: '税抜' });
    expect(modeButton.className).toContain('w-[2.4rem]');
    expect(modeButton.className).not.toMatch(/\bpx-1\b/);
    // 経緯は少し待ってから読み直す（HISTORY_REFRESH_MS）
    await waitFor(() => expect(api.history).toHaveBeenCalledTimes(2), { timeout: 3000 });
    expect(toast.error).not.toHaveBeenCalled();
  });

  it('㊿ 押した事実を記録できなくても直せる（止めない）。記録できなかったことは言う', async () => {
    api.taxAck.mockRejectedValue(new Error('network'));
    mount([slip({ taxNotice: quiet })], [], TAX);
    const row = await firstRow();
    fireEvent.click(screen.getByTestId('sales-ledger-tax-ack'));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('確認したことを記録できませんでした。このまま直せます', expect.anything()));
    expect(screen.getByTestId('sales-ledger-tax-notice').dataset.notice).toBe('known');
    expect((within(row).getByLabelText('単価') as HTMLInputElement).readOnly).toBe(false);
  });

  it('51 聞く前でも、仕切書の合計を打って確定するのは止めない（確定は売上記録の中身を変えない）', async () => {
    mount([slip({ taxNotice: quiet })], [], TAX);
    await firstRow();
    const input = screen.getByLabelText('2026-10-14 架空メタル商会 の仕切書の合計') as HTMLInputElement;
    expect(input.readOnly).toBe(false);
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '122766' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    await waitFor(() => expect(api.check).toHaveBeenCalledWith([{ slipId: 1, version: 3 }]));
    expect(api.taxAck).not.toHaveBeenCalled();
  });

  it('52 聞く前は「売上に入れる」も押せず（釦も快捷键も）、理由を言う。押した後は入れられる', async () => {
    prefs.get.mockResolvedValue({ version: 1, bindings: { confirmSale: 'F9', addLine: 'F10' } });
    slips.confirmSaleRecord.mockResolvedValue({ data: { status: 'CREATED', version: 4 } });
    mount([slip({ inSales: false, taxNotice: quiet })], [], TAX);
    const row = await firstRow();
    await new Promise(r => setTimeout(r, 0)); // 録ったキーを読み終える
    const post = screen.getByRole('button', { name: '売上に入れる' }) as HTMLButtonElement;
    expect(post.disabled).toBe(true);
    expect(post.title).toContain('分かった、直す');
    fireEvent.focus(within(row).getByLabelText('単価'));
    fireEvent.keyDown(window, { key: 'F9' });
    fireEvent.keyDown(window, { key: 'F10' });
    expect(slips.confirmSaleRecord).not.toHaveBeenCalled();
    expect(toast).toHaveBeenCalledWith('税理士資料を作成済みの月です。上の「分かった、直す」を押すと直せます', expect.anything());
    expect((row.closest('table') as HTMLElement).querySelectorAll('tbody tr')).toHaveLength(2); // 帯＋元の 1 行のまま

    fireEvent.click(screen.getByTestId('sales-ledger-tax-ack'));
    fireEvent.click(screen.getByRole('button', { name: '売上に入れる' }));
    await waitFor(() => expect(slips.confirmSaleRecord).toHaveBeenCalledWith(1));
  });

  it('53 もう押してある・もう直してある仕切は聞き直さない（事実だけ同じ席に置く）', async () => {
    mount([slip({ taxNotice: { acked: false, touched: true } })], [], TAX);
    const row = await firstRow();
    expect(screen.getByTestId('sales-ledger-tax-notice').dataset.notice).toBe('known');
    expect((within(row).getByLabelText('単価') as HTMLInputElement).readOnly).toBe(false);
    expect(api.taxAck).not.toHaveBeenCalled();
  });

  it('54 同じ仕切でも、資料を作った後の日時の伝票（印なし）は止めない。押した事実は印のある伝票だけへ残す', async () => {
    mount([slip({ taxNotice: quiet }), slip({ slipId: 2, slipNo: 91202, version: 5, plateNo: '5678' })], [], TAX);
    await firstRow();
    const second = document.querySelector<HTMLElement>('[data-slip-row="2"]') as HTMLElement;
    expect((within(second).getByLabelText('単価') as HTMLInputElement).readOnly).toBe(false);
    fireEvent.click(screen.getByTestId('sales-ledger-tax-ack'));
    expect(api.taxAck).toHaveBeenCalledWith([1]);
  });

  it('55 録った快捷键でも「分かった、直す」を押せる（開いている仕切がまだ聞いていない時だけ・2 回目は何も送らない）', async () => {
    prefs.get.mockResolvedValue({ version: 1, bindings: { taxAck: 'F9' } });
    mount([slip({ taxNotice: quiet })], [], TAX);
    await screen.findByTestId('sales-ledger-list');
    await new Promise(r => setTimeout(r, 0)); // 録ったキーを読み終える
    fireEvent.keyDown(window, { key: 'F9' });
    expect(api.taxAck).not.toHaveBeenCalled();
    const row = await firstRow();
    fireEvent.keyDown(window, { key: 'F9' });
    expect(api.taxAck).toHaveBeenCalledTimes(1);
    expect((within(row).getByLabelText('単価') as HTMLInputElement).readOnly).toBe(false);
    fireEvent.keyDown(window, { key: 'F9' });
    expect(api.taxAck).toHaveBeenCalledTimes(1);
  });
});
