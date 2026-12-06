// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ fetchSlotStatus: vi.fn(), drawSlot: vi.fn() }));
vi.mock('../api/counterSlot', () => api);

import { useCounterWaitSlot } from './useCounterWaitSlot';

afterEach(() => { vi.clearAllMocks(); });

describe('useCounterWaitSlot（明細待ち頁で出すか）', () => {
  it('出す（まだ抽いていない）: 開いた時は抽かない', async () => {
    api.fetchSlotStatus.mockResolvedValue({ show: true, drawn: false });
    const { result } = renderHook(() => useCounterWaitSlot('s1', true));
    await waitFor(() => expect(result.current.show).toBe(true));
    expect(result.current.initial).toBeNull();
    expect(api.drawSlot).not.toHaveBeenCalled();
  });

  it('拉杆で抽く: 答えを機械の形で返す・OFF は null', async () => {
    api.fetchSlotStatus.mockResolvedValue({ show: true, drawn: false });
    api.drawSlot.mockResolvedValueOnce({ drawId: 3, tier: 'MID', result: 'COLA' })
      .mockResolvedValueOnce({ drawId: null, tier: 'OFF', result: null });
    const { result } = renderHook(() => useCounterWaitSlot('s1', true));
    await expect(result.current.draw()).resolves.toEqual({ tier: 'MID', result: 'COLA' });
    await expect(result.current.draw()).resolves.toBeNull();
    expect(api.drawSlot).toHaveBeenCalledWith('s1');
  });

  it('もう抽いてある（再読込）: 同じ答えを受け取って出す', async () => {
    api.fetchSlotStatus.mockResolvedValue({ show: true, drawn: true });
    api.drawSlot.mockResolvedValue({ drawId: 9, tier: 'OVER_100K', result: 'NONE' });
    const { result } = renderHook(() => useCounterWaitSlot('s1', true));
    await waitFor(() => expect(result.current.initial).toEqual({ tier: 'OVER_100K', result: 'NONE' }));
    expect(result.current.show).toBe(true);
  });

  it('🔴 来店記録は機械と同時に届く（出すと決まった時にはもう持っている＝あとから機械を動かさない）', async () => {
    api.fetchSlotStatus.mockResolvedValue({ show: true, drawn: false, visitRecord: { visitCount: 12, totalNetKg: 700, truckCount: 2, badges: [] } });
    const { result } = renderHook(() => useCounterWaitSlot('s1', true));
    expect(result.current.show).toBe(false);
    expect(result.current.record).toBeNull();
    await waitFor(() => expect(result.current.show).toBe(true));
    expect(result.current.record?.visits).toBe(12);
  });

  it('もう抽いてある（再読込）客も来店記録を機械と一緒に持っている', async () => {
    api.fetchSlotStatus.mockResolvedValue({ show: true, drawn: true, visitRecord: { visitCount: 12, totalNetKg: 700, truckCount: 2, badges: [] } });
    api.drawSlot.mockResolvedValue({ drawId: 9, tier: 'OVER_100K', result: 'NONE' });
    const { result } = renderHook(() => useCounterWaitSlot('s1', true));
    await waitFor(() => expect(result.current.show).toBe(true));
    expect(result.current.record?.visits).toBe(12);
  });

  it('来店記録が無い・読めない形でも機械は出す', async () => {
    api.fetchSlotStatus.mockResolvedValue({ show: true, drawn: false, visitRecord: { visitCount: 'x' } });
    const { result } = renderHook(() => useCounterWaitSlot('s1', true));
    await waitFor(() => expect(result.current.show).toBe(true));
    expect(result.current.record).toBeNull();
  });

  it('設定が閉・販売（show=false）は出さない', async () => {
    api.fetchSlotStatus.mockResolvedValue({ show: false, drawn: false });
    const { result } = renderHook(() => useCounterWaitSlot('s1', true));
    await waitFor(() => expect(api.fetchSlotStatus).toHaveBeenCalled());
    expect(result.current.show).toBe(false);
  });

  it('受付が取り消された・通信が落ちた（404・例外）は出さない（営業を止めない）', async () => {
    api.fetchSlotStatus.mockRejectedValue(Object.assign(new Error('gone'), { response: { status: 404 } }));
    const { result } = renderHook(() => useCounterWaitSlot('s1', true));
    await waitFor(() => expect(api.fetchSlotStatus).toHaveBeenCalled());
    expect(result.current.show).toBe(false);
  });

  it('明細待ちでない頁では聞かない', () => {
    const { result } = renderHook(() => useCounterWaitSlot('s1', false));
    expect(api.fetchSlotStatus).not.toHaveBeenCalled();
    expect(result.current.show).toBe(false);
  });

  it('次の客の受付には前の客の答えを持ち越さない', async () => {
    api.fetchSlotStatus.mockResolvedValueOnce({ show: true, drawn: false });
    const { result, rerender } = renderHook(({ id }) => useCounterWaitSlot(id, true), { initialProps: { id: 's1' } });
    await waitFor(() => expect(result.current.show).toBe(true));
    api.fetchSlotStatus.mockReturnValueOnce(new Promise(() => {}));   // 次の客はまだ答えが来ない
    rerender({ id: 's2' });
    expect(result.current.show).toBe(false);
  });
});
