// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const ux = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock('../../hooks/useCounterUx', () => ({ trackCounterUx: ux.track }));
import { CounterSlotLive } from './CounterSlotMachine';
import { markSlotPlayed, resetSlotPlayedForTest, type SlotResult, type SlotTier } from '../../utils/counterSlot';
import { resetCounterSlotSfxForTest } from '../../utils/counterSlotSfx';

/**
 * 配線（11-02）: 触った瞬間に抽き、答えが来たら回す。抽けなければ待ちの顔のまま・OFF なら外す。
 * 🔴 実機の iPad では見ていない —— ここが守るのは「いつ抽くか・何を見せるか」だけ。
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

type Answer = { tier: SlotTier; result: SlotResult } | null;
const root = () => screen.getByTestId('counter-slot');
/** 約束の解決を流す（偽の時計のまま） */
const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

describe('CounterSlotLive', () => {
  it('🔴 統計: 画面に出た瞬間に slot-shown、外れたら slot-hidden と出ていた長さ（描かれていなければ何も送らない）', () => {
    ux.track.mockClear();
    expect(ux.track).not.toHaveBeenCalled();
    const { unmount } = render(<CounterSlotLive sessionId="ux1" initial={null} draw={vi.fn()} />);
    expect(ux.track.mock.calls).toEqual([['TAP', 'slot-shown']]);
    act(() => { vi.advanceTimersByTime(7_000); });
    unmount();
    expect(ux.track.mock.calls).toEqual([['TAP', 'slot-shown'], ['TAP', 'slot-hidden', 7_000]]);
  });

  it('描いただけでは抽かない。触った瞬間に 1 回だけ抽き、答えのまま回る', async () => {
    const draw = vi.fn<() => Promise<Answer>>().mockResolvedValue({ tier: 'MID', result: 'COLA' });
    render(<CounterSlotLive sessionId="s1" initial={null} draw={draw} />);
    expect(draw).not.toHaveBeenCalled();
    expect(root().getAttribute('data-phase')).toBe('ready');
    act(() => { fireEvent.click(root()); fireEvent.click(root()); });   // 連打しても 1 回
    expect(draw).toHaveBeenCalledTimes(1);
    await flush();
    expect(root().getAttribute('data-phase')).toBe('spinning');           // もう一度触らせない
    act(() => { vi.advanceTimersByTime(9_000); });
    expect(root().getAttribute('data-phase')).toBe('done');
    expect(root().getAttribute('data-result')).toBe('COLA');
    expect(root().textContent).toContain('Winner! One more cola');
  });

  it('10 万以上の外れは「特典のお飲み物をお選びください」（#1244）', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.9);
    const draw = vi.fn<() => Promise<Answer>>().mockResolvedValue({ tier: 'OVER_100K', result: 'NONE' });
    render(<CounterSlotLive sessionId="s2" initial={null} draw={draw} />);
    act(() => { fireEvent.click(root()); });
    await flush();
    act(() => { vi.advanceTimersByTime(9_000); });
    expect(root().getAttribute('data-result')).toBe('NONE');
    expect(root().textContent).toContain('Too bad!');
    expect(root().textContent).toContain('Please choose your special drink');
  });

  it('5,000 未満の外れ', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0.9);
    const draw = vi.fn<() => Promise<Answer>>().mockResolvedValue({ tier: 'UNDER_5K', result: 'NONE' });
    render(<CounterSlotLive sessionId="s3" initial={null} draw={draw} />);
    act(() => { fireEvent.click(root()); });
    await flush();
    act(() => { vi.advanceTimersByTime(9_000); });
    expect(root().getAttribute('data-phase')).toBe('done');
    expect(root().getAttribute('data-result')).toBe('NONE');
  });

  it('抽けなかった（通信・受付の終了）は待ちの顔のまま。もう一度触れば抽き直す', async () => {
    const draw = vi.fn<() => Promise<Answer>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ tier: 'UNDER_5K', result: 'NORMAL' });
    render(<CounterSlotLive sessionId="s4" initial={null} draw={draw} />);
    act(() => { fireEvent.click(root()); });
    await flush();
    expect(root().getAttribute('data-phase')).toBe('ready');
    act(() => { fireEvent.click(root()); });
    await flush();
    expect(draw).toHaveBeenCalledTimes(2);
    expect(root().getAttribute('data-phase')).toBe('spinning');
  });

  it('OFF（設定が閉じられた）は機械ごと外してもらう', async () => {
    const onUnavailable = vi.fn();
    const draw = vi.fn<() => Promise<Answer>>().mockResolvedValue(null);
    render(<CounterSlotLive sessionId="s5" initial={null} draw={draw} onUnavailable={onUnavailable} />);
    act(() => { fireEvent.click(root()); });
    await flush();
    expect(onUnavailable).toHaveBeenCalledTimes(1);
  });

  it('もう抽いてある受付（再読込）: 抽き直さず、遊んだ後なら結果の顔', () => {
    markSlotPlayed('s6');
    const draw = vi.fn<() => Promise<Answer>>();
    render(<CounterSlotLive sessionId="s6" initial={{ tier: 'MID', result: 'COLA' }} draw={draw} />);
    expect(draw).not.toHaveBeenCalled();
    expect(root().getAttribute('data-phase')).toBe('done');
    expect(root().getAttribute('data-result')).toBe('COLA');
  });

  it('抽いた後に遊んでいない（拉杆の直後に再読込）は、触れば同じ答えで回る', () => {
    const draw = vi.fn<() => Promise<Answer>>();
    render(<CounterSlotLive sessionId="s7" initial={{ tier: 'UNDER_5K', result: 'NORMAL' }} draw={draw} />);
    expect(root().getAttribute('data-phase')).toBe('ready');
    act(() => { fireEvent.click(root()); });
    expect(draw).not.toHaveBeenCalled();
    expect(root().getAttribute('data-phase')).toBe('spinning');
  });

  it('抽く前の機械は「もう遊んだ」の顔にしない（仮の外れを見せない）', () => {
    markSlotPlayed('s8');
    render(<CounterSlotLive sessionId="s8" initial={null} draw={vi.fn<() => Promise<Answer>>()} />);
    expect(root().getAttribute('data-phase')).toBe('ready');
  });

  it('StrictMode（開発）でも拉杆の後に回り切って結果まで行く（仮の外し付けで止まらない）', async () => {
    const draw = vi.fn<() => Promise<Answer>>().mockResolvedValue({ tier: 'MID', result: 'COLA' });
    render(<StrictMode><CounterSlotLive sessionId="s9" initial={null} draw={draw} /></StrictMode>);
    act(() => { fireEvent.click(root()); });
    await flush();
    expect(root().getAttribute('data-phase')).toBe('spinning');
    act(() => { vi.advanceTimersByTime(9_000); });
    expect(root().getAttribute('data-phase')).toBe('done');
    expect(root().getAttribute('data-result')).toBe('COLA');
  });
});
