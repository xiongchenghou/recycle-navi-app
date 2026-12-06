// @vitest-environment jsdom
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../api/counter', () => ({
  listCounterShifts: vi.fn().mockResolvedValue([]),
  getCounterDeviceState: vi.fn(),
}));

import { listCounterShifts } from '../../api/counter';
import { useAuthStore } from '../../stores/useAuthStore';
import { __resetCounterDeviceDriverForTest } from '../../stores/useCounterDeviceStore';
import CounterDeviceDriver from './CounterDeviceDriver';

beforeEach(() => {
  vi.clearAllMocks();
  __resetCounterDeviceDriverForTest();
  useAuthStore.setState({ isAuthenticated: false });
});

afterEach(() => {
  cleanup();
  window.history.pushState({}, '', '/');
  __resetCounterDeviceDriverForTest();
  vi.useRealTimers();
});

describe('PC の受付輪詢は操作員のログイン後だけ開始する', () => {
  it('未ログインの iPad は JWT 必須の回一覧を取得しない', async () => {
    vi.useFakeTimers();
    render(<CounterDeviceDriver />);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(listCounterShifts).not.toHaveBeenCalled();
  });

  it('/counter の iPad に古い操作員 JWT が残っていても回一覧を取らない（本番で 10 秒ごとに 401 が 67,709 回）', async () => {
    vi.useFakeTimers();
    window.history.pushState({}, '', '/counter');
    useAuthStore.setState({ isAuthenticated: true });
    render(<CounterDeviceDriver />);
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(listCounterShifts).not.toHaveBeenCalled();
  });

  it('/counter-screen（PC の別窓）は操作員の画面なので今までどおり取る', async () => {
    window.history.pushState({}, '', '/counter-screen');
    useAuthStore.setState({ isAuthenticated: true });
    render(<CounterDeviceDriver />);
    await waitFor(() => expect(listCounterShifts).toHaveBeenCalledTimes(1));
  });

  it('ログイン後に開始し、通常の再描画で輪詢を張り直さない', async () => {
    const view = render(<CounterDeviceDriver />);
    act(() => { useAuthStore.setState({ isAuthenticated: true }); });
    await waitFor(() => expect(listCounterShifts).toHaveBeenCalledTimes(1));
    view.rerender(<CounterDeviceDriver />);
    expect(listCounterShifts).toHaveBeenCalledTimes(1);
  });

  it('ログアウト後は停止し、再ログインすると再開する', async () => {
    vi.useFakeTimers();
    useAuthStore.setState({ isAuthenticated: true });
    render(<CounterDeviceDriver />);
    await act(async () => { await Promise.resolve(); });
    expect(listCounterShifts).toHaveBeenCalledTimes(1);
    act(() => { useAuthStore.setState({ isAuthenticated: false }); });
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(listCounterShifts).toHaveBeenCalledTimes(1);
    act(() => { useAuthStore.setState({ isAuthenticated: true }); });
    await act(async () => { await Promise.resolve(); });
    expect(listCounterShifts).toHaveBeenCalledTimes(2);
  });
});
