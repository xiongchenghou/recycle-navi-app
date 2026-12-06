// @vitest-environment jsdom
//
// 売鉄記録 第 3 便 A: 抽屉の「売上明細書」の窓。守るのは:
// ① 開いただけでは紙を作らないこと（覗いただけで版が付く・「出力」と記録されるのを防ぐ）
// ② 読めていない間・読めなかったときに「版は無い」「未確定」と言わないこと
// ③ 作る釦は、打ちかけの保存を待ってから 伝票の集まり＋宛先 を送り、版は後端の見出しから読むこと（未確定の紙に版を付けない）
// ④ 出した版は、その版の写しを取りに行くこと（いまの数字で作り直さない）
// ⑤ 席が動かないこと（111）: 見通しの箱・表示中の行・保存の釦・版の箱は、状態が変わっても在る
// 名前は全部架空。
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaleDocumentList, SaleDocumentMeta } from '../../api/salesRecords';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { isTopLayer } from '../../utils/layerStack';

const api = vi.hoisted(() => ({ documents: vi.fn(), printDocument: vi.fn(), documentPdf: vi.fn() }));
vi.mock('../../api/salesRecords', () => ({ salesInspectionApi: api }));
import { DOCUMENT_LAYER, LedgerDocumentDialog } from './SalesLedgerDocuments';

const meta = (o: Partial<SaleDocumentMeta> = {}): SaleDocumentMeta => ({
  id: 70, version: 1, date: '2026-11-11', customerName: '架空金属', totalAmount: 239_800, createdAt: '2026-11-11T09:30:00', createdBy: '架空担当', ...o,
});
const listOf = (o: Partial<SaleDocumentList> = {}): SaleDocumentList => ({ documents: [], confirmed: true, ...o });
const pdf = (version?: string, name = 'sale-statement-20261111-v1.pdf') => ({
  data: new Blob([new Uint8Array([37, 80, 68, 70])]),
  headers: { 'content-disposition': `inline; filename="${name}"`, ...(version ? { 'x-pdf-snapshot-version': version } : {}) },
});
const backendSays = (message: string) => Object.assign(new Error('409'), { isAxiosError: true, response: { status: 409, data: { message } } });

function mount(list: SaleDocumentList | Error = listOf(), props: Partial<Parameters<typeof LedgerDocumentDialog>[0]> = {}) {
  if (list instanceof Error) api.documents.mockRejectedValue(list);
  else api.documents.mockResolvedValue({ data: list });
  const beforePrint = vi.fn(async () => true); const onPrinted = vi.fn(); const onClose = vi.fn();
  const view = render(<LedgerDocumentDialog slipIds={[1, 2]} date="2026-11-11" buyerName="架空金属"
    beforePrint={beforePrint} onPrinted={onPrinted} onClose={onClose} {...props} />);
  return { beforePrint, onPrinted, onClose, ...view };
}
const outlook = () => screen.getByTestId('ledger-document-outlook');
const settled = (kind: string) => waitFor(() => expect(outlook().getAttribute('data-outlook')).toBe(kind));
const makeButton = (a: 'BUYER' | 'INTERNAL') => screen.getByTestId(`ledger-document-make-${a}`) as HTMLButtonElement;
const showing = () => screen.getByTestId('ledger-document-showing').textContent;

beforeEach(() => {
  vi.resetAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  api.printDocument.mockResolvedValue(pdf());
  api.documentPdf.mockResolvedValue(pdf());
  let n = 0;
  URL.createObjectURL = vi.fn(() => `blob:fake-${n += 1}`);
  URL.revokeObjectURL = vi.fn();
});
afterEach(() => { cleanup(); });

describe('売上明細書の窓', () => {
  it('① 開いただけでは一覧を読むだけで、紙は作らない。席（見通し・釦 2 つ・表示中・保存・版の箱）は読んでいる間から在る', async () => {
    let done: (v: unknown) => void = () => {};
    api.documents.mockReturnValue(new Promise(r => { done = r; }));
    mount();
    expect(screen.getByRole('dialog', { name: '売上明細書　2026-11-11　架空金属' })).toBeTruthy();
    expect(isTopLayer(DOCUMENT_LAYER)).toBe(true);
    expect(api.documents).toHaveBeenCalledWith([1, 2]);
    expect(outlook().getAttribute('data-outlook')).toBe('loading');
    expect(outlook().textContent).toBe('読んでいます…');
    // 読んでいる間に「まだ版はありません」「未確定」と言わない
    expect(screen.queryByText('まだ版はありません')).toBeNull();
    expect(outlook().textContent).not.toContain('確定');
    expect(makeButton('BUYER').textContent).toBe('買主用を作る');
    expect(makeButton('INTERNAL').textContent).toBe('社内用を作る');
    expect(showing()).toBe('');
    expect(screen.queryByTestId('ledger-document-save')).toBeNull();
    expect(screen.getByTestId('ledger-document-paper').textContent).toBe('右の釦で作ると、ここに紙が出ます');
    expect(screen.getByTestId('ledger-document-versions')).toBeTruthy();
    await act(async () => { done({ data: listOf() }); });
    await settled('next');
    expect(api.printDocument).not.toHaveBeenCalled();
    expect(api.documentPdf).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('② 見通し: 未確定／初めての版／いまの数字はもう出してある／数字が変わったので訂正の版 を言い分ける', async () => {
    const first = mount(listOf({ confirmed: false }));
    await settled('draft');
    expect(outlook().textContent).toContain('まだ確定していません');
    expect(outlook().textContent).toContain('「未確定」');
    first.unmount();

    const second = mount(listOf());
    await settled('next');
    expect(outlook().textContent).toBe('確定済みです。作ると 第 1 版 になり、経緯に残ります');
    expect(screen.getByText('まだ版はありません')).toBeTruthy();
    second.unmount();

    const third = mount(listOf({ documents: [meta()], currentId: 70 }));
    await settled('current');
    expect(outlook().textContent).toContain('第 1 版 として出してあります');
    third.unmount();

    mount(listOf({ documents: [meta()] }));
    await settled('next');
    expect(outlook().textContent).toContain('作ると 第 2 版（訂正）になり');
  });

  it('② 読めなかったら「版は無い」「未確定」と言わず、読めなかったと言って読み直せる（作る釦は生きたまま）', async () => {
    mount(new Error('down'));
    await settled('failed');
    const alert = within(outlook()).getByRole('alert');
    expect(alert.textContent).toContain('出した版を読めませんでした');
    expect(screen.queryByText('まだ版はありません')).toBeNull();
    expect(outlook().textContent).not.toContain('確定');
    expect(screen.getByTestId('ledger-document-versions').textContent).toBe('読めていません（上の「もう一度読む」）');
    expect(makeButton('BUYER').disabled).toBe(false);
    api.documents.mockResolvedValue({ data: listOf({ documents: [meta()], currentId: 70 }) });
    fireEvent.click(within(alert).getByRole('button', { name: 'もう一度読む' }));
    await settled('current');
    expect(api.documents).toHaveBeenCalledTimes(2);
    expect(screen.getAllByTestId('ledger-document-version')).toHaveLength(1);
  });

  it('③ 買主用を作る: 保存を待ってから 伝票の集まり＋BUYER を送り、紙を見せ、版を見出しから読み、経緯と一覧を読み直す', async () => {
    const { beforePrint, onPrinted } = mount(listOf());
    await settled('next');
    api.printDocument.mockResolvedValue(pdf('1'));
    api.documents.mockResolvedValue({ data: listOf({ documents: [meta()], currentId: 70 }) });
    fireEvent.click(makeButton('BUYER'));
    const frame = await screen.findByTestId('ledger-document-pdf');
    expect(beforePrint).toHaveBeenCalledTimes(1);
    expect(api.printDocument).toHaveBeenCalledWith({ slipIds: [1, 2], audience: 'BUYER' });
    expect(frame.getAttribute('src')).toBe('blob:fake-1');
    expect(showing()).toBe('表示中： 第 1 版（買主用）');
    const save = screen.getByTestId('ledger-document-save');
    expect(save.getAttribute('href')).toBe('blob:fake-1');
    expect(save.getAttribute('download')).toBe('sale-statement-20261111-v1.pdf');
    expect(onPrinted).toHaveBeenCalledTimes(1);
    await settled('current');
    expect(api.documents).toHaveBeenCalledTimes(2);
    const row = screen.getByTestId('ledger-document-version');
    expect(row.textContent).toContain('第 1 版');
    expect(row.textContent).toContain('¥239,800');
    expect(row.textContent).toContain('2026/11/11 09:30');
    expect(row.textContent).toContain('架空担当');
  });

  it('③ 社内用は INTERNAL で送る。未確定の紙（見出しに版が無い）には版を付けず「未確定」と言う。作り直すと前の紙を手放す', async () => {
    mount(listOf({ confirmed: false }));
    await settled('draft');
    api.printDocument.mockResolvedValue(pdf(undefined, 'sale-statement-20261111-draft.pdf'));
    fireEvent.click(makeButton('INTERNAL'));
    await screen.findByTestId('ledger-document-pdf');
    expect(api.printDocument).toHaveBeenCalledWith({ slipIds: [1, 2], audience: 'INTERNAL' });
    expect(showing()).toBe('表示中： 未確定（社内用）');
    expect(screen.getByTestId('ledger-document-save').getAttribute('download')).toBe('sale-statement-20261111-draft.pdf');
    fireEvent.click(makeButton('BUYER'));
    await waitFor(() => expect(showing()).toBe('表示中： 未確定（買主用）'));
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:fake-1');
    expect(screen.getByTestId('ledger-document-pdf').getAttribute('src')).toBe('blob:fake-2');
  });

  it('③ 保存できていない明細が在れば（beforePrint が false）送らない。紙も経緯も動かさない', async () => {
    const { onPrinted } = mount(listOf(), { beforePrint: vi.fn(async () => false) });
    await settled('next');
    fireEvent.click(makeButton('BUYER'));
    await waitFor(() => expect(makeButton('BUYER').disabled).toBe(false));
    expect(api.printDocument).not.toHaveBeenCalled();
    expect(onPrinted).not.toHaveBeenCalled();
    expect(screen.queryByTestId('ledger-document-pdf')).toBeNull();
    expect(api.documents).toHaveBeenCalledTimes(1);
  });

  it('③ 作っている間は釦がどれも押せず（二度押しで 2 回送らない）、紙の台は「作っています…」。終われば戻る', async () => {
    mount(listOf({ documents: [meta()], currentId: 70 }));
    await settled('current');
    let done: (v: unknown) => void = () => {};
    api.printDocument.mockReturnValue(new Promise(r => { done = r; }));
    fireEvent.click(makeButton('BUYER'));
    await waitFor(() => expect(makeButton('BUYER').textContent).toBe('作っています…'));
    expect(makeButton('BUYER').disabled).toBe(true);
    expect(makeButton('INTERNAL').disabled).toBe(true);
    expect((screen.getByTestId('ledger-document-version') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByTestId('ledger-document-paper').textContent).toBe('作っています…');
    fireEvent.click(makeButton('BUYER'));
    fireEvent.click(makeButton('INTERNAL'));
    await act(async () => { done(pdf('1')); });
    await screen.findByTestId('ledger-document-pdf');
    expect(api.printDocument).toHaveBeenCalledTimes(1);
    expect(makeButton('BUYER').disabled).toBe(false);
    expect(makeButton('BUYER').textContent).toBe('買主用を作る');
  });

  it('③ 描き直しの前に 2 度押されても（釦がまだ disabled になっていない一瞬）1 回しか送らない', async () => {
    mount(listOf({ documents: [meta()], currentId: 70 }));
    await settled('current');
    let done: (v: unknown) => void = () => {};
    api.printDocument.mockReturnValue(new Promise(r => { done = r; }));
    // 同じ act の中の 2 回は、間に描き直しが入らない（disabled はまだ効いていない）
    await act(async () => { makeButton('BUYER').click(); makeButton('INTERNAL').click(); });
    await act(async () => { done(pdf('1')); });
    await screen.findByTestId('ledger-document-pdf');
    expect(api.printDocument).toHaveBeenCalledTimes(1);
    expect(api.printDocument).toHaveBeenCalledWith({ slipIds: [1, 2], audience: 'BUYER' });
  });

  it('③ 後端が断ったらその文を紙の台に出し、「作った」とは言わない。もう一度押せる', async () => {
    const { onPrinted } = mount(listOf());
    await settled('next');
    api.printDocument.mockRejectedValueOnce(backendSays('作廃済みの伝票が含まれているため作れません'));
    fireEvent.click(makeButton('BUYER'));
    const alert = await within(screen.getByTestId('ledger-document-paper')).findByRole('alert');
    expect(alert.textContent).toBe('作廃済みの伝票が含まれているため作れません');
    expect(onPrinted).not.toHaveBeenCalled();
    expect(showing()).toBe('');
    api.printDocument.mockResolvedValue(pdf('1'));
    fireEvent.click(makeButton('BUYER'));
    await screen.findByTestId('ledger-document-pdf');
    expect(within(screen.getByTestId('ledger-document-paper')).queryByRole('alert')).toBeNull();
  });

  it('③ 作れたのに一覧の読み直しに失敗したら、紙は見せたまま、旧い版の数を出し続けない', async () => {
    mount(listOf());
    await settled('next');
    api.printDocument.mockResolvedValue(pdf('1'));
    api.documents.mockRejectedValue(new Error('down'));
    fireEvent.click(makeButton('BUYER'));
    await screen.findByTestId('ledger-document-pdf');
    await settled('failed');
    expect(showing()).toBe('表示中： 第 1 版（買主用）');
    expect(screen.queryByText('まだ版はありません')).toBeNull();
  });

  it('④ 出した版は新しい順に並び、押すとその版の写しを取りに行く（いまの数字で作り直さない・経緯も足さない）', async () => {
    const { onPrinted, beforePrint } = mount(listOf({ documents: [
      meta({ id: 70, version: 1 }),
      meta({ id: 71, version: 2, totalAmount: 245_300, createdAt: '2026-11-12T10:05:00', createdBy: null }),
    ], currentId: 71 }));
    await settled('current');
    const rows = screen.getAllByTestId('ledger-document-version');
    expect(rows.map(r => r.textContent?.slice(0, 5))).toEqual(['第 2 版', '第 1 版']);
    expect(rows[0].textContent).toContain('¥245,300');
    expect(rows[0].textContent).toContain('—');
    api.documentPdf.mockResolvedValue(pdf('1'));
    fireEvent.click(rows[1]);
    await screen.findByTestId('ledger-document-pdf');
    expect(api.documentPdf).toHaveBeenCalledWith(70);
    expect(api.printDocument).not.toHaveBeenCalled();
    expect(beforePrint).not.toHaveBeenCalled();
    expect(onPrinted).not.toHaveBeenCalled();
    expect(showing()).toBe('表示中： 第 1 版（買主用）');
    expect(api.documents).toHaveBeenCalledTimes(1);
  });

  it('④ 版の写しを読めなければ、読めなかったと言う（前に見ていた紙を黙って出し続けない）', async () => {
    mount(listOf({ documents: [meta()], currentId: 70 }));
    await settled('current');
    fireEvent.click(makeButton('BUYER'));
    await screen.findByTestId('ledger-document-pdf');
    api.documentPdf.mockRejectedValueOnce(new Error('down'));
    fireEvent.click(screen.getByTestId('ledger-document-version'));
    const alert = await within(screen.getByTestId('ledger-document-paper')).findByRole('alert');
    expect(alert.textContent).toBe('明細書を作れませんでした');
    expect(screen.queryByTestId('ledger-document-pdf')).toBeNull();
  });

  it('閉じたら層を降ろし、作った紙の URL を手放す', async () => {
    const { unmount } = mount(listOf());
    await settled('next');
    fireEvent.click(makeButton('BUYER'));
    await screen.findByTestId('ledger-document-pdf');
    unmount();
    expect(isTopLayer(DOCUMENT_LAYER)).toBe(false);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:fake-1');
  });
});
