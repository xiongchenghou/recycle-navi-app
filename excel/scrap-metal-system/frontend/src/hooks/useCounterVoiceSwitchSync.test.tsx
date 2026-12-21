// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import * as api from '../api/counterVoiceCues';
import { COUNTER_VOICE_SWITCH_IDLE_REFRESH_MS, COUNTER_VOICE_SWITCH_REFRESH_MS, useCounterVoiceSwitchSync } from './useCounterVoiceSwitchSync';
import { isCounterVoiceCueOn, resetCounterVoiceSwitchesForTest } from '../utils/counterVoiceSwitches';

beforeEach(() => { resetCounterVoiceSwitchesForTest(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); resetCounterVoiceSwitchesForTest(); });

describe('受付端末が音声案内の設定を拾う', () => {
  it('開いたときに拾い、受付が替わればまた拾う', async () => {
    const get = vi.spyOn(api, 'fetchAgentVoiceCues').mockResolvedValue({ disabled: ['p03'] });
    const { rerender } = renderHook(({ k }) => useCounterVoiceSwitchSync(k, true), { initialProps: { k: 's1' } });
    await waitFor(() => expect(isCounterVoiceCueOn('p03')).toBe(false));
    get.mockResolvedValue({ disabled: [] });
    rerender({ k: 's2' });
    await waitFor(() => expect(isCounterVoiceCueOn('p03')).toBe(true));
    expect(get).toHaveBeenCalledTimes(2);
  });

  it('🔴 取れなかったら前の値のまま（受付を止めない）', async () => {
    const get = vi.spyOn(api, 'fetchAgentVoiceCues').mockResolvedValueOnce({ disabled: ['p16'] });
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderHook(() => useCounterVoiceSwitchSync('s1', true));
    await waitFor(() => expect(isCounterVoiceCueOn('p16')).toBe(false));
    get.mockRejectedValue(new Error('offline'));
    await vi.advanceTimersByTimeAsync(COUNTER_VOICE_SWITCH_REFRESH_MS);
    expect(get).toHaveBeenCalledTimes(2);
    expect(isCounterVoiceCueOn('p16')).toBe(false);
  });

  it('🔴 大王 12-21: 待機中は間隔を空け、受付が始まればその場で拾って 30 秒ごとへ戻る', async () => {
    const get = vi.spyOn(api, 'fetchAgentVoiceCues').mockResolvedValue({ disabled: [] });
    vi.useFakeTimers();
    const { rerender } = renderHook(({ k }: { k: string | null }) => useCounterVoiceSwitchSync(k, true),
      { initialProps: { k: null as string | null } });
    expect(get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(COUNTER_VOICE_SWITCH_IDLE_REFRESH_MS - 1);
    expect(get).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(get).toHaveBeenCalledTimes(2);
    rerender({ k: 's1' });
    expect(get).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(COUNTER_VOICE_SWITCH_REFRESH_MS);
    expect(get).toHaveBeenCalledTimes(4);
  });

  it('資格が無ければ問い合わせない', () => {
    const get = vi.spyOn(api, 'fetchAgentVoiceCues').mockResolvedValue({ disabled: [] });
    renderHook(() => useCounterVoiceSwitchSync('s1', false));
    expect(get).not.toHaveBeenCalled();
  });
});
