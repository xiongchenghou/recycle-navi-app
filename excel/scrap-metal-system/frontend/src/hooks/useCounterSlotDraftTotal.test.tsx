// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ putSlotDraftTotal: vi.fn() }));
vi.mock('../api/counterSlot', () => api);

import { SLOT_DRAFT_DEBOUNCE_MS, SLOT_DRAFT_RETRY_MS, useCounterSlotDraftTotal } from './useCounterSlotDraftTotal';

beforeEach(() => { vi.useFakeTimers(); api.putSlotDraftTotal.mockResolvedValue(true); });
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

type P = Parameters<typeof useCounterSlotDraftTotal>[0];
const base: P = { sessionId: 's1', pcTabKey: 'tab-1', totalYen: 0, active: true };
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

describe('useCounterSlotDraftTotal（PC が抽く前の合計を送る）', () => {
  it('打ち止まって 1 秒で最後の合計だけ送る・最初の 0 は送らない', async () => {
    const { rerender } = renderHook((p: P) => useCounterSlotDraftTotal(p), { initialProps: base });
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(api.putSlotDraftTotal).not.toHaveBeenCalled();
    rerender({ ...base, totalYen: 30_000 });
    act(() => { vi.advanceTimersByTime(500); });
    rerender({ ...base, totalYen: 70_000 });
    act(() => { vi.advanceTimersByTime(SLOT_DRAFT_DEBOUNCE_MS); });
    await flush();
    expect(api.putSlotDraftTotal).toHaveBeenCalledTimes(1);
    expect(api.putSlotDraftTotal).toHaveBeenCalledWith('s1', 'tab-1', 70_000);
    rerender({ ...base, totalYen: 70_000 });
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(api.putSlotDraftTotal).toHaveBeenCalledTimes(1);   // 同じ合計は送り直さない
  });

  it('通信で送れなければ合計が変わらなくても送り直す（確定後に引く客を 0 円にしない）', async () => {
    api.putSlotDraftTotal.mockRejectedValueOnce(new Error('network'));
    renderHook((p: P) => useCounterSlotDraftTotal(p), { initialProps: { ...base, totalYen: 120_000 } });
    act(() => { vi.advanceTimersByTime(SLOT_DRAFT_DEBOUNCE_MS); });
    await flush();
    expect(api.putSlotDraftTotal).toHaveBeenCalledTimes(1);
    act(() => { vi.advanceTimersByTime(SLOT_DRAFT_RETRY_MS); });
    await flush();
    act(() => { vi.advanceTimersByTime(SLOT_DRAFT_DEBOUNCE_MS); });
    await flush();
    expect(api.putSlotDraftTotal).toHaveBeenCalledTimes(2);
    expect(api.putSlotDraftTotal).toHaveBeenLastCalledWith('s1', 'tab-1', 120_000);
  });

  it('🔴 送り直しを待っている間に外れたら（タブを閉じた・テストの後片付け）、送り直しの定時器を残さない', async () => {
    // 残すと 5 秒後に外れた部品の setState が走る。CI では jsdom を畳んだ後に発火し「window is not defined」で全体が赤（2026-11）
    api.putSlotDraftTotal.mockRejectedValueOnce(new Error('network'));
    const { unmount } = renderHook((p: P) => useCounterSlotDraftTotal(p), { initialProps: { ...base, totalYen: 120_000 } });
    act(() => { vi.advanceTimersByTime(SLOT_DRAFT_DEBOUNCE_MS); });
    await flush();
    expect(vi.getTimerCount()).toBe(1);   // 陽性対照: 送り直しが予約されている
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('別のタブ（4xx）は送り直さない', async () => {
    api.putSlotDraftTotal.mockRejectedValueOnce({ response: { status: 409 } });
    renderHook((p: P) => useCounterSlotDraftTotal(p), { initialProps: { ...base, totalYen: 120_000 } });
    act(() => { vi.advanceTimersByTime(SLOT_DRAFT_DEBOUNCE_MS); });
    await flush();
    act(() => { vi.advanceTimersByTime(SLOT_DRAFT_RETRY_MS + SLOT_DRAFT_DEBOUNCE_MS); });
    await flush();
    expect(api.putSlotDraftTotal).toHaveBeenCalledTimes(1);
  });

  it('抽いた後（accepted:false）はその受付ではもう送らない', async () => {
    api.putSlotDraftTotal.mockResolvedValueOnce(false);
    const { rerender } = renderHook((p: P) => useCounterSlotDraftTotal(p), { initialProps: { ...base, totalYen: 8_000 } });
    act(() => { vi.advanceTimersByTime(SLOT_DRAFT_DEBOUNCE_MS); });
    await flush();
    rerender({ ...base, totalYen: 120_000 });
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(api.putSlotDraftTotal).toHaveBeenCalledTimes(1);
  });

  it('販売・受付の無いタブ（active=false）は送らない', () => {
    renderHook(() => useCounterSlotDraftTotal({ ...base, totalYen: 70_000, active: false }));
    renderHook(() => useCounterSlotDraftTotal({ ...base, totalYen: 70_000, sessionId: null }));
    act(() => { vi.advanceTimersByTime(5_000); });
    expect(api.putSlotDraftTotal).not.toHaveBeenCalled();
  });

  it('送れなかったら次の変化で送り直す（開単を止めない）', async () => {
    api.putSlotDraftTotal.mockRejectedValueOnce(new Error('offline'));
    const { rerender } = renderHook((p: P) => useCounterSlotDraftTotal(p), { initialProps: { ...base, totalYen: 9_000 } });
    act(() => { vi.advanceTimersByTime(SLOT_DRAFT_DEBOUNCE_MS); });
    await flush();
    rerender({ ...base, totalYen: 9_500 });
    act(() => { vi.advanceTimersByTime(SLOT_DRAFT_DEBOUNCE_MS); });
    await flush();
    expect(api.putSlotDraftTotal).toHaveBeenLastCalledWith('s1', 'tab-1', 9_500);
  });

  it('返事を待つ間に合計が戻ったら（全部消して 0）、返事の後に今の合計を送り直す', async () => {
    let resolve!: (v: boolean) => void;
    api.putSlotDraftTotal.mockImplementationOnce(() => new Promise<boolean>((r) => { resolve = r; }));
    const { rerender } = renderHook((p: P) => useCounterSlotDraftTotal(p), { initialProps: { ...base, totalYen: 70_000 } });
    act(() => { vi.advanceTimersByTime(SLOT_DRAFT_DEBOUNCE_MS); });
    expect(api.putSlotDraftTotal).toHaveBeenCalledTimes(1);
    rerender({ ...base, totalYen: 0 });
    act(() => { vi.advanceTimersByTime(5_000); });
    await act(async () => { resolve(true); await Promise.resolve(); });
    act(() => { vi.advanceTimersByTime(SLOT_DRAFT_DEBOUNCE_MS); });
    await flush();
    expect(api.putSlotDraftTotal).toHaveBeenLastCalledWith('s1', 'tab-1', 0);
  });
});
