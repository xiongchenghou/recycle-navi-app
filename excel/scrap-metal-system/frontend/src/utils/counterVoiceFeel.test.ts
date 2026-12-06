// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COUNTER_VOICE_STALL_MS, CUES, cancelCounterPageCueRecovery, hushCounterVoiceForSigning, hushCounterVoiceNow, playCounterPageCue, resetCounterPageVoiceForTest, resetCounterSignInk, unlockCounterPageVoice } from './counterPageVoice';
import { TAKE_BACK_CUES, playCounterTakeBackCue, unlockCounterTakeBackVoice } from './counterTakeBackVoice';
import { counterSlotVoiceUrl, playCounterSlotCue, resetCounterSlotVoiceForTest } from './counterSlotVoice';
import { COUNTER_VOICE_FADE_MS, COUNTER_VOICE_LEAD_MS, registerCounterVoiceElement, resetCounterVoiceBusForTest, takeCounterVoice } from './counterVoiceBus';
import { resetCounterVoiceSwitchesForTest, setCounterVoiceDisabledCues } from './counterVoiceSwitches';
import { resetCounterVoiceFamiliarForTest, setCounterVoiceFamiliar } from './counterVoiceFamiliar';

/**
 * 🔴 声の「播放手感」（大王 2026-11-11 問答卡で第 2 歩を承認・11-12「两个一起做，加保护」）。
 * ① 言い始める前に 0.3 秒の間を置く（録音は頭の無音を削ってあり、頁が出た瞬間に声が飛び出していた）
 * ② 切るときは 0.2 秒で消してから止める（一刀で切ると語の途中で「ブツッ」と鳴る）
 * ③ iPad は音量を書かせないので、網頁の音声接口へ通した 2 個目の要素で淡出する。
 *    音声接口が動いていなければ元の要素で鳴らす —— 淡出のために声が無音になる形を作らない
 */

class FakeUtterance { lang = ''; rate = 1; voice: unknown = null; constructor(public text: string) {} }
const synth = () => ({ speak: vi.fn(), cancel: vi.fn(), getVoices: () => [{ lang: 'ja-JP', name: 'Kyoko' }, { lang: 'en-US', name: 'Samantha' }] }) as unknown as SpeechSynthesis & { speak: ReturnType<typeof vi.fn> };

const made: FakeAudio[] = [];
/** PC・Android の要素（音量が書ける） */
class FakeAudio {
  src: string;
  muted = false;
  currentTime = 0;
  paused = true;
  protected vol = 1;
  plays: string[] = [];
  pauses = 0;
  volumes: number[] = [];
  private readonly listeners = new Map<string, Array<() => void>>();
  constructor(src = '') { this.src = src; made.push(this); }
  get volume() { return this.vol; }
  set volume(v: number) { this.vol = v; this.volumes.push(v); }
  getAttribute(name: string) { return name === 'src' ? this.src : null; }
  addEventListener(type: string, fn: () => void) { this.listeners.set(type, [...(this.listeners.get(type) ?? []), fn]); }
  emit(type: string) { for (const fn of this.listeners.get(type) ?? []) fn(); }
  /** 本物の声（黙っていない再生）をどう失敗させるか: 拒否（解码の失敗など）／投げる／黙ったまま（playing が来ない） */
  fail: 'reject' | 'throw' | 'stall' | null = null;
  play() {
    if (!this.muted && this.fail === 'throw') throw new Error('NotSupportedError');
    if (!this.muted && this.fail === 'reject') return Promise.reject(new Error('NotSupportedError'));
    this.paused = false;
    if (!this.muted && this.fail === 'stall') return Promise.resolve();
    if (!this.muted) { this.plays.push(this.src); this.emit('playing'); }
    return Promise.resolve();
  }
  pause() { this.paused = true; this.pauses += 1; }
  load() {}
}
/** iOS Safari の要素（音量の代入を無視し、読むと 1） */
class IosAudio extends FakeAudio {
  get volume() { return 1; }
  set volume(_v: number) { /* iOS は無視する */ }
}

/** 網頁の音声接口の偽物（増幅器の動きだけ記す） */
class FakeCtx {
  static last: FakeCtx | null = null;
  state: string = 'running';
  currentTime = 10;
  sources: unknown[] = [];
  ramps: Array<{ to: number; at: number }> = [];
  gainValue = 1;
  constructor() { FakeCtx.last = this; }
  resume() { return Promise.resolve(); }
  createMediaElementSource(el: unknown) { this.sources.push(el); return { connect: () => {} }; }
  createGain() {
    const gain = {
      cancelScheduledValues: () => {},
      setValueAtTime: () => {},
      // 下げ切った後の値を先に置く（本物は at の時点でこの値になる。戻し忘れを見えるようにする）
      linearRampToValueAtTime: (to: number, at: number) => { this.ramps.push({ to, at }); this.gainValue = to; },
    };
    Object.defineProperty(gain, 'value', { get: () => this.gainValue, set: (v: number) => { this.gainValue = v; } });
    return { gain, connect: () => {} };
  }
}

const flush = async () => { for (let i = 0; i < 5; i += 1) await Promise.resolve(); };
/** いま聞こえている要素（鳴っていて黙っていない） */
const audibleNow = () => made.filter((a) => !a.paused && !a.muted);
const allPlays = () => made.flatMap((a) => a.plays);

beforeEach(() => {
  vi.useFakeTimers();
  made.length = 0;
  FakeCtx.last = null;
  resetCounterVoiceBusForTest();
  resetCounterPageVoiceForTest();
  resetCounterVoiceSwitchesForTest();
  resetCounterVoiceFamiliarForTest();
  resetCounterSignInk();
  resetCounterSlotVoiceForTest();
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('① 開口前の間 0.3 秒', () => {
  beforeEach(() => { vi.stubGlobal('Audio', FakeAudio); });

  it('最初の声は間を置かない（iOS は客が触った手勢の中で鳴らすのが錠を外す最後の機会）', () => {
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja', synth());
    expect(allPlays()).toEqual([CUES.p03.ja.url]);
  });

  it('🔴 一度声が聞こえた後は、0.3 秒置いてから言い始める', () => {
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja', synth());
    expect(playCounterPageCue('p04', 'ja', synth())).toBe('recording');
    vi.advanceTimersByTime(COUNTER_VOICE_LEAD_MS - 1);
    expect(allPlays()).toEqual([CUES.p03.ja.url]);
    vi.advanceTimersByTime(1);
    expect(allPlays()).toEqual([CUES.p03.ja.url, CUES.p04.ja.url]);
  });

  it('🔴 間のあいだに次の頁へ進めば、言うのは最後の頁の声だけ', () => {
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja', synth());
    playCounterPageCue('p04', 'ja', synth());
    vi.advanceTimersByTime(100);
    playCounterPageCue('p06', 'ja', synth());
    vi.advanceTimersByTime(COUNTER_VOICE_LEAD_MS * 3);
    expect(allPlays()).toEqual([CUES.p03.ja.url, CUES.p06.ja.url]);
  });

  it('🔴 間のあいだに静音（喇叭）・声の無い頁へ移った なら言わない', () => {
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja', synth());
    playCounterPageCue('p04', 'ja', synth());
    hushCounterVoiceNow(synth());
    playCounterPageCue('p06', 'ja', synth());
    cancelCounterPageCueRecovery();
    vi.advanceTimersByTime(COUNTER_VOICE_LEAD_MS * 3);
    expect(allPlays()).toEqual([CUES.p03.ja.url]);
  });

  it('🔴 間のあいだに会社設定でその句を切った・客を刻意の静音（喇叭）にした なら言わない', () => {
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja', synth());
    playCounterPageCue('p04', 'ja', synth());
    setCounterVoiceDisabledCues(['p04']);
    vi.advanceTimersByTime(COUNTER_VOICE_LEAD_MS);
    setCounterVoiceDisabledCues([]);
    playCounterPageCue('p06', 'ja', synth());
    setCounterVoiceFamiliar('s1', { voiceFamiliar: { muted: true, source: 'PC' } });
    vi.advanceTimersByTime(COUNTER_VOICE_LEAD_MS);
    expect(allPlays()).toEqual([CUES.p03.ja.url]);
  });

  it('🔴 落笔即停: 署名の句の間のあいだに書き始めたら言わない', () => {
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja', synth());
    playCounterPageCue('p16', 'ja', synth());
    hushCounterVoiceForSigning(synth());
    vi.advanceTimersByTime(COUNTER_VOICE_LEAD_MS * 3);
    expect(allPlays()).toEqual([CUES.p03.ja.url]);
  });

  it('🔴 刻意の静音の客には取り忘れの合図も間の後に言わない', () => {
    unlockCounterTakeBackVoice();
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja', synth());
    playCounterTakeBackCue('takeBack', synth(), undefined, 'ja');
    setCounterVoiceFamiliar('s1', { voiceFamiliar: { muted: true, source: 'PC' } });
    vi.advanceTimersByTime(COUNTER_VOICE_LEAD_MS * 3);
    expect(allPlays()).toEqual([CUES.p03.ja.url]);
  });

  it('取り忘れの合図にも同じ間を置く', () => {
    unlockCounterTakeBackVoice();
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja', synth());
    playCounterTakeBackCue('takeBack', synth(), undefined, 'ja');
    expect(allPlays()).toEqual([CUES.p03.ja.url]);
    vi.advanceTimersByTime(COUNTER_VOICE_LEAD_MS);
    expect(allPlays()).toEqual([CUES.p03.ja.url, TAKE_BACK_CUES.takeBack.ja.url]);
  });
});

describe('② 切るときは 0.2 秒で消してから止める（音量が書ける端末）', () => {
  beforeEach(() => { vi.stubGlobal('Audio', FakeAudio); });

  it('🔴 鳴っている声を次の頁が切ると、その場では止めず、音量を下げきってから止める', () => {
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja', synth());
    const el = made[0];
    el.volumes.length = 0;
    playCounterPageCue('p04', 'ja', synth());
    expect(el.pauses).toBe(0);
    vi.advanceTimersByTime(COUNTER_VOICE_FADE_MS / 2);
    expect(el.volume).toBeGreaterThan(0);
    expect(el.volume).toBeLessThan(1);
    vi.advanceTimersByTime(COUNTER_VOICE_FADE_MS / 2);
    expect(el.pauses).toBe(1);
    // 新しい声は満音量で言い始める
    vi.advanceTimersByTime(COUNTER_VOICE_LEAD_MS);
    expect(el.volume).toBe(1);
    expect(el.plays.at(-1)).toBe(CUES.p04.ja.url);
  });

  it('静音（喇叭）でも 0.2 秒で消えて止まる', () => {
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja', synth());
    hushCounterVoiceNow(synth());
    vi.advanceTimersByTime(COUNTER_VOICE_FADE_MS);
    expect(audibleNow()).toEqual([]);
  });
});

describe('③ iPad（音量が書けない）', () => {
  beforeEach(() => { vi.stubGlobal('Audio', IosAudio); });

  it('「媒体の再生」に切り替えられない端末は音声接口へ通さず、今までどおり 1 個で一刀で止める', () => {
    vi.stubGlobal('AudioContext', FakeCtx);
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja', synth());
    playCounterPageCue('p04', 'ja', synth());
    expect(made).toHaveLength(1);
    expect(FakeCtx.last).toBeNull();
    expect(made[0].pauses).toBe(1);     // 淡出せずその場で 1 回止めた（錠外しの空鳴らしは止める前に印で外れている）
    expect(audibleNow()).toEqual([]);   // 間のあいだは何も聞こえない（古い声はその場で止まった）
  });

  describe('「媒体の再生」に切り替えられる端末', () => {
    let session: { type: string };
    beforeEach(() => {
      session = { type: 'auto' };
      vi.stubGlobal('AudioContext', FakeCtx);
      vi.stubGlobal('navigator', { ...navigator, audioSession: session });
    });

    it('🔴 最初の一触で 2 個とも黙って錠を外し、客には何も聞こえない', async () => {
      unlockCounterTakeBackVoice();
      unlockCounterPageVoice();
      await flush();
      expect(session.type).toBe('playback');      // 静音モードでも黙って消えない扱い
      expect(made).toHaveLength(2);
      expect(FakeCtx.last?.sources).toEqual([made[1]]);
      expect(allPlays()).toEqual([]);
      expect(audibleNow()).toEqual([]);
    });

    it('🔴 音声接口が動いていれば通した要素で鳴らし、切るときは増幅器を 0.2 秒で 0 へ下げてから止める', async () => {
      unlockCounterPageVoice();
      await flush();
      playCounterPageCue('p03', 'ja', synth());
      const routedEl = made[1];
      expect(routedEl.plays).toEqual([CUES.p03.ja.url]);
      playCounterPageCue('p04', 'ja', synth());
      expect(FakeCtx.last?.ramps).toEqual([{ to: 0, at: 10 + COUNTER_VOICE_FADE_MS / 1000 }]);
      expect(routedEl.paused).toBe(false);
      vi.advanceTimersByTime(COUNTER_VOICE_FADE_MS);
      expect(routedEl.paused).toBe(true);
      expect(FakeCtx.last?.gainValue).toBe(1);   // 次の声は満音量
      vi.advanceTimersByTime(COUNTER_VOICE_LEAD_MS);
      expect(routedEl.plays.at(-1)).toBe(CUES.p04.ja.url);
    });

    it('🔴 音声接口が止まっていれば（画面を消した・割り込まれた）元の要素で鳴らす —— 無音にしない', async () => {
      unlockCounterPageVoice();
      await flush();
      FakeCtx.last!.state = 'suspended';
      playCounterPageCue('p03', 'ja', synth());
      expect(made[0].plays).toEqual([CUES.p03.ja.url]);
      expect(made[1].plays).toEqual([]);
    });

    it('🔴 どの順で鳴らし・切っても、同時に聞こえる要素は 1 個まで', async () => {
      unlockCounterTakeBackVoice();
      unlockCounterPageVoice();
      await flush();
      const seen: number[] = [];
      const ctx = FakeCtx.last!;
      const steps: Array<() => void> = [
        () => playCounterPageCue('p03', 'ja', synth()),
        () => { ctx.state = 'suspended'; playCounterPageCue('p04', 'ja', synth()); },
        () => { ctx.state = 'running'; playCounterTakeBackCue('takeBack', synth(), undefined, 'ja'); },
        () => playCounterPageCue('p06', 'en', synth()),
        () => hushCounterVoiceNow(synth()),
        () => playCounterPageCue('p08', 'ja', synth()),
      ];
      for (const step of steps) {
        step();
        for (let t = 0; t < 600; t += 50) { vi.advanceTimersByTime(50); seen.push(audibleNow().length); }
      }
      expect(Math.max(...seen)).toBe(1);
    });

    describe('🔴 退路: 音声接口で鳴らせなければ、今までの直放（元の要素）で鳴らす', () => {
      it('音声接口が作れない（構築が投げる）→ 2 個目を作らず元の要素で鳴る', async () => {
        vi.stubGlobal('AudioContext', class { constructor() { throw new Error('NotAllowedError'); } });
        unlockCounterPageVoice();
        await flush();
        playCounterPageCue('p03', 'ja', synth());
        expect(made[0].plays).toEqual([CUES.p03.ja.url]);
        expect(allPlays()).toEqual([CUES.p03.ja.url]);
      });

      it('要素を音声接口へ繋げない（createMediaElementSource が投げる）→ 元の要素で鳴る', async () => {
        class BrokenCtx extends FakeCtx { createMediaElementSource(): never { throw new Error('InvalidStateError'); } }
        vi.stubGlobal('AudioContext', BrokenCtx);
        unlockCounterPageVoice();
        await flush();
        playCounterPageCue('p03', 'ja', synth());
        expect(made[0].plays).toEqual([CUES.p03.ja.url]);
        expect(allPlays()).toEqual([CUES.p03.ja.url]);
      });

      it('音声接口がない端末 → 元の要素だけで鳴る', async () => {
        vi.stubGlobal('AudioContext', undefined);
        unlockCounterPageVoice();
        await flush();
        playCounterPageCue('p03', 'ja', synth());
        expect(made).toHaveLength(1);
        expect(made[0].plays).toEqual([CUES.p03.ja.url]);
      });

      it('一度も動き出さない（触られず suspended のまま）→ 元の要素で鳴る', async () => {
        class SleepyCtx extends FakeCtx { state = 'suspended'; resume() { return Promise.reject(new Error('NotAllowedError')); } }
        vi.stubGlobal('AudioContext', SleepyCtx);
        unlockCounterPageVoice();
        await flush();
        playCounterPageCue('p03', 'ja', synth());
        expect(made[0].plays).toEqual([CUES.p03.ja.url]);
        expect(made[1].plays).toEqual([]);
      });

      for (const fail of ['reject', 'throw'] as const) {
        it(`🔴 通した要素の再生が失敗（${fail === 'reject' ? '拒否・解码の失敗' : '投げた'}）→ 同じ声を元の要素で鳴らし直し、以後も元の要素・合成音声へは落とさない`, async () => {
          const s = synth();
          unlockCounterPageVoice();
          await flush();
          made[1].fail = fail;
          playCounterPageCue('p03', 'ja', s);
          await flush();
          expect(made[0].plays).toEqual([CUES.p03.ja.url]);
          expect(s.speak).not.toHaveBeenCalled();
          playCounterPageCue('p04', 'ja', s);
          vi.advanceTimersByTime(COUNTER_VOICE_LEAD_MS);
          await flush();
          expect(made[0].plays).toEqual([CUES.p03.ja.url, CUES.p04.ja.url]);
          expect(made[1].plays).toEqual([]);
        });
      }

      it('🔴 通した要素が黙ったまま（playing が来ない）→ 見張りの時間で元の要素へ鳴らし直す', async () => {
        const s = synth();
        unlockCounterPageVoice();
        await flush();
        made[1].fail = 'stall';
        playCounterPageCue('p03', 'ja', s);
        vi.advanceTimersByTime(COUNTER_VOICE_STALL_MS);
        await flush();
        expect(made[0].plays).toEqual([CUES.p03.ja.url]);
        expect(made[1].paused).toBe(true);
        expect(s.speak).not.toHaveBeenCalled();
      });

      it('🔴 取り忘れの合図も、通した要素で失敗すれば元の要素で鳴らし直す', async () => {
        const s = synth();
        unlockCounterTakeBackVoice();
        unlockCounterPageVoice();
        await flush();
        made[1].fail = 'reject';
        playCounterTakeBackCue('takeBack', s, undefined, 'ja');
        await flush();
        expect(made[0].plays).toEqual([TAKE_BACK_CUES.takeBack.ja.url]);
        expect(s.speak).not.toHaveBeenCalled();
      });

      for (const fail of ['reject', 'throw'] as const) {
        it(`🔴 スロットの句も、通した要素で失敗（${fail === 'reject' ? '拒否' : '投げた'}）すれば元の要素で鳴らし直し、次の句も元の要素`, async () => {
          unlockCounterPageVoice();
          await flush();
          made[1].fail = fail;
          expect(playCounterSlotCue('slot_start', 'ja')).toBe('recording');
          await flush();
          expect(made[0].plays).toEqual([counterSlotVoiceUrl('slot_start', 'ja')]);
          playCounterSlotCue('slot_reach', 'ja');
          await flush();
          expect(made[0].plays).toEqual([counterSlotVoiceUrl('slot_start', 'ja'), counterSlotVoiceUrl('slot_reach', 'ja')]);
          expect(made[1].plays).toEqual([]);
        });
      }
    });
  });
});

// A 審査（#1587）の補い: 音声接口へ通さない門を 1 つずつ外すと赤になる試験（門ごとに他の門は開けておく）
describe('④ 音声接口へ通さない端末（門を 1 つずつ）', () => {
  it('🔴 音量が書ける端末（PC・Android）は、音声接口も「媒体の再生」もあっても通さない —— 2 個目を作らない', async () => {
    const session = { type: 'auto' };
    vi.stubGlobal('Audio', FakeAudio);
    vi.stubGlobal('AudioContext', FakeCtx);
    vi.stubGlobal('navigator', { ...navigator, audioSession: session });
    unlockCounterPageVoice();
    await flush();
    playCounterPageCue('p03', 'ja', synth());
    expect(made).toHaveLength(1);
    expect(FakeCtx.last).toBeNull();
    expect(session.type).toBe('auto');                     // 端末の音の扱いにも触らない
    expect(made[0].plays).toEqual([CUES.p03.ja.url]);
  });

  it('🔴 iPad でも「媒体の再生」へ切り替わらない（代入しても戻る）端末は通さない', async () => {
    const session = { get type() { return 'auto'; }, set type(_v: string) { /* 受け付けない */ } };
    vi.stubGlobal('Audio', IosAudio);
    vi.stubGlobal('AudioContext', FakeCtx);
    vi.stubGlobal('navigator', { ...navigator, audioSession: session });
    unlockCounterPageVoice();
    await flush();
    playCounterPageCue('p03', 'ja', synth());
    expect(made).toHaveLength(1);
    expect(FakeCtx.last).toBeNull();
    expect(made[0].plays).toEqual([CUES.p03.ja.url]);
  });

  it('iPad で navigator.audioSession が無い端末は通さない（元の要素で鳴る）', async () => {
    vi.stubGlobal('Audio', IosAudio);
    vi.stubGlobal('AudioContext', FakeCtx);
    expect((navigator as unknown as { audioSession?: unknown }).audioSession).toBeUndefined();
    unlockCounterPageVoice();
    await flush();
    playCounterPageCue('p03', 'ja', synth());
    expect(made).toHaveLength(1);
    expect(FakeCtx.last).toBeNull();
    expect(made[0].plays).toEqual([CUES.p03.ja.url]);
  });
});

// 2026-11-18 変異検査の補い（#1587/#1591 の声の母線）: 外すと赤になる試験が無かった所を 1 つずつ
describe('⑤ 変異検査で見つかった空き', () => {
  it('🔴 錠外しの空鳴らし（muted）で playing が来ても「聞こえた」に数えない —— 最初の声に間を置かない', () => {
    // 本物のブラウザは muted の再生でも playing を出す
    class LoudUnlockAudio extends FakeAudio {
      play() { const p = super.play(); if (this.muted) this.emit('playing'); return p; }
    }
    vi.stubGlobal('Audio', LoudUnlockAudio);
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja', synth());
    expect(allPlays()).toEqual([CUES.p03.ja.url]);
  });

  it('🔴 黙った要素（muted）は鳴っていても淡出せず、その場で止める', () => {
    const el = new FakeAudio('x');
    registerCounterVoiceElement(el as unknown as HTMLAudioElement);
    el.muted = true;
    el.paused = false;
    takeCounterVoice(null, null);
    expect(el.pauses).toBe(1);
    expect(el.volumes).toEqual([]);
  });

  it('🔴 淡出で止めた後は音量を 1 へ戻しておく（音量が書ける端末）', () => {
    vi.stubGlobal('Audio', FakeAudio);
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja', synth());
    hushCounterVoiceNow(synth());
    vi.advanceTimersByTime(COUNTER_VOICE_FADE_MS);
    expect(made[0].paused).toBe(true);
    expect(made[0].volume).toBe(1);
  });

  it('🔴 スロットの句は、いま鳴っている同じ要素の録音を差し替えて鳴らす —— 自分を止めてから鳴らさない（iPad・音声接口なし）', async () => {
    vi.stubGlobal('Audio', IosAudio);
    unlockCounterPageVoice();
    playCounterPageCue('p03', 'ja', synth());
    await flush();
    made[0].pauses = 0;
    playCounterSlotCue('slot_start', 'ja');
    expect(made[0].pauses).toBe(0);
    expect(made[0].plays.at(-1)).toBe(counterSlotVoiceUrl('slot_start', 'ja'));
  });

  describe('iPad（音声接口あり）', () => {
    beforeEach(() => {
      vi.stubGlobal('Audio', IosAudio);
      vi.stubGlobal('AudioContext', FakeCtx);
      vi.stubGlobal('navigator', { ...navigator, audioSession: { type: 'auto' } });
    });

    it('🔴 音声接口が止まった後に切るときは、増幅器で淡出せずその場で止める（止まった接口では下げても聞こえ方が変わらない）', async () => {
      unlockCounterPageVoice();
      await flush();
      playCounterPageCue('p03', 'ja', synth());
      const ctx = FakeCtx.last!;
      expect(made[1].plays).toEqual([CUES.p03.ja.url]);
      ctx.state = 'suspended';
      playCounterPageCue('p04', 'ja', synth());
      expect(made[1].paused).toBe(true);
      expect(ctx.ramps).toEqual([]);
    });

    it('🔴 静音で淡出している最中にスロットの句が鳴ったら、淡出を取り消して満音量で鳴らす（途中で止めない・無音にしない）', async () => {
      unlockCounterPageVoice();
      await flush();
      playCounterPageCue('p03', 'ja', synth());
      hushCounterVoiceNow(synth());
      expect(FakeCtx.last!.gainValue).toBe(0);
      playCounterSlotCue('slot_start', 'ja');
      vi.advanceTimersByTime(COUNTER_VOICE_FADE_MS * 2);
      expect(made[1].plays.at(-1)).toBe(counterSlotVoiceUrl('slot_start', 'ja'));
      expect(made[1].paused).toBe(false);
      expect(FakeCtx.last!.gainValue).toBe(1);
    });

    it('🔴 元の要素の再生が失敗しても、音声接口へ通した要素は捨てない（接口が動き直せば次の声はまた淡出できる要素で鳴る）', async () => {
      unlockCounterPageVoice();
      await flush();
      const ctx = FakeCtx.last!;
      ctx.state = 'suspended';
      made[0].fail = 'reject';
      playCounterPageCue('p03', 'ja', synth());
      await flush();
      ctx.state = 'running';
      made[0].fail = null;
      playCounterPageCue('p04', 'ja', synth());
      vi.advanceTimersByTime(COUNTER_VOICE_LEAD_MS);
      await flush();
      expect(made[1].plays).toEqual([CUES.p04.ja.url]);
    });
  });
});
