// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLayoutStore } from '../stores/useLayoutStore';
import { CUES, resetCounterPageVoiceForTest, unlockCounterPageVoice } from '../utils/counterPageVoice';
import { resetCounterVoiceSwitchesForTest, setCounterVoiceDisabledCues } from '../utils/counterVoiceSwitches';
import { useCounterPageVoice } from './useCounterPageVoice';

const played: { src: string; volume: number }[] = [];
const made: CountingAudio[] = [];
class CountingAudio {
  volume = 1; currentTime = 0;
  constructor(public src: string) { made.push(this); }
  getAttribute(name: string) { return name === 'src' ? this.src : null; }
  play() { played.push({ src: this.src, volume: this.volume }); return Promise.resolve(); }
  pauses = 0;
  pause() { this.pauses += 1; }
}

beforeEach(() => {
  resetCounterPageVoiceForTest();
  resetCounterVoiceSwitchesForTest();
  played.length = 0;
  made.length = 0;
  vi.stubGlobal('Audio', CountingAudio);
  useLayoutStore.setState({ locale: 'ja-JP' });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('useCounterPageVoice — 錠の前に入った頁は、錠が外れた瞬間に言う（Codex 査読 #872）', () => {
  it('🔴 読み込み直した直後に途中の頁へ入っても、最初の一触でその頁の声が鳴る', () => {
    renderHook(() => useCounterPageVoice('p09', 'session-1'));
    expect(played).toEqual([]);
    act(() => { unlockCounterPageVoice(); });
    const audible = played.filter((p) => p.volume > 0);
    expect(audible.map((p) => p.src)).toEqual([CUES.p09.ja.url]);
  });

  it('錠が外れた後に入った頁は、入った瞬間に 1 回だけ', () => {
    act(() => { unlockCounterPageVoice(); });
    const { rerender } = renderHook(() => useCounterPageVoice('p10_phone', 'session-1'));
    rerender();
    expect(played.filter((p) => p.volume > 0).map((p) => p.src)).toEqual([CUES.p10_phone.ja.url]);
  });

  it('🔴 同じ客が確認頁を出たり入ったりしても、同じ声は 2 度言わない（10-17・p09 が 6 回鳴った）', () => {
    act(() => { unlockCounterPageVoice(); });
    const { rerender } = renderHook(({ cue }) => useCounterPageVoice(cue, 'session-1'),
      { initialProps: { cue: 'p09' as 'p09' | 'p11_phone' } });
    rerender({ cue: 'p11_phone' });
    rerender({ cue: 'p09' });
    rerender({ cue: 'p11_phone' });
    expect(played.filter((p) => p.volume > 0).map((p) => p.src)).toEqual([CUES.p09.ja.url, CUES.p11_phone.ja.url]);
  });
});

describe('飲み物の声（大王 2026-10-25「確定する」の瞬間・遅延なし・p17 を打ち切る）', () => {
  it('🔴 確定で p17 → p17_drink_cash へ変わったその描画で鳴る（時計を 1ms も進めない）・p17 を鳴らしていた同じ要素の音を差し替える', () => {
    vi.useFakeTimers();
    try {
      act(() => { unlockCounterPageVoice(); });
      const { rerender } = renderHook(({ cue }) => useCounterPageVoice(cue, 'session-1'),
        { initialProps: { cue: 'p17' as 'p17' | 'p17_drink_cash' } });
      const audible = () => played.filter((p) => p.volume > 0).map((p) => p.src);
      expect(audible()).toEqual([CUES.p17.ja.url]);
      const p17Element = made[made.length - 1];
      rerender({ cue: 'p17_drink_cash' });
      expect(audible()).toEqual([CUES.p17.ja.url, CUES.p17_drink_cash.ja.url]);
      // 打ち切り: p17 を鳴らしていた要素そのものが飲み物の音へ替わる（2 つ目の声が重ならない）
      expect(p17Element.src).toBe(CUES.p17_drink_cash.ja.url);
      expect(new Set(made.filter((a) => a.volume > 0)).size).toBe(1);
      // 遅らせて鳴らす計時は無い。残るのは「鳴り始めなければ拾い直す」見張り 1 本だけ（#1166・頁を離れれば取り消す）
      expect(vi.getTimerCount()).toBe(1);
      cleanup();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('P03 は頁を出たら黙る（大王 2026-10-26・「読み取る」を押したら声は止まる）', () => {
  type Cue = 'p03' | 'p04' | null;
  const mount = () => {
    act(() => { unlockCounterPageVoice(); });
    const r = renderHook(({ cue }: { cue: Cue }) => useCounterPageVoice(cue, 'session-1'), { initialProps: { cue: 'p03' as Cue } });
    const el = made[made.length - 1];
    expect(played.filter((p) => p.volume > 0).map((p) => p.src)).toEqual([CUES.p03.ja.url]);
    return { ...r, el };
  };

  it('🔴 次の頁（p04）の声が会社設定で切ってあっても、P03 の声を止める', () => {
    setCounterVoiceDisabledCues(['p04']);
    const { rerender, el } = mount();
    const before = el.pauses;
    rerender({ cue: 'p04' });
    expect(el.pauses).toBeGreaterThan(before);
    expect(played.filter((p) => p.volume > 0).map((p) => p.src)).toEqual([CUES.p03.ja.url]);
  });

  it('🔴 黙る頁（null）へ移っても止める', () => {
    const { rerender, el } = mount();
    const before = el.pauses;
    rerender({ cue: null });
    expect(el.pauses).toBeGreaterThan(before);
  });

  it('言語を切り替えただけでは頁を出ていない（言い済みの言語へ戻しても、いま鳴っている声を止めない）', () => {
    const { el } = mount();
    act(() => { useLayoutStore.setState({ locale: 'en-US' }); });
    expect(played.filter((p) => p.volume > 0).map((p) => p.src)).toEqual([CUES.p03.ja.url, CUES.p03.en.url]);
    const before = el.pauses;
    act(() => { useLayoutStore.setState({ locale: 'ja-JP' }); });
    expect(el.pauses).toBe(before);
  });

  it('同じ頁のまま描き直しても止めない', () => {
    const { rerender, el } = mount();
    const before = el.pauses;
    rerender({ cue: 'p03' });
    expect(el.pauses).toBe(before);
  });
});
