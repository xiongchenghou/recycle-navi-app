// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';
import { resetCounterPageVoiceForTest, unlockCounterPageVoice } from '../utils/counterPageVoice';
import { resetCounterVoiceSwitchesForTest } from '../utils/counterVoiceSwitches';
import { resetCounterVoiceTelemetryForTest } from '../utils/counterVoiceTelemetry';
import { COUNTER_VOICE_LEAD_MS } from '../utils/counterVoiceBus';
import type { UxBatch } from '../utils/counterUxTracker';

const sent: UxBatch[] = [];
vi.mock('../api/counterUx', () => ({ sendUxEvents: async (batch: UxBatch) => { sent.push(batch); } }));

const { resetCounterUxForTest, useCounterUxFlusher, useCounterUxPage } = await import('./useCounterUx');
const { useCounterPageVoice } = await import('./useCounterPageVoice');

const made: FakeAudio[] = [];
class FakeAudio {
  volume = 1; currentTime = 0; muted = false;
  private readonly listeners = new Map<string, Array<() => void>>();
  constructor(public src: string) { made.push(this); }
  getAttribute(name: string) { return name === 'src' ? this.src : null; }
  play() { return Promise.resolve(); }
  pause() {}
  addEventListener(type: string, fn: () => void) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
  emit(type: string) { for (const fn of this.listeners.get(type) ?? []) fn(); }
}

/* 実物と同じ順で hook を呼ぶ（内側 = CounterFaces の ProfileFace・外側 = CounterTabletPage）。
   声の hook が統計の頁 hook より先に在ることが、この不具合の前提 */
function ProfileFace() {
  useCounterPageVoice('p10_check', 's1');
  useCounterUxPage('inner', 'p09', 's1');
  return null;
}
function Tablet({ face }: { face: 'profile' | 'sign' }) {
  useCounterUxFlusher(true);
  useCounterPageVoice(face === 'sign' ? 'p16' : null, 's1');
  useCounterUxPage('outer', face === 'sign' ? 'p16' : null, 's1');
  return face === 'profile' ? <ProfileFace /> : null;
}

const flushAll = () => new Promise(r => setTimeout(r, 0));
function hide() {
  Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(() => {
  resetCounterUxForTest();
  resetCounterVoiceTelemetryForTest();
  resetCounterPageVoiceForTest();
  resetCounterVoiceSwitchesForTest();
  sent.length = 0;
  made.length = 0;
  vi.stubGlobal('Audio', FakeAudio);
  useLayoutStore.setState({ locale: 'ja-JP' });
  Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('内側の頁から外側の頁へ移るとき、切られた声を統計から落とさない', () => {
  it('🔴 確認頁の声を署名頁の声が切ると、切られた 1 件が残る（本番 14 日で p10_check の start 269・ended 75・cut 4）', async () => {
    act(() => { unlockCounterPageVoice(); });
    const { rerender } = render(<Tablet face="profile" />);
    const el = made[0];
    act(() => { el.emit('playing'); });
    rerender(<Tablet face="sign" />);
    await flushAll();
    // 署名頁の声は開口前の間（0.3 秒）を置いてから鳴り始める（一度声が聞こえた後なので）
    await act(async () => { await new Promise(r => setTimeout(r, COUNTER_VOICE_LEAD_MS + 20)); });
    act(() => { el.emit('playing'); });
    hide();
    await flushAll();

    const voices = sent.flatMap(b => b.events).filter(e => e.type === 'VOICE').map(e => `${e.page}:${e.control}`);
    expect(voices).toEqual(['p09:p10_check.ja.start', 'p16:p10_check.ja.cut', 'p16:p16.ja.start']);
  });
});
