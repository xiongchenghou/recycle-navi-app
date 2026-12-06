// @vitest-environment jsdom
//
// 売鉄 G「買主の引き方」（裁定 282〔仮番〕）。守るのは:
// ① 詳しい列で抽屉を開くと、開いている組（買主・日）の品名で 1 回だけ読み、重量引の下に「いつも」を出す
// ② 今回が最大を超えたら黄色の一言。保存・確認の釦は何も変わらない（参考だけ・124）
// ③ 読めなかった時は「読めませんでした」＋「もう一度読む」。「0 回」「記録なし」と書かない
// ④ 記録の無い買主は「この買主の記録はまだありません」
// ⑤ 席（20px）は読み込み中から在る（出入りで下を動かさない・111）
// ⑥ 重量引の列が無い（基本の列）時は読みに行かない
// 名前・車番は全部架空。
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InspectionItem, InspectionSlip } from '../../api/salesRecords';
import { useLayoutStore } from '../../stores/useLayoutStore';
import { useAuthStore } from '../../stores/useAuthStore';

const api = vi.hoisted(() => ({ sheet: vi.fn(), correct: vi.fn(), check: vi.fn(), uncheck: vi.fn(), putStatement: vi.fn(), recordPayment: vi.fn(), putTerms: vi.fn(), receivables: vi.fn(), voidPayment: vi.fn(), settlePaymentRequest: vi.fn(), history: vi.fn(), originals: vi.fn(), originalContent: vi.fn(), addOriginal: vi.fn(), retireOriginal: vi.fn(), documents: vi.fn(), printDocument: vi.fn(), documentPdf: vi.fn(), taxAck: vi.fn() }));
const tendencyApi = vi.hoisted(() => ({ get: vi.fn(), buyers: vi.fn() }));
const products = vi.hoisted(() => ({ getAll: vi.fn() }));
vi.mock('../../api/salesRecords', () => ({ salesInspectionApi: api }));
vi.mock('../../api/saleDeductionTendency', () => ({ saleDeductionTendencyApi: tendencyApi, MAX_TENDENCY_BUYERS: 200 }));
vi.mock('../../api/slips', () => ({ slipApi: { confirmSaleRecord: vi.fn() } }));
vi.mock('../../api/products', () => ({ productApi: products }));
vi.mock('../../utils/saleOriginalFile', () => ({ prepareOriginal: vi.fn() }));
vi.mock('../../api/uiPrefs', () => ({ uiPrefsApi: { get: vi.fn(() => Promise.resolve(null)), put: vi.fn(() => Promise.resolve()) } }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
import SalesInspectionSheet, { resetProductsCacheForTest } from './SalesInspectionSheet';
import { jstToday } from '../../utils/transitionalDeduction';
import { dayAfter } from '../../utils/saleDeductionTendency';

const item = (o: Partial<InspectionItem> = {}): InspectionItem => ({
  id: 1, lineNo: 1, productId: 10, productName: '架空鉄くず', grossWeight: 3000, emptyWeight: 1000, dustRate: 0,
  dustDeduction: 0, weightDeduction: 20, netWeight: 1980, unitPrice: 50, priceTaxMode: 'EXCL', amount: 99000,
  unit: 'kg', splitOfLineNo: null, ...o,
});
const slip = (o: Partial<InspectionSlip> = {}): InspectionSlip => ({
  slipId: 1, slipNo: 91201, transactionDate: '2026-11-14T10:00:00', customerId: 7, customerName: '架空メタル商会',
  plateNo: '1234', status: 'PRINTED', version: 3, taxRate: 10, taxAmount: 9900, totalAmount: 108900, inSales: true,
  legacy: false, lock: null, checkedAt: null, checkedBy: null, baselineJson: null,
  items: [item(), item({ id: 2, lineNo: 2, productId: 11, productName: '架空アルミ缶', grossWeight: 1500, emptyWeight: 1000, weightDeduction: 50, netWeight: 450, amount: 22500 })], ...o,
});
const result = (o: Record<string, unknown> = {}) => ({ data: {
  buyerKnown: true, excelRows: 50, systemRows: 2,
  products: [
    { name: 'アルミ缶'.replace('アルミ缶', '架空アルミ缶'), count: 9, median: 6.8, max: 8, excluded: 1 },
    { name: '架空鉄くず', count: 48, median: 1, max: 2, excluded: 0 },
  ], ...o } });

async function openFull() {
  api.sheet.mockResolvedValue({ data: { slips: [slip()], statements: [] } });
  render(<SalesInspectionSheet period={{ year: 2026, month: 11 }} customerId={null} productName={null} onVoid={vi.fn()} onChanged={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '2026-11-14 架空メタル商会 を開く' }));
  return screen.getByTestId('sales-ledger-drawer');
}

beforeEach(() => {
  vi.resetAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  useAuthStore.setState({ operatorName: '架空担当' });
  api.receivables.mockResolvedValue({ data: { receivables: {}, locks: {}, buyers: [] } });
  api.settlePaymentRequest.mockResolvedValue({ data: { recorded: false } });
  api.history.mockResolvedValue({ data: { events: [] } });
  api.originals.mockResolvedValue({ data: { originals: [], links: [] } });
  api.documents.mockResolvedValue({ data: { documents: [], confirmed: false } });
  resetProductsCacheForTest();
  sessionStorage.clear();
  localStorage.setItem('sales-inspection-cols-v1', 'full');
  products.getAll.mockResolvedValue({ data: [{ id: 10, name: '架空鉄くず' }, { id: 11, name: '架空アルミ缶' }] });
});
afterEach(() => { cleanup(); localStorage.clear(); });

describe('売鉄 G 買主の引き方', () => {
  it('① 開いた組の買主・日・品名で 1 回読み、重量引の下に「いつも」を出す ／ ② 最大を超えた行だけ黄色', async () => {
    tendencyApi.get.mockResolvedValue(result());
    const drawer = await openFull();
    await waitFor(() => expect(within(drawer).getAllByTestId('sales-tendency')).toHaveLength(2));
    expect(tendencyApi.get).toHaveBeenCalledTimes(1);
    expect(tendencyApi.get).toHaveBeenCalledWith({ customerId: 7, buyer: '架空メタル商会', before: '2026-11-14', products: ['架空アルミ缶', '架空鉄くず'] });
    const [iron, alu] = within(drawer).getAllByTestId('sales-tendency');
    // 鉄くず: 20 ÷ 2000 ＝ 1.0%（最大 2.0% 以内）
    expect(iron.textContent).toBe('この買主・架空鉄くず：いつも 1.0%（48 回・最大 2.0%）');
    expect(iron.dataset.warn).toBeUndefined();
    // アルミ缶: 50 ÷ 500 ＝ 10%（最大 8% を超える）→ 黄色。指を載せると「いつも」と除いた行数
    expect(alu.textContent).toBe('▲ いつもより多く引かれています（今回 10.0%・いつも 6.8%）');
    expect(alu.dataset.warn).toBe('true');
    expect(alu.title).toContain('この買主・架空アルミ缶：いつも 6.8%（9 回・最大 8.0%）');
    expect(alu.title).toContain('20% を超える 1 行は数えていません');
    // 参考だけ: 引きの欄の値は変えない
    expect((within(drawer).getAllByLabelText('引き')[1] as HTMLInputElement).value).toBe('50');
  });

  it('③ 読めなかった時は「読めませんでした」＋「もう一度読む」。「0 回」「記録なし」と書かない。押すと読み直す', async () => {
    tendencyApi.get.mockRejectedValueOnce(new Error('network')).mockResolvedValue(result());
    const drawer = await openFull();
    await waitFor(() => expect(within(drawer).getAllByText('いつもの引き方を読めませんでした')).toHaveLength(2));
    expect(drawer.textContent).not.toContain('0 回');
    expect(drawer.textContent).not.toContain('記録なし');
    expect(drawer.textContent).not.toContain('記録はまだありません');
    fireEvent.click(within(drawer).getAllByRole('button', { name: 'もう一度読む' })[0]);
    await waitFor(() => expect(within(drawer).getAllByTestId('sales-tendency')[0].textContent).toContain('いつも 1.0%'));
    expect(tendencyApi.get).toHaveBeenCalledTimes(2);
  });

  it('④ 記録の無い買主・記録の少ない品名・記録の無い品名', async () => {
    tendencyApi.get.mockResolvedValueOnce({ data: { buyerKnown: false, excelRows: 0, systemRows: 0, products: [
      { name: '架空アルミ缶', count: 0, median: null, max: null, excluded: 0 }, { name: '架空鉄くず', count: 0, median: null, max: null, excluded: 0 }] } });
    const drawer = await openFull();
    await waitFor(() => expect(within(drawer).getAllByText('この買主の記録はまだありません')).toHaveLength(2));
  });

  it('④ 記録の少ない品名は数字を出さない・記録の無い品名は「記録なし」', async () => {
    tendencyApi.get.mockResolvedValue(result({ products: [
      { name: '架空アルミ缶', count: 0, median: null, max: null, excluded: 0 }, { name: '架空鉄くず', count: 2, median: 0.5, max: 5, excluded: 0 }] }));
    const drawer = await openFull();
    await waitFor(() => expect(within(drawer).getAllByTestId('sales-tendency')).toHaveLength(2));
    const [iron, alu] = within(drawer).getAllByTestId('sales-tendency');
    expect(iron.textContent).toBe('この買主・架空鉄くず：記録が少ない（2 回）');
    expect(alu.textContent).toBe('この買主・架空アルミ缶：記録なし');
    expect(alu.dataset.warn).toBeUndefined();
  });

  it('⑤ 席は読み込み中から在る（高さ 20px の枠・字は返ってから）', async () => {
    tendencyApi.get.mockReturnValue(new Promise(() => {}));
    const drawer = await openFull();
    await waitFor(() => expect(within(drawer).getAllByTestId('sales-tendency-slot')).toHaveLength(2));
    for (const s of within(drawer).getAllByTestId('sales-tendency-slot')) expect(s.className).toContain('h-5');
    expect(within(drawer).queryAllByTestId('sales-tendency')).toHaveLength(0);
  });

  it('⑥ 基本の列（重量引の列が無い）では読みに行かない', async () => {
    localStorage.setItem('sales-inspection-cols-v1', 'lite');
    tendencyApi.get.mockResolvedValue(result());
    const drawer = await openFull();
    await within(drawer).findAllByLabelText('単価');
    expect(tendencyApi.get).not.toHaveBeenCalled();
    expect(within(drawer).queryAllByTestId('sales-tendency-slot')).toHaveLength(0);
  });
});

// ⑦〜⑩ 買主の札の下 2 行（草稿 G）
describe('売鉄 G 買主の札の下 2 行', () => {
  async function openBuyers(slips: InspectionSlip[] = [slip()]) {
    api.sheet.mockResolvedValue({ data: { slips, statements: [] } });
    render(<SalesInspectionSheet period={{ year: 2026, month: 11 }} customerId={null} productName={null} onVoid={vi.fn()} onChanged={vi.fn()} />);
    await screen.findByRole('button', { name: '2026-11-14 架空メタル商会 を開く' });
    expect(tendencyApi.buyers).not.toHaveBeenCalled(); // 行の画面では読まない
    fireEvent.click(screen.getByTestId('sales-ledger-view-buyers'));
    return screen.getByTestId('sales-ledger-buyers');
  }
  const slots = () => screen.getAllByTestId('ledger-buyer-tendency');
  const texts = (el: HTMLElement) => within(el).getAllByTestId('ledger-buyer-tendency-line').map(x => x.textContent);

  it('⑦ 札を出した時だけ、並んだ買主ぶんを 1 回で読む（今日の分まで＝明日の前）・行の画面では読まない', async () => {
    tendencyApi.buyers.mockResolvedValue({ data: [{ customerId: 7, buyerKnown: true, products: [
      { name: '架空鉄くず', count: 48, median: 1, max: 2, excluded: 0 }, { name: '架空アルミ缶', count: 2, median: 6.8, max: 8, excluded: 0 }] }] });
    await openBuyers();
    await waitFor(() => expect(texts(slots()[0])).toEqual(['架空鉄くずいつも 1.0%（48 回）', '架空アルミ缶記録が少ない（2 回）']));
    expect(tendencyApi.buyers).toHaveBeenCalledTimes(1);
    expect(tendencyApi.buyers).toHaveBeenCalledWith([7], dayAfter(jstToday()));
    expect(within(slots()[0]).getAllByTestId('ledger-buyer-tendency-line')[0].title).toBe('この買主・架空鉄くず：いつも 1.0%（48 回・最大 2.0%）');
    fireEvent.click(screen.getByTestId('sales-ledger-view-rows'));
    expect(tendencyApi.buyers).toHaveBeenCalledTimes(1);
  });

  it('⑧ 席は読み込み中から 2 行ぶん（h-10）在り、記録の無い買主は 1 行目に「引き方の記録はまだありません」', async () => {
    let done!: (v: unknown) => void;
    tendencyApi.buyers.mockReturnValue(new Promise(r => { done = r; }));
    await openBuyers();
    expect(slots()[0].className).toContain('h-10');
    expect(texts(slots()[0])).toEqual(['', '']);
    done({ data: [{ customerId: 7, buyerKnown: false, products: [] }] });
    await waitFor(() => expect(texts(slots()[0])).toEqual(['引き方の記録はまだありません', '']));
    expect(slots()[0].className).toContain('h-10');
  });

  it('⑨ 読めなければ「引き方を読み込めませんでした」＋「もう一度読む」（「記録なし」と書かない）・押せば読み直す', async () => {
    tendencyApi.buyers.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce({ data: [{ customerId: 7, buyerKnown: true, products: [{ name: '架空鉄くず', count: 5, median: 1, max: 2, excluded: 0 }] }] });
    await openBuyers();
    const retry = await screen.findByRole('button', { name: 'もう一度読む' });
    expect(texts(slots()[0])[0]).toBe('引き方を読み込めませんでしたもう一度読む');
    fireEvent.click(retry);
    await waitFor(() => expect(texts(slots()[0])).toEqual(['架空鉄くずいつも 1.0%（5 回）', '']));
    expect(tendencyApi.buyers).toHaveBeenCalledTimes(2);
  });

  it('⑩ 参考だけ: 引き方が出ても入金の釦・仕切を見る釦はそのまま', async () => {
    tendencyApi.buyers.mockResolvedValue({ data: [{ customerId: 7, buyerKnown: true, products: [{ name: '架空鉄くず', count: 48, median: 1, max: 2, excluded: 0 }] }] });
    const root = await openBuyers();
    const before = within(root).getAllByRole('button').map(b => [b.textContent, (b as HTMLButtonElement).disabled]);
    await waitFor(() => expect(texts(slots()[0])[0]).toBe('架空鉄くずいつも 1.0%（48 回）'));
    expect(within(root).getAllByRole('button').map(b => [b.textContent, (b as HTMLButtonElement).disabled])).toEqual(before);
  });
});

