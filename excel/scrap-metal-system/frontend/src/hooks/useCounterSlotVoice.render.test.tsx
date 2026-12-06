// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const voice = vi.hoisted(() => ({ play: vi.fn(), stop: vi.fn() }));
vi.mock('../utils/counterSlotVoice', async (original) => ({
  ...await original<object>(), playCounterSlotCue: voice.play, stopCounterSlotCue: voice.stop,
}));

import { useCounterSlotVoice } from './useCounterSlotVoice';
import { emitSlotCue, SLOT_CUE_EVENT } from '../utils/counterSlot';
import { useLayoutStore } from '../stores/useLayoutStore';

beforeEach(() => { vi.clearAllMocks(); useLayoutStore.getState().setLocale('ja-JP'); });
afterEach(cleanup);

describe('useCounterSlotVoice', () => {
  it('🔴 知らされた句を画面の言語で鳴らす（日本語以外は英語）', () => {
    renderHook(() => useCounterSlotVoice(true, 's1'));
    emitSlotCue('slot_start');
    expect(voice.play).toHaveBeenLastCalledWith('slot_start', 'ja');
    useLayoutStore.getState().setLocale('zh-CN');
    cleanup();
    renderHook(() => useCounterSlotVoice(true, 's1'));
    emitSlotCue('slot_reach');
    expect(voice.play).toHaveBeenLastCalledWith('slot_reach', 'en');
  });

  it('知らない句は鳴らさない', () => {
    renderHook(() => useCounterSlotVoice(true, 's1'));
    window.dispatchEvent(new CustomEvent(SLOT_CUE_EVENT, { detail: { cue: 'p17' } }));
    expect(voice.play).not.toHaveBeenCalled();
  });

  it('🔴 機械が外れた・受付が替わった・頁を離れたら止める', () => {
    const { rerender, unmount } = renderHook(({ on, id }) => useCounterSlotVoice(on, id), { initialProps: { on: true, id: 's1' as string | null } });
    expect(voice.stop).not.toHaveBeenCalled();
    rerender({ on: false, id: 's1' });
    expect(voice.stop).toHaveBeenCalledTimes(1);
    rerender({ on: false, id: 's2' });
    expect(voice.stop).toHaveBeenCalledTimes(2);
    unmount();
    expect(voice.stop).toHaveBeenCalledTimes(3);
  });

  it('離れた後は鳴らさない（耳を外す）', () => {
    const { unmount } = renderHook(() => useCounterSlotVoice(true, 's1'));
    unmount();
    emitSlotCue('slot_start');
    expect(voice.play).not.toHaveBeenCalled();
  });
});
