// @vitest-environment jsdom
//
// 売鉄記録 第 4 便③: 支払条件を一表で揃える窓。守るのは:
// ① 読めない間・読めなかった時に「該当なし」と言わない（失敗はもう一度読める）
// ② 未設定の買主から見せ、保存して「設定済」になった行も開いている間は表から消さない（111）
// ③ 1 社ずつの口で送り、片方だけ・範囲外は送らない。まとめて保存は送れる行だけを順に送り、失敗した行に印を残す
// ④ 打ちかけがあれば 1 度目の「閉じる」は止めて言い、2 度目で閉じる。閉じる時に保存した買主を渡す
// 名前は全部架空。
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuyerTermsRow } from '../../api/salesRecords';
import { useLayoutStore } from '../../stores/useLayoutStore';

const api = vi.hoisted(() => ({ buyerTerms: vi.fn(), putTerms: vi.fn() }));
vi.mock('../../api/salesRecords', () => ({ salesInspectionApi: api }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn() }) }));
import { toast } from 'sonner';
import BuyerTermsTable from './BuyerTermsTable';

const row = (o: Partial<BuyerTermsRow>): BuyerTermsRow => ({
  customerId: 1, customerName: '架空商事', closingDay: null, paymentDay: null, salesPartner: true,
  lastSaleDate: '2026-11-19', saleSlips: 4, redrawCount: 2, redrawTotal: 123_456, ...o,
});
const ROWS = [
  row({ customerId: 1, customerName: '架空商事A' }),
  row({ customerId: 2, customerName: '架空金属B', closingDay: 20, paymentDay: 10, redrawCount: 0, redrawTotal: 0 }),
  row({ customerId: 3, customerName: '架空資源C', lastSaleDate: null, saleSlips: 0, redrawCount: 0, redrawTotal: 0 }),
];

function mount(rows: BuyerTermsRow[] | Error = ROWS) {
  if (rows instanceof Error) api.buyerTerms.mockRejectedValue(rows);
  else api.buyerTerms.mockResolvedValue({ data: { buyers: rows } });
  const onClose = vi.fn(); const onSaved = vi.fn();
  render(<BuyerTermsTable onClose={onClose} onSaved={onSaved} />);
  return { onClose, onSaved };
}
const type = (id: string, v: string) => fireEvent.change(screen.getByTestId(id), { target: { value: v } });
const state = (id: number) => screen.getByTestId(`terms-table-state-${id}`).textContent;

beforeEach(() => {
  vi.resetAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  api.putTerms.mockImplementation(async (_id: number, body: { closingDay: number | null; paymentDay: number | null }) => ({ data: { ...body, redrawn: 2 } }));
});
afterEach(cleanup);

describe('BuyerTermsTable', () => {
  it('読んでいる間は「読み込み中」、読めなければ理由ともう一度読む釦（「該当なし」と言わない）', async () => {
    let fail = true;
    api.buyerTerms.mockImplementation(async () => { if (fail) throw new Error('x'); return { data: { buyers: ROWS } }; });
    render(<BuyerTermsTable onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByTestId('terms-table-loading')).toBeTruthy();
    await screen.findByTestId('terms-table-failed');
    // 読めていない間の件数は 0 ではなく「—」（0 社と言わない）
    expect(screen.getByTestId('terms-table-filter-unset').textContent).toBe('未設定 —');
    expect(screen.getByTestId('terms-table-filter-all').textContent).toBe('全部 —');
    expect(screen.queryByTestId('terms-table-empty')).toBeNull();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'もう一度読む' }));
    await screen.findByTestId('terms-table-row-1');
  });

  it('未設定の買主から見せ、全部へ切り替えられる', async () => {
    mount();
    await screen.findByTestId('terms-table-row-1');
    expect(screen.getByTestId('terms-table-filter-unset').textContent).toBe('未設定 2');
    expect(screen.getByTestId('terms-table-filter-all').textContent).toBe('全部 3');
    expect(screen.queryByTestId('terms-table-row-2')).toBeNull();
    expect(screen.getByTestId('terms-table-row-3')).toBeTruthy();
    expect(state(1)).toBe('未設定');
    expect(screen.getByTestId('terms-table-row-1').textContent).toContain('2 件');
    expect(screen.getByTestId('terms-table-row-3').textContent).toContain('1 年売りなし');
    fireEvent.click(screen.getByTestId('terms-table-filter-all'));
    expect(state(2)).toBe('設定済');
  });

  it('全員設定済なら最初から全部を見せる（空の表を出さない）', async () => {
    mount([row({ customerId: 2, closingDay: 20, paymentDay: 10 })]);
    await screen.findByTestId('terms-table-row-2');
    expect(screen.queryByTestId('terms-table-empty')).toBeNull();
  });

  it('片方だけ・範囲外は送らず、両方入れたら行の保存で 1 社ずつの口へ送る。保存した行は未設定の表から消えない', async () => {
    mount();
    await screen.findByTestId('terms-table-row-1');
    type('terms-table-closing-1', '31');
    expect(state(1)).toBe('両方入れる');
    expect((screen.getByTestId('terms-table-save-1') as HTMLButtonElement).disabled).toBe(true);
    type('terms-table-payment-1', '40');
    expect(state(1)).toBe('1〜31 で');
    type('terms-table-payment-1', '２５');
    expect(state(1)).toBe('変更あり');
    await act(async () => { fireEvent.click(screen.getByTestId('terms-table-save-1')); });
    expect(api.putTerms).toHaveBeenCalledWith(1, { closingDay: 31, paymentDay: 25 });
    expect(state(1)).toBe('設定済');
    expect(screen.getByTestId('terms-table-row-1')).toBeTruthy();
    expect(toast.success).toHaveBeenCalled();
  });

  it('条件のある買主を両方空にすると「未設定へ戻す」で null を送る', async () => {
    mount();
    await screen.findByTestId('terms-table-row-1');
    fireEvent.click(screen.getByTestId('terms-table-filter-all'));
    type('terms-table-closing-2', ''); type('terms-table-payment-2', '');
    expect(state(2)).toBe('未設定へ戻す');
    await act(async () => { fireEvent.click(screen.getByTestId('terms-table-save-2')); });
    expect(api.putTerms).toHaveBeenCalledWith(2, { closingDay: null, paymentDay: null });
  });

  it('まとめて保存は送れる行だけを順に送り、失敗した行に「保存できず」を残す', async () => {
    api.putTerms.mockImplementation(async (id: number, body: object) => {
      if (id === 3) throw new Error('boom');
      return { data: { ...body, redrawn: 1 } };
    });
    mount();
    await screen.findByTestId('terms-table-row-1');
    type('terms-table-closing-1', '20'); type('terms-table-payment-1', '10');
    type('terms-table-closing-3', '31'); type('terms-table-payment-3', '31');
    expect(screen.getByTestId('terms-table-save-all').textContent).toBe('変更 2 件を保存');
    await act(async () => { fireEvent.click(screen.getByTestId('terms-table-save-all')); });
    expect(api.putTerms.mock.calls.map(c => c[0])).toEqual([1, 3]);
    expect(state(1)).toBe('設定済');
    expect(state(3)).toBe('保存できず');
    expect(toast.error).toHaveBeenCalled();
  });

  it('まとめて保存の間は順番待ちの行も錠する（打ち直し・1 社保存で押した時点の値を上書きさせない・Codex P2）', async () => {
    let release!: () => void;
    const first = new Promise<void>(res => { release = res; });
    api.putTerms.mockImplementation(async (id: number, body: object) => {
      if (id === 1) await first;
      return { data: { ...body, redrawn: 0 } };
    });
    mount();
    await screen.findByTestId('terms-table-row-1');
    type('terms-table-closing-1', '20'); type('terms-table-payment-1', '10');
    type('terms-table-closing-3', '31'); type('terms-table-payment-3', '31');
    act(() => { fireEvent.click(screen.getByTestId('terms-table-save-all')); });
    // 1 社目を送っている間、まだ順番の来ない 3 も打てない・押せない
    expect(api.putTerms.mock.calls.map(c => c[0])).toEqual([1]);
    expect((screen.getByTestId('terms-table-closing-3') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByTestId('terms-table-save-3') as HTMLButtonElement).disabled).toBe(true);
    expect(state(3)).toBe('保存中…');
    await act(async () => { release(); });
    await waitFor(() => expect(state(3)).toBe('設定済'));
    expect(api.putTerms.mock.calls.map(c => c[1])).toEqual([{ closingDay: 20, paymentDay: 10 }, { closingDay: 31, paymentDay: 31 }]);
    expect((screen.getByTestId('terms-table-closing-3') as HTMLInputElement).disabled).toBe(false);
  });

  it('打ちかけがあれば 1 度目の閉じるは止めて言い、2 度目で閉じる。閉じる時に保存した買主を渡す', async () => {
    const { onClose, onSaved } = mount();
    await screen.findByTestId('terms-table-row-1');
    type('terms-table-closing-1', '20'); type('terms-table-payment-1', '10');
    await act(async () => { fireEvent.click(screen.getByTestId('terms-table-save-1')); });
    type('terms-table-closing-3', '5');
    expect(screen.getByTestId('terms-table-foot').textContent).toBe('保存していない変更が 1 件あります');
    fireEvent.click(screen.getByTestId('terms-table-close'));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('terms-table-close').textContent).toBe('保存せずに閉じる');
    fireEvent.click(screen.getByTestId('terms-table-close'));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
    expect(onSaved).toHaveBeenCalledWith([1]);
  });

  it('打ちかけが無ければ 1 度で閉じる', async () => {
    const { onClose, onSaved } = mount();
    await screen.findByTestId('terms-table-row-1');
    fireEvent.click(screen.getByTestId('terms-table-close'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledWith([]);
  });
});
