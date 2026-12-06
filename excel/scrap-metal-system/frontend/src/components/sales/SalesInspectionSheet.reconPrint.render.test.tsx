// @vitest-environment jsdom
//
// 売鉄記録 第 4 便④: 「照合リストを印刷」。守るのは:
// ① 押したら刷る前に入金待ちの伝票の残を読み直し、読み直した数を紙に載せる（画面に出ていた古い残ではない）
// ② 読み直せなければ刷らずに言う・釦は戻る
// ③ 入金待ちが無ければ釦は灰色（刷らない）
// ④ 押した時点の買主の絞りで刷る（読み直しの間に絞りを外しても、読み直していない買主を載せない・Codex P2 #1791）
// ⑤ 操作員が録った快捷键でも同じく刷る（既定の鍵は無い・裁定 234）
// ⑥ 読み直している間は釦を押せない（字だけ差し替え・幅は不変＝111）
// 名前・車番は全部架空。
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InspectionItem, InspectionSlip } from '../../api/salesRecords';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';

const api = vi.hoisted(() => ({ sheet: vi.fn(), correct: vi.fn(), check: vi.fn(), uncheck: vi.fn(), putStatement: vi.fn(), recordPayment: vi.fn(), putTerms: vi.fn(), buyerTerms: vi.fn(), receivables: vi.fn(), voidPayment: vi.fn(), settlePaymentRequest: vi.fn(), history: vi.fn(), originals: vi.fn() }));
const products = vi.hoisted(() => ({ getAll: vi.fn() }));
vi.mock('../../api/salesRecords', () => ({ salesInspectionApi: api }));
vi.mock('../../api/slips', () => ({ slipApi: { confirmSaleRecord: vi.fn(), auditLogs: vi.fn() } }));
vi.mock('../../api/products', () => ({ productApi: products }));
const prefs = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../../api/uiPrefs', () => ({ uiPrefsApi: { get: (k: string) => prefs.get(k), put: vi.fn(() => Promise.resolve()) } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), info: vi.fn() }) }));
const printer = vi.hoisted(() => ({ print: vi.fn() }));
vi.mock('../../utils/saleLedgerReconPrint', async (orig) => ({ ...(await orig<typeof import('../../utils/saleLedgerReconPrint')>()), printReconHtml: printer.print }));
import { toast } from 'sonner';
import SalesInspectionSheet, { resetProductsCacheForTest } from './SalesInspectionSheet';

const item = (o: Partial<InspectionItem> = {}): InspectionItem => ({
  id: 1, lineNo: 1, productId: 10, productName: '架空新断', grossWeight: 5210, emptyWeight: 2980, dustRate: 0,
  dustDeduction: 0, weightDeduction: 20, netWeight: 2210, unitPrice: 50.5, priceTaxMode: 'EXCL', amount: 111605,
  unit: 'kg', splitOfLineNo: null, ...o,
});
const recv = { shipmentId: 501, shipmentNo: 'SH-1', total: 122766, paid: 0, dueDate: null, status: 'awaiting_payment', invoiced: false, payments: [] };
const START = { ledgerStart: '2026-11-01', buyers: [] };
const slips = (): InspectionSlip[] => [{
  slipId: 1, slipNo: 91201, transactionDate: '2026-11-04T10:00:00', customerId: 7, customerName: '架空メタル商会',
  plateNo: '1234', status: 'PRINTED', version: 3, taxRate: 10, taxAmount: 11161, totalAmount: 122766, inSales: true,
  legacy: false, lock: null, checkedAt: '2026-11-05T09:00:00', checkedBy: '架空担当', baselineJson: null, items: [item()], receivable: recv,
} as InspectionSlip];
const buyerRow = { customerId: 7, customerName: '架空メタル商会', closingDay: null, paymentDay: null, salesPartner: true, lastSaleDate: '2026-11-04', saleSlips: 1, redrawCount: 1, redrawTotal: 122766 };

beforeEach(() => {
  vi.resetAllMocks();
  sessionStorage.clear();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorName: '架空担当' });
  api.sheet.mockResolvedValue({ data: { slips: slips(), statements: [], ...START } });
  api.receivables.mockResolvedValue({ data: { receivables: { '1': recv }, locks: {}, buyers: [] } });
  api.settlePaymentRequest.mockResolvedValue({ data: { recorded: false } });
  api.history.mockResolvedValue({ data: { events: [] } });
  api.originals.mockResolvedValue({ data: { originals: [], links: [] } });
  prefs.get.mockResolvedValue(null);
  api.buyerTerms.mockResolvedValue({ data: { buyers: [buyerRow] } });
  api.putTerms.mockResolvedValue({ data: { closingDay: 20, paymentDay: 10, redrawn: 1 } });
  resetProductsCacheForTest();
  products.getAll.mockResolvedValue({ data: [{ id: 10, name: '架空新断' }] });
});
afterEach(cleanup);

async function mount() {
  printer.print.mockResolvedValue(undefined);
  render(<SalesInspectionSheet period={{ year: 2026, month: 11 }} customerId={null} productName={null} onVoid={vi.fn()} onChanged={vi.fn()} />);
  await screen.findByTestId('sales-ledger-list');
  return screen.getByTestId('sales-ledger-recon-print') as HTMLButtonElement;
}

describe('売鉄記録 — 照合リストを印刷', () => {
  it('① 刷る前に残を読み直し、読み直した数で刷る', async () => {
    const btn = await mount();
    expect(btn.disabled).toBe(false);
    // 押す間に誰かが 22,766 だけ入金を記録していた
    api.receivables.mockResolvedValue({ data: { receivables: { '1': { ...recv, paid: 22766 } }, locks: {}, buyers: [{ customerId: 7, closingDay: 20, paymentDay: 10 }] } });
    const before = api.receivables.mock.calls.length;
    await act(async () => { fireEvent.click(btn); });
    await waitFor(() => expect(printer.print).toHaveBeenCalledTimes(1));
    expect(api.receivables.mock.calls.length).toBe(before + 1);
    expect(api.receivables.mock.calls.at(-1)?.[0]).toEqual([1]);
    const [html, title] = printer.print.mock.calls[0] as [string, string];
    expect(title).toMatch(/^売掛金照合リスト_\d{8}$/);
    expect(html).toContain('架空メタル商会 御中');
    expect(html).toContain('¥100,000');
    expect(html).toContain('締め日 20日 ／ 支払日 10日');
    expect(html).toContain('2026年11月の入金待ち');
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe('照合リストを印刷');
  });

  it('② 読み直せなければ刷らずに言い、釦は戻る', async () => {
    const btn = await mount();
    api.receivables.mockRejectedValue(new Error('down'));
    await act(async () => { fireEvent.click(btn); });
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(printer.print).not.toHaveBeenCalled();
    expect(btn.disabled).toBe(false);
  });

  it('③ 入金待ちが無ければ灰色', async () => {
    api.sheet.mockResolvedValue({ data: { slips: slips().map(s => ({ ...s, receivable: { ...recv, paid: recv.total } })), statements: [], ...START } });
    const btn = await mount();
    expect(btn.disabled).toBe(true);
    expect(btn.title).toBe('入金待ちがありません');
  });

  it('④ 読み直しの間に買主の絞りを外しても、押した時点の買主だけを刷る', async () => {
    const other = { ...recv, shipmentId: 502, shipmentNo: 'SH-2', total: 55000 };
    const two = (): InspectionSlip[] => [...slips(), { ...slips()[0], slipId: 2, slipNo: 91202, customerId: 8, customerName: '架空資源工業', receivable: other } as InspectionSlip];
    api.sheet.mockResolvedValue({ data: { slips: two(), statements: [], ...START } });
    api.receivables.mockResolvedValue({ data: { receivables: { '1': recv, '2': other }, locks: {}, buyers: [] } });
    const btn = await mount();
    // 買主の札から 架空メタル商会 だけに絞る
    fireEvent.click(screen.getByTestId('sales-ledger-view-buyers'));
    const card = (await screen.findAllByText('架空メタル商会')).map(n => n.closest('li,article,section,div[class*="rounded"]')).find(Boolean) as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: '仕切を見る' }));
    await screen.findByTestId('sales-ledger-only-buyer');
    let release!: () => void;
    api.receivables.mockImplementation(() => new Promise(res => { release = () => res({ data: { receivables: { '1': recv }, locks: {}, buyers: [] } }); }));
    act(() => { fireEvent.click(btn); });
    expect(api.receivables.mock.calls.at(-1)?.[0]).toEqual([1]);
    // 読み直している間に絞りを外す
    fireEvent.click(screen.getByTestId('sales-ledger-only-buyer'));
    await act(async () => { release(); });
    await waitFor(() => expect(printer.print).toHaveBeenCalledTimes(1));
    const [html] = printer.print.mock.calls[0] as [string, string];
    expect(html).toContain('架空メタル商会 御中');
    expect(html).not.toContain('架空資源工業');
    expect(html).toContain('（絞り込み中）');
  });
  it('⑤ 操作員が録った快捷键で刷る', async () => {
    prefs.get.mockResolvedValue({ version: 1, bindings: { reconPrint: 'F8' } });
    await mount();
    await waitFor(() => { fireEvent.keyDown(window, { key: 'F8' }); expect(api.receivables).toHaveBeenCalled(); });
    await waitFor(() => expect(printer.print).toHaveBeenCalledTimes(1));
    expect((printer.print.mock.calls[0] as [string, string])[0]).toContain('架空メタル商会 御中');
  });

  it('⑤ 鍵を録っていなければ、F8 を押しても刷らない', async () => {
    await mount();
    fireEvent.keyDown(window, { key: 'F8' });
    await new Promise(r => setTimeout(r, 50));
    expect(api.receivables).not.toHaveBeenCalled();
    expect(printer.print).not.toHaveBeenCalled();
  });

  it('⑥ 読み直している間は釦を押せず、字だけ差し替わる', async () => {
    const btn = await mount();
    const cls = btn.className;
    let release!: () => void;
    api.receivables.mockImplementation(() => new Promise(res => { release = () => res({ data: { receivables: { '1': recv }, locks: {}, buyers: [] } }); }));
    act(() => { fireEvent.click(btn); });
    expect(btn.disabled).toBe(true);
    expect(btn.textContent).toBe('読み直し中…');
    expect(btn.className).toBe(cls);
    await act(async () => { release(); });
    await waitFor(() => expect(printer.print).toHaveBeenCalledTimes(1));
    expect(btn.disabled).toBe(false);
    expect(btn.textContent).toBe('照合リストを印刷');
  });
});
