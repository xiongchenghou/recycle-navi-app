// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CounterSlotMachine } from './CounterSlotMachine';
import { resetSlotPlayedForTest, type SlotCue } from '../../utils/counterSlot';
import { resetCounterSlotSfxForTest, slotSfx } from '../../utils/counterSlotSfx';

/**
 * 明細待ちスロット（試玩頁 v5）を描いて回す。時刻は偽の時計で進める。
 * 🔴 実機の iPad では見ても聴いてもいない —— ここが守るのは「句の順と時刻・1 回きり・途中で外せる」だけ。
 */
beforeEach(() => {
  vi.useFakeTimers();
  let now = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => setTimeout(() => { now += 16; cb(now); }, 16) as unknown as number);
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(() => Promise.resolve());
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetSlotPlayedForTest();
  resetCounterSlotSfxForTest();
});

function spin(props: Partial<Parameters<typeof CounterSlotMachine>[0]> = {}) {
  const cues: { cue: SlotCue; at: number }[] = [];
  const t0 = Date.now();
  const view = render(
    <CounterSlotMachine sessionId="s1" tier="UNDER_5K" result="NONE"
      onCue={(cue) => cues.push({ cue, at: Date.now() - t0 })} {...props} />,
  );
  return { cues, view, root: screen.getByTestId('counter-slot') };
}

describe('CounterSlotMachine', () => {
  it('触るまでは止まっている（静止図・スタート／画面にタッチ）', () => {
    const { root, cues } = spin();
    expect(root.getAttribute('data-phase')).toBe('ready');
    expect(root.textContent).toContain('Touch the screen');
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(cues).toEqual([]);
  });

  it('コーラ: 拉杆→リーチ→当たりの声は第 3 列が止まって 0.8 秒後', () => {
    const lever = vi.spyOn(slotSfx, 'lever');
    const win = vi.spyOn(slotSfx, 'win');
    const { root, cues } = spin({ tier: 'MID', result: 'COLA' });
    act(() => { fireEvent.click(root); });
    act(() => { vi.advanceTimersByTime(5100); });
    expect(root.querySelector('.counter-slot-glow-win')).not.toBeNull();   // 当たりで灯りが点滅
    act(() => { vi.advanceTimersByTime(2900); });
    expect(root.querySelector('.counter-slot-glow-win')).toBeNull();        // 静止図へ戻ると消える
    expect(lever).toHaveBeenCalledTimes(1);
    expect(win).toHaveBeenCalledTimes(1);
    expect(cues.map((c) => c.cue)).toEqual(['slot_reach', 'slot_cola_over']);
    expect(cues.map((c) => c.at)).toEqual([2450, 5850]);
    expect(root.getAttribute('data-phase')).toBe('done');
    expect(root.getAttribute('data-result')).toBe('COLA');
    expect(root.getAttribute('data-targets')).toBe('cola,cola,cola');
    expect(root.textContent).toContain('Winner! One more cola');
  });

  it('外れ（リーチ無し）は 0.5 秒後に外れの声・当たりの曲は鳴らさない', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.9);
    const win = vi.spyOn(slotSfx, 'win');
    const miss = vi.spyOn(slotSfx, 'miss');
    const { root, cues } = spin();
    act(() => { fireEvent.click(root); });
    act(() => { vi.advanceTimersByTime(8000); });
    expect(cues).toEqual([{ cue: 'slot_miss_under', at: 3550 }]);
    expect(win).not.toHaveBeenCalled();
    expect(miss).toHaveBeenCalledTimes(1);
    expect(root.textContent).toContain('So close!');
  });

  it('外れのリーチは第 3 列に金の枠を出し、止まれば消す', () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.1);
    const { root } = spin();
    act(() => { fireEvent.click(root); });
    act(() => { vi.advanceTimersByTime(2500); });
    expect(root.querySelector('[data-col="2"]')?.getAttribute('data-reach')).toBe('yes');
    expect(root.textContent).toContain('REACH!');
    act(() => { vi.advanceTimersByTime(3000); });
    expect(root.querySelector('[data-col="2"]')?.getAttribute('data-reach')).toBeNull();
  });

  it('1 来店 1 回: 二度押しても回り直さない・描き直しても結果のまま', () => {
    const { root, cues, view } = spin({ result: 'NORMAL' });
    act(() => { fireEvent.click(root); });
    act(() => { fireEvent.click(root); });
    act(() => { vi.advanceTimersByTime(8000); });
    expect(cues.filter((c) => c.cue === 'slot_normal')).toHaveLength(1);
    view.unmount();
    const again = spin({ result: 'NORMAL' });
    expect(again.root.getAttribute('data-phase')).toBe('done');
    act(() => { fireEvent.click(again.root); });
    act(() => { vi.advanceTimersByTime(8000); });
    expect(again.cues).toEqual([]);
  });

  it('明細が届いて外されたら、回っている途中でも全部止める（声も効果音も後から出ない）', () => {
    const stopAll = vi.spyOn(slotSfx, 'stopAll');
    const { root, cues, view } = spin({ result: 'COLA' });
    act(() => { fireEvent.click(root); });
    act(() => { vi.advanceTimersByTime(3000); });
    expect(cues.map((c) => c.cue)).toEqual(['slot_reach']);
    view.unmount();
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(cues.map((c) => c.cue)).toEqual(['slot_reach']);
    expect(stopAll).toHaveBeenCalled();
  });

  it('動画が読めない端末は静止図のまま回る', () => {
    const { root, cues } = spin({ result: 'COLA' });
    const video = root.querySelector('video')!;
    act(() => { fireEvent.error(video); });
    expect(root.querySelector('video')).toBeNull();
    act(() => { fireEvent.click(root); });
    act(() => { vi.advanceTimersByTime(8000); });
    expect(cues.at(-1)?.cue).toBe('slot_cola_under');
  });

  it('効果音は句ごとに同開同関: リーチの句を切ればリーチ音だけ鳴らない', () => {
    const reachOn = vi.spyOn(slotSfx, 'reachOn');
    const lever = vi.spyOn(slotSfx, 'lever');
    const win = vi.spyOn(slotSfx, 'win');
    const { root } = spin({ tier: 'MID', result: 'COLA', cueOn: (c) => c !== 'slot_reach' });
    act(() => { fireEvent.click(root); });
    act(() => { vi.advanceTimersByTime(8000); });
    expect(reachOn).not.toHaveBeenCalled();
    expect(lever).toHaveBeenCalledTimes(1);
    expect(win).toHaveBeenCalledTimes(1);
  });

  it('開始の句を切れば拉杆・咔嗒・ダンも鳴らない（滾輪は回る）', () => {
    const lever = vi.spyOn(slotSfx, 'lever');
    const tick = vi.spyOn(slotSfx, 'tick');
    const stop = vi.spyOn(slotSfx, 'stop');
    const miss = vi.spyOn(slotSfx, 'miss');
    vi.spyOn(Math, 'random').mockReturnValue(0.9);
    const { root } = spin({ cueOn: (c) => c !== 'slot_start' });
    act(() => { fireEvent.click(root); });
    act(() => { vi.advanceTimersByTime(8000); });
    expect(root.getAttribute('data-phase')).toBe('done');
    expect([lever, tick, stop].map((f) => f.mock.calls.length)).toEqual([0, 0, 0]);
    expect(miss).toHaveBeenCalledTimes(1);
  });

  it('Enter でも回せる', () => {
    const { root, cues } = spin();
    act(() => { fireEvent.keyDown(root, { key: 'Enter' }); });
    act(() => { vi.advanceTimersByTime(6000); });
    expect(cues.length).toBeGreaterThan(0);
  });
});
