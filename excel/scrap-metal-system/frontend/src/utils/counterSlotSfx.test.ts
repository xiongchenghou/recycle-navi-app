// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { counterSlotSfxOn, resetCounterSlotSfxForTest, setCounterSlotSfxOn, slotSfx, unlockCounterSlotSfx } from './counterSlotSfx';

/** 鳴らした音の数だけ数える偽 AudioContext */
class FakeCtx {
  static made = 0;
  state = 'suspended';
  currentTime = 0;
  sampleRate = 8000;
  destination = {};
  started = 0;
  stopped = 0;
  stopAt: number[] = [];
  resume = vi.fn(() => { this.state = 'running'; return Promise.resolve(); });
  close = vi.fn(() => Promise.resolve());
  constructor() { FakeCtx.made++; FakeCtx.onMade?.(this); }
  static onMade: ((c: FakeCtx) => void) | null = null;
  private param() { return { value: 0, setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn(), setTargetAtTime: vi.fn() }; }
  private node() { return { connect: vi.fn() }; }
  createGain() { return { ...this.node(), gain: this.param() }; }
  createOscillator() {
    return { ...this.node(), type: 'sine', frequency: this.param(), start: () => { this.started++; }, stop: (when?: number) => { this.stopped++; this.stopAt.push(when ?? 0); } };
  }
  createBuffer(_c: number, n: number) { const d = new Float32Array(n); return { getChannelData: () => d }; }
  createBufferSource() { return { ...this.node(), buffer: null, start: () => { this.started++; }, stop: (when?: number) => { this.stopped++; this.stopAt.push(when ?? 0); } }; }
  createBiquadFilter() { return { ...this.node(), type: 'lowpass', frequency: this.param() }; }
}

let last: FakeCtx | null = null;
beforeEach(() => {
  FakeCtx.made = 0;
  last = null;
  FakeCtx.onMade = (c) => { last = c; };
  vi.stubGlobal('AudioContext', FakeCtx);
});
afterEach(() => {
  resetCounterSlotSfxForTest();
  vi.unstubAllGlobals();
});

describe('counterSlotSfx', () => {
  it('一触で AudioContext を作って resume する（iOS の錠・裁定 136）', () => {
    unlockCounterSlotSfx();
    expect(FakeCtx.made).toBe(1);
    expect(last?.resume).toHaveBeenCalledTimes(1);
    unlockCounterSlotSfx();
    expect(FakeCtx.made).toBe(1);
  });

  it('5 つの効果音がそれぞれ鳴る', () => {
    unlockCounterSlotSfx();
    const n = () => last!.started;
    let before = n(); slotSfx.lever(); expect(n() - before).toBe(9);   // 棘輪 7＋ガコン 2
    before = n(); slotSfx.tick(); expect(n() - before).toBe(1);
    before = n(); slotSfx.stop(); expect(n() - before).toBe(2);
    before = n(); slotSfx.win(); expect(n() - before).toBe(7);
    before = n(); slotSfx.miss(); expect(n() - before).toBe(2);
  });

  it('リーチの持続音は 1 本だけ・止めれば止まる', () => {
    unlockCounterSlotSfx();
    slotSfx.reachOn();
    slotSfx.reachOn();
    expect(last!.started).toBe(2);   // 発振器と揺れの 2 つ
    slotSfx.reachOff();
    expect(last!.stopped).toBe(2);
    slotSfx.reachOff();
    expect(last!.stopped).toBe(2);
  });

  it('外したら排程済みの当たりの曲・拉杆の音も今すぐ止める（Codex #1232）', () => {
    unlockCounterSlotSfx();
    slotSfx.lever();   // 音源 9
    slotSfx.win();     // 音源 7（先の時刻まで積む）
    slotSfx.reachOn();
    last!.currentTime = 5;
    slotSfx.stopAll();
    expect(last!.stopAt.filter((w) => w === 5)).toHaveLength(16);
    expect(last!.stopAt.filter((w) => w === 5.3)).toHaveLength(2);   // リーチの 2 本
    slotSfx.stopAll();
    expect(last!.stopAt.filter((w) => w === 5)).toHaveLength(16);   // 二度目は何もしない
  });

  it('🔴 静音へ切り替えた瞬間、もう排程された音も止める（当たりの小曲を途中で黙らせる・大王 2026-11-06）', () => {
    unlockCounterSlotSfx();
    slotSfx.win();
    const started = last!.started;
    expect(started).toBeGreaterThan(0); // 母数
    expect(last!.stopAt.filter(t => t === 0).length).toBe(0);
    setCounterSlotSfxOn(false);
    expect(last!.stopAt.filter(t => t === 0).length).toBe(started);
  });

  it('門を切ると何も鳴らさない・切った瞬間にリーチも止める', () => {
    unlockCounterSlotSfx();
    slotSfx.reachOn();
    setCounterSlotSfxOn(false);
    expect(counterSlotSfxOn()).toBe(false);
    expect(last!.stopped).toBe(2);
    const before = last!.started;
    slotSfx.lever(); slotSfx.tick(); slotSfx.stop(); slotSfx.reachOn(); slotSfx.win(); slotSfx.miss();
    expect(last!.started).toBe(before);
  });

  it('AudioContext が無い端末でも投げない（滾輪は回る）', () => {
    vi.stubGlobal('AudioContext', undefined);
    expect(() => { unlockCounterSlotSfx(); slotSfx.lever(); slotSfx.reachOn(); slotSfx.reachOff(); slotSfx.win(); }).not.toThrow();
  });

  it('作るのに失敗しても投げない', () => {
    vi.stubGlobal('AudioContext', class { constructor() { throw new Error('denied'); } });
    expect(() => { unlockCounterSlotSfx(); slotSfx.miss(); }).not.toThrow();
  });
});
