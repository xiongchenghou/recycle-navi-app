// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useLayoutStore } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import newSlipSrc from '../pages/NewSlip.tsx?raw';
import chipSrc from './CashRefillChip.tsx?raw';
import orderTabsCss from '../styles/order-tabs.css?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

const api = vi.hoisted(() => ({ getDeposits: vi.fn(), addDeposit: vi.fn(), deleteDeposit: vi.fn() }));
const dailyApi = vi.hoisted(() => ({ getReplenishToday: vi.fn(), postReplenish: vi.fn(), deleteReplenish: vi.fn() }));
vi.mock('../api/cashDaily', () => ({ cashDailyApi: dailyApi }));
const toastFn = vi.hoisted(() => Object.assign(vi.fn(), { error: vi.fn() }));
vi.mock('../api/cashManagement', () => ({ cashApi: api }));
vi.mock('sonner', () => ({ toast: toastFn }));
import CashRefillChip from './CashRefillChip';
import { shiftDay } from '../utils/cashRefill';
import { jstToday } from '../utils/transitionalDeduction';
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';

const ADDITIONAL = { id: 11, depositDate: '2026-10-06', depositTime: '2026-10-06T10:04:00', amount: 2000700, depositType: 'ADDITIONAL', operatorName: '操作員A', notes: '', yen10000: 200, yen100: 7 };
const OPENING = { id: 12, depositDate: '2026-10-06', depositTime: '2026-10-06T08:00:00', amount: 50000, depositType: 'OPENING', operatorName: '操作員A', notes: '', yen10000: 5 };
const EXPENSE = { id: 13, depositDate: '2026-10-06', depositTime: '2026-10-06T08:10:00', amount: 30000, depositType: 'EXPENSE_FUND', operatorName: '操作員A', notes: '', yen10000: 3 };

beforeEach(() => {
  const saved = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => saved.get(k) ?? null, setItem: (k: string, v: string) => saved.set(k, v),
    removeItem: (k: string) => saved.delete(k), clear: () => saved.clear(),
  });
  useLayoutStore.setState({ locale: 'ja-JP', theme: 'light', resolvedTheme: 'light' });
  useAuthStore.setState({ operatorName: '操作員A' });
  api.getDeposits.mockReset(); api.addDeposit.mockReset(); api.deleteDeposit.mockReset();
  toastFn.mockReset(); toastFn.error.mockReset();
  api.getDeposits.mockResolvedValue({ data: [] });
  dailyApi.getReplenishToday.mockReset(); dailyApi.getReplenishToday.mockResolvedValue({ rows: [], cancelled: [] });
  dailyApi.postReplenish.mockReset(); dailyApi.postReplenish.mockResolvedValue({ rows: [{ id: 9, amount: 500 }, { id: 11, amount: 2000700 }], cancelled: [] });
  dailyApi.deleteReplenish.mockReset(); dailyApi.deleteReplenish.mockResolvedValue({ rows: [], cancelled: [] });
  api.addDeposit.mockResolvedValue({ data: { ...ADDITIONAL } });
  api.deleteDeposit.mockResolvedValue({});
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

// 合図は同期の act で描き切ってから待つ（札は描いた後の setTimeout で入力へ焦点を入れる）
const shortcut = async () => {
  act(() => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'cashRefill' })); });
  await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
};
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

async function mountOpen() {
  const view = render(<CashRefillChip />);
  await flush();
  fireEvent.click(screen.getByTestId('cash-refill-chip'));
  await flush();
  return view;
}

describe('現金補充クイック入力（大王 2026-10-06・草稿 v24）', () => {
  it('開単頁がタブバー右の札として実際に差している（NewSlip の ledgerChip）', () => {
    const src = codeOnly(newSlipSrc);
    expect(src).toContain("import CashRefillChip from '../components/CashRefillChip'");
    expect(src).toMatch(/ledgerChip=\{<>.*<DailyLedgerChip[^]*<CashRefillChip \/>/);
    expect(orderTabsCss).toContain('.cash-refill-chip__pop');
  });

  it('組件のコードに日文の中点（U+30FB）を書き込まない（zh/en の画面に出る・A #598 P1）', () => {
    expect(codeOnly(chipSrc)).not.toContain('・');
  });

  it('角標は開かなくても本日累計を出す。ADDITIONAL だけ数え、OPENING／EXPENSE_FUND は入れない', async () => {
    api.getDeposits.mockResolvedValue({ data: [ADDITIONAL, OPENING, EXPENSE] });
    render(<CashRefillChip />);
    await flush();
    expect(screen.getByTestId('cash-refill-badge').textContent).toBe('¥2,000,700');
    expect(screen.queryByTestId('cash-refill-panel')).toBeNull();
  });

  it('取れなかったら「—」（0 と出さない）', async () => {
    api.getDeposits.mockRejectedValue(new Error('offline'));
    render(<CashRefillChip />);
    await flush();
    expect(screen.getByTestId('cash-refill-badge').textContent).toBe('—');
  });

  it('🔴 v3 束＋枚で打って Enter → 現金日結の ② と同じ口（postReplenish の add）へ枚数で送る。送れたら本日累計へ切り替わり toast に取り消す', async () => {
    api.getDeposits
      .mockResolvedValueOnce({ data: [] })      // mount
      .mockResolvedValueOnce({ data: [] })      // open
      .mockResolvedValue({ data: [ADDITIONAL] }); // after save
    await mountOpen();
    expect(screen.getByTestId('cash-refill-save').hasAttribute('disabled')).toBe(true);

    fireEvent.click(screen.getByTestId('cash-refill-plus-yen10000'));
    fireEvent.click(screen.getByTestId('cash-refill-plus-yen10000'));
    fireEvent.change(screen.getByTestId('cash-refill-loose-yen100'), { target: { value: '7' } });
    expect(screen.getByTestId('cash-refill-amount-yen10000').textContent).toBe('¥2,000,000');
    expect(screen.getByTestId('cash-refill-total').textContent).toBe('¥2,000,700');
    expect(screen.getByTestId('cash-refill-save').hasAttribute('disabled')).toBe(false);

    fireEvent.keyDown(screen.getByTestId('cash-refill-loose-yen100'), { key: 'Enter' });
    await flush();
    await flush();

    expect(api.addDeposit).not.toHaveBeenCalled();
    expect(dailyApi.postReplenish).toHaveBeenCalledTimes(1);
    const req = dailyApi.postReplenish.mock.calls[0][0];
    expect(req).toMatchObject({ date: jstToday(), add: { yen10000: 200, yen100: 7 } });
    expect(req.add).not.toHaveProperty('yen5000');
    expect(req).not.toHaveProperty('notes');
    expect(typeof req.idempotencyKey).toBe('string');

    expect(screen.getByTestId('cash-refill-today')).toBeTruthy();
    expect(screen.getByTestId('cash-refill-badge').textContent).toBe('¥2,000,700');
    expect(screen.getByText('2束')).toBeTruthy();
    expect(toastFn).toHaveBeenCalledTimes(1);
    expect(String(toastFn.mock.calls[0][0])).toContain('¥2,000,700');
    const opts = toastFn.mock.calls[0][1] as { action: { label: string; onClick: () => void } };
    expect(opts.action.label).toBe('取り消す');

    // toast の取り消し → 理由「記録直後の取り消し」で deleteReplenish（応答の一番新しい行 = 今の 1 回）
    await act(async () => { opts.action.onClick(); await Promise.resolve(); });
    expect(dailyApi.deleteReplenish).toHaveBeenCalledWith({ id: 11, reason: '記録直後の取り消し' });
    expect(api.deleteDeposit).not.toHaveBeenCalled();
  });

  it('🔴 v3 本日累計の一覧から 1 行だけ取り消せる: 理由を入れるまで送らない', async () => {
    api.getDeposits.mockResolvedValue({ data: [ADDITIONAL, OPENING] });
    await mountOpen();
    fireEvent.click(screen.getByTestId('cash-refill-tab-today'));
    const undo = screen.getAllByRole('button', { name: '取り消す' });
    expect(undo).toHaveLength(1); // OPENING の行は一覧に出さない
    fireEvent.click(undo[0]);
    const confirm = screen.getByTestId('cash-refill-undo-confirm-11') as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(screen.getByTestId('cash-refill-undo-reason-11'), { target: { value: '打ち間違い' } });
    await act(async () => { fireEvent.click(confirm); await Promise.resolve(); });
    await flush();
    expect(dailyApi.deleteReplenish).toHaveBeenCalledWith({ id: 11, reason: '打ち間違い' });
    expect(api.deleteDeposit).not.toHaveBeenCalled();
  });

  it('累計の一覧: 1 件ごとに金種の枚数、取り消した補充も灰色で残る（誰・何時。取り消す釦は無い）—— 大王 10-12', async () => {
    api.getDeposits.mockResolvedValue({ data: [ADDITIONAL] });
    dailyApi.getReplenishToday.mockResolvedValue({ rows: [], cancelled: [{ id: 99, amount: 100, time: '2026-10-06T09:00:00', operator: '操作員A',
      cancelledBy: '操作員B', cancelledAt: '2026-10-06T09:05:30', delta: { yen100: 1 } }] });
    await mountOpen();
    fireEvent.click(screen.getByTestId('cash-refill-tab-today'));
    await flush();
    const row = screen.getByTestId('cash-refill-row-11');
    expect(row.textContent).toContain('1万円札 +200枚（2束）');
    expect(row.textContent).toContain('100円玉 +7枚');
    const gone = screen.getByTestId('cash-refill-cancelled-99');
    expect(gone.textContent).toContain('取消済み 操作員B 09:05');
    expect(gone.textContent).toContain('100円玉 +1枚');
    expect(gone.querySelector('button')).toBeNull();
  });

  it('前の日へ切り替えるとその日の補充を見るだけ（取り消す・もう一件は出さない）', async () => {
    api.getDeposits.mockResolvedValue({ data: [ADDITIONAL] });
    await mountOpen();
    fireEvent.click(screen.getByTestId('cash-refill-tab-today'));
    await flush();
    expect(screen.getAllByRole('button', { name: '取り消す' })).toHaveLength(1);
    fireEvent.click(screen.getByTestId('cash-refill-prev-day'));
    await flush();
    const days = api.getDeposits.mock.calls.map((c) => c[0]);
    expect(days[days.length - 1]).toBe(shiftDay(jstToday(), -1));
    expect(screen.queryAllByRole('button', { name: '取り消す' })).toHaveLength(0);
    expect(screen.getByText('過去の日は見るだけです')).toBeTruthy();
    expect(screen.getByTestId('cash-refill-row-11').textContent).toContain('1万円札 +200枚（2束）');
  });

  it('Esc と外側の押下で閉じる。ショートカットの合図（既定 F4・判定は useOrderShortcuts）で開いて 1万円札の束へ焦点', async () => {
    render(<CashRefillChip />);
    await flush();
    await act(async () => { window.dispatchEvent(new CustomEvent(ORDER_SHORTCUT_EVENT, { detail: 'allOrders' })); await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByTestId('cash-refill-panel')).toBeNull();
    // 札そのものは F4 を聞かない（キーは本人の設定・2 か所で取ると二度開閉する）
    await act(async () => { fireEvent.keyDown(document, { key: 'F4' }); await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.queryByTestId('cash-refill-panel')).toBeNull();
    await shortcut();
    expect(screen.getByTestId('cash-refill-panel')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByTestId('cash-refill-bundles-yen10000'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('cash-refill-panel')).toBeNull();
    fireEvent.click(screen.getByTestId('cash-refill-chip'));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('cash-refill-panel')).toBeNull();
  });
  it('面板は body へ出ている（札の外）が、面板の中を押しても閉じない —— 押した瞬間に消える退行を防ぐ（F4 居中・A2 #1825）', async () => {
    await mountOpen();
    const panel = screen.getByTestId('cash-refill-panel');
    expect(screen.getByTestId('cash-refill-chip').contains(panel)).toBe(false);
    expect(panel.parentElement).toBe(document.body);
    fireEvent.mouseDown(panel);
    fireEvent.mouseDown(screen.getByTestId('cash-refill-bundles-yen10000'));
    fireEvent.touchStart(screen.getByTestId('cash-refill-plus-yen10000'));
    expect(screen.queryByTestId('cash-refill-panel')).toBeTruthy();
    fireEvent.mouseDown(document.body);
    expect(screen.queryByTestId('cash-refill-panel')).toBeNull();
  });
  it('開いている時にもう一度合図が来ると閉じる。打ちかけの数は残り、また開くと元のまま（大王 2026-10-25）', async () => {
    render(<CashRefillChip />);
    await flush();
    await shortcut();
    expect(screen.getByTestId('cash-refill-panel')).toBeTruthy();
    fireEvent.change(screen.getByTestId('cash-refill-bundles-yen10000'), { target: { value: '2' } });
    await shortcut();
    expect(screen.queryByTestId('cash-refill-panel')).toBeNull();
    await shortcut();
    expect(screen.getByTestId('cash-refill-panel')).toBeTruthy();
    expect((screen.getByTestId('cash-refill-bundles-yen10000') as HTMLInputElement).value).toBe('2');
  });
});
