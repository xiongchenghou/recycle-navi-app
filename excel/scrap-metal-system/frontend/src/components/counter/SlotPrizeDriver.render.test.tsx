// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ fetchSlotPending: vi.fn(), markSlotHanded: vi.fn() }));
vi.mock('../../api/counterSlot', () => api);

import SlotPrizeDriver, { SLOT_PENDING_POLL_MS } from './SlotPrizeDriver';
import { useAuthStore } from '../../stores/useAuthStore';
import { useCounterDeviceStore } from '../../stores/useCounterDeviceStore';

const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

beforeEach(() => {
  vi.useFakeTimers();
  useAuthStore.setState({ isAuthenticated: true });
  useCounterDeviceStore.setState({ liveOpen: true, testOpen: false, slotOn: true });
  api.markSlotHanded.mockResolvedValue(undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  useAuthStore.setState({ isAuthenticated: false });
  useCounterDeviceStore.setState({ liveOpen: null, testOpen: false, slotOn: null });
});

describe('SlotPrizeDriver（PC 右上の当たり）', () => {
  it('今日まだ渡していない当たりを出し、「渡した」でその行だけ消す', async () => {
    api.fetchSlotPending.mockResolvedValue([
      { drawId: 1, sessionId: 'a', customerName: '山田', result: 'COLA', tier: 'MID', testMode: false },
      { drawId: 2, sessionId: 'b', plateNo: '1234', result: 'NORMAL', tier: 'UNDER_5K', testMode: false },
    ]);
    render(<SlotPrizeDriver />);
    await flush();
    const rows = screen.getAllByTestId('slot-prize-row');
    expect(rows).toHaveLength(2);
    expect(rows[0].getAttribute('data-gold')).toBe('yes');
    expect(rows[1].textContent).toContain('1234');
    api.fetchSlotPending.mockResolvedValue([
      { drawId: 2, sessionId: 'b', plateNo: '1234', result: 'NORMAL', tier: 'UNDER_5K', testMode: false },
    ]);
    act(() => { fireEvent.click(rows[0].querySelector('button')!); });
    expect(api.markSlotHanded).toHaveBeenCalledWith(1);
    expect(screen.getAllByTestId('slot-prize-row')).toHaveLength(1);
  });

  it('読み直しで新しい当たりが出る', async () => {
    api.fetchSlotPending.mockResolvedValueOnce([]);
    render(<SlotPrizeDriver />);
    await flush();
    expect(screen.queryByTestId('slot-prize-row')).toBeNull();
    api.fetchSlotPending.mockResolvedValueOnce([{ drawId: 5, sessionId: 'c', customerName: '佐藤', result: 'COLA', tier: 'OVER_100K', testMode: false }]);
    act(() => { vi.advanceTimersByTime(SLOT_PENDING_POLL_MS); });
    await flush();
    expect(screen.getAllByTestId('slot-prize-row')).toHaveLength(1);
  });

  it('受付の回が開いていない PC は聞かない', async () => {
    useCounterDeviceStore.setState({ liveOpen: false, testOpen: false });
    render(<SlotPrizeDriver />);
    await flush();
    act(() => { vi.advanceTimersByTime(SLOT_PENDING_POLL_MS * 3); });
    expect(api.fetchSlotPending).not.toHaveBeenCalled();
  });

  // 裁定 243（11-08 当面全停）: 切れている間に 5 秒ごとの問いを全 PC から打たない（審計 05-polling P3-1）
  it('🔴 スロットの開関が切れている間は、5 秒たっても一度も聞かない', async () => {
    useCounterDeviceStore.setState({ liveOpen: true, testOpen: false, slotOn: false });
    api.fetchSlotPending.mockResolvedValue([]);
    render(<SlotPrizeDriver />);
    await flush();
    act(() => { vi.advanceTimersByTime(SLOT_PENDING_POLL_MS); });
    await flush();
    expect(api.fetchSlotPending).not.toHaveBeenCalled();
  });

  it('🔴 管理者が開関を入れたら（次の「今日の受付」の問いで分かる）聞き始め、切ったら止まる', async () => {
    useCounterDeviceStore.setState({ liveOpen: true, testOpen: false, slotOn: false });
    api.fetchSlotPending.mockResolvedValue([{ drawId: 9, sessionId: 'z', customerName: '鈴木', result: 'NORMAL', tier: 'MID', testMode: false }]);
    render(<SlotPrizeDriver />);
    await flush();
    act(() => { useCounterDeviceStore.setState({ slotOn: true }); });
    await flush();
    expect(api.fetchSlotPending).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId('slot-prize-row')).toHaveLength(1);
    act(() => { useCounterDeviceStore.setState({ slotOn: false }); });
    await flush();
    act(() => { vi.advanceTimersByTime(SLOT_PENDING_POLL_MS * 3); });
    await flush();
    expect(api.fetchSlotPending, '切ったら止まる').toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId('slot-prize-row'), '切る前に出ていた当たりは渡すまで残す（渡し忘れを黙って消さない）').toHaveLength(1);
  });

  it('開関がまだ判らない（古い後端・読めない）間は今までどおり聞く', async () => {
    useCounterDeviceStore.setState({ liveOpen: true, testOpen: false, slotOn: null });
    api.fetchSlotPending.mockResolvedValue([]);
    render(<SlotPrizeDriver />);
    await flush();
    expect(api.fetchSlotPending).toHaveBeenCalledTimes(1);
  });
});
