// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { AxiosError, AxiosHeaders } from 'axios';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DashboardCheckRow from '../components/DashboardCheckRow';
import { CHECK_TIMEOUT_MS, useDashboardChecks } from './useDashboardChecks';

const api = vi.hoisted(() => ({
  payable: vi.fn(), receivable: vi.fn(), payLater: vi.fn(), print: vi.fn(), sync: vi.fn(), alerts: vi.fn(),
}));
vi.mock('../api/payables', () => ({ payableApi: { getSummary: api.payable } }));
vi.mock('../api/payments', () => ({ paymentApi: { receivableSummary: api.receivable } }));
vi.mock('../api/payLater', () => ({ payLaterApi: { summary: api.payLater } }));
vi.mock('../api/printTasks', () => ({ printTaskApi: { countFailed: api.print } }));
vi.mock('../api/syncHealth', () => ({ syncHealthApi: { getSummary: api.sync } }));
vi.mock('../api/marketPrices', () => ({ marketPriceApi: { getUnreadAlerts: api.alerts } }));

function httpError(status?: number, code?: string) {
  const res = status ? { status, data: {}, statusText: '', headers: {}, config: { headers: new AxiosHeaders() } } : undefined;
  return new AxiosError('x', code, undefined, undefined, res);
}
const OK = { overdueCount: 0, dueTodayCount: 0, openCount: 0, overdueAmount: 0, openTotal: 0 };

beforeEach(() => {
  api.payable.mockResolvedValue({ data: OK });
  api.receivable.mockResolvedValue({ data: OK });
  api.payLater.mockResolvedValue({ data: { dueToday: 0, overdue: 0 } });
  api.print.mockResolvedValue({ data: { count: 0 } });
  api.sync.mockResolvedValue({ data: { todayStatus: 'OK', unresolvedAlertDays: 0 } });
  api.alerts.mockResolvedValue({ data: [] });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

function Harness() {
  const c = useDashboardChecks();
  if (!c.settled) return <p>骨架</p>;
  return <MemoryRouter><DashboardCheckRow failed={c.failed} recheck={c.recheck} onRetry={c.runRecheck} /><p>本体</p></MemoryRouter>;
}

describe('useDashboardChecks', () => {
  it('🔴 全部返るまで揃わない（半分だけ先に画かない）', async () => {
    let release: (v: unknown) => void = () => {};
    api.sync.mockReturnValue(new Promise(r => { release = r; }));
    const { result } = renderHook(() => useDashboardChecks());
    await act(async () => { await Promise.resolve(); });
    expect(result.current.settled).toBe(false);
    await act(async () => { release({ data: { todayStatus: 'OK', unresolvedAlertDays: 0 } }); });
    await waitFor(() => expect(result.current.settled).toBe(true));
  });

  it('🔴 404 と 403 は黙り、500 と断線は言う', async () => {
    api.payable.mockRejectedValue(httpError(404));
    api.receivable.mockRejectedValue(httpError(403));
    api.print.mockRejectedValue(httpError(500));
    api.sync.mockRejectedValue(httpError(undefined, 'ERR_NETWORK'));
    const { result } = renderHook(() => useDashboardChecks());
    await waitFor(() => expect(result.current.settled).toBe(true));
    expect(result.current.failed).toEqual(['printFailed', 'sync']);
  });

  it('🔴 答えない要求は 5 秒で打ち切り、骨架で止めない（宁可记错也不能挡营业）', async () => {
    vi.useFakeTimers();
    api.alerts.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useDashboardChecks());
    await act(async () => { await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS - 1); });
    expect(result.current.settled).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(result.current.settled).toBe(true);
    expect(result.current.failed).toEqual(['alerts']);
  });
});

describe('DashboardCheckRow', () => {
  it('失敗が無ければ何も描かない', async () => {
    render(<Harness />);
    await screen.findByText('本体');
    expect(screen.queryByTestId('dashboard-check-row')).toBeNull();
  });

  it('🔴 再確認で同じ場所が「問題なし」へ換わり、読み直すのは失敗した分だけ', async () => {
    api.print.mockRejectedValueOnce(httpError(500));
    render(<Harness />);
    const row = await screen.findByTestId('dashboard-check-failed');
    expect(row.textContent).toContain('打印');
    expect(api.payable).toHaveBeenCalledTimes(1);
    fireEvent.click(row.querySelector('button') as HTMLElement);
    await waitFor(() => expect(screen.queryByTestId('dashboard-check-failed')).toBeNull());
    await waitFor(() => expect(screen.getByTestId('dashboard-check-row').textContent).toContain('✓'));
    expect(api.print).toHaveBeenCalledTimes(2);
    expect(api.payable).toHaveBeenCalledTimes(1);
  });

  it('🔴 再確認で元伝票を失った債務が見つかれば「問題なし」と言わない', async () => {
    api.payable.mockRejectedValueOnce(httpError(500)).mockResolvedValueOnce({ data: { ...OK, detachedCount: 2 } });
    render(<Harness />);
    const first = await screen.findByTestId('dashboard-check-failed');
    fireEvent.click(first.querySelector('button') as HTMLElement);
    await waitFor(() => expect(api.payable).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId('dashboard-check-row').querySelectorAll('button')).toHaveLength(1));
    const row = screen.getByTestId('dashboard-check-row').textContent ?? '';
    expect(row).not.toContain('✓');
    expect(row).toContain('2');
  });

  it('🔴 再確認で期限前の売掛が見つかれば金額で言う', async () => {
    api.receivable.mockRejectedValueOnce(httpError(500)).mockResolvedValueOnce({ data: { ...OK, openTotal: 12000 } });
    render(<Harness />);
    const first = await screen.findByTestId('dashboard-check-failed');
    fireEvent.click(first.querySelector('button') as HTMLElement);
    await waitFor(() => expect(api.receivable).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByTestId('dashboard-check-row').querySelectorAll('button')).toHaveLength(1));
    const row = screen.getByTestId('dashboard-check-row').textContent ?? '';
    expect(row).not.toContain('✓');
    expect(row).toContain('12,000');
  });

  it('🔴 再確認で見つかった問題は件数と「開く」で言い、また失敗したら失敗のまま', async () => {
    api.payable.mockRejectedValueOnce(httpError(500)).mockResolvedValueOnce({ data: { ...OK, overdueCount: 2, openCount: 2 } });
    api.sync.mockRejectedValue(httpError(undefined, 'ERR_NETWORK'));
    render(<Harness />);
    const first = await screen.findByTestId('dashboard-check-failed');
    fireEvent.click(first.querySelector('button') as HTMLElement);
    await waitFor(() => expect(api.payable).toHaveBeenCalledTimes(2));
    const again = await screen.findByTestId('dashboard-check-failed');
    expect(again.textContent).toContain('同步');
    api.sync.mockResolvedValue({ data: { todayStatus: 'OK', unresolvedAlertDays: 0 } });
    fireEvent.click(again.querySelector('button') as HTMLElement);
    await waitFor(() => expect(screen.getByTestId('dashboard-check-row').querySelectorAll('button')).toHaveLength(1));
    expect(screen.getByTestId('dashboard-check-row').textContent).toContain('2');
  });
});
