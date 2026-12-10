import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { playCounterPageCue, resetCounterPageVoiceForTest, unlockCounterPageVoice } from './counterPageVoice';
import { playCounterTakeBackCue } from './counterTakeBackVoice';
import { counterVoiceSpeaking, noteCounterVoiceLead, registerCounterVoiceElement, resetCounterVoiceBusForTest, takeCounterVoice, unlockCounterVoiceElement } from './counterVoiceBus';
import { TAKE_BACK_CUES } from './counterTakeBackVoice';

/**
 * 🔴 受付 iPad の声は同時に 1 つだけ（大王 2026-10-17「声音好乱，同时有好几个声音重叠」）。
 *
 * <p>頁・取り忘れの 2 部品（到着の挨拶は 2026-10-18 に廃止）がそれぞれ自分の録音を持ち、お互いを止めなかった。
 * 2026-10-18 からは録音の要素そのものが 1 個（`counterVoiceAudio`）。ここでは部品をまたいで
 * 「後から鳴らした声へ差し替わる」「古い声の拒否が新しい声の上で喋らない」ことを数える。</p>
 */

class FakeUtterance {
  lang = '';
  rate = 1;
  voice: unknown = null;
  constructor(public text: string) {}
}

function fakeSynth() {
  return { speak: vi.fn(), cancel: vi.fn(), getVoices: () => [{ lang: 'ja-JP', name: 'Kyoko' }, { lang: 'en-US', name: 'Samantha' }] } as unknown as
    SpeechSynthesis & { speak: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> };
}

type FakeEl = HTMLAudioElement & { play: ReturnType<typeof vi.fn>; pause: ReturnType<typeof vi.fn> };
function fakeAudio(play: () => Promise<void> = () => Promise.resolve()): FakeEl {
  const el = { src: '', muted: false, volume: 0.5, currentTime: 3, play: vi.fn(play), pause: vi.fn(),
    getAttribute(name: string) { return name === 'src' ? this.src : null; } };
  return el as unknown as FakeEl;
}

beforeEach(() => {
  resetCounterVoiceBusForTest();
  resetCounterPageVoiceForTest();
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('部品をまたいで声を 1 つにする', () => {
  it('🔴 頁の声と取り忘れの合図は同じ 1 個の要素で鳴り、後から鳴らした声へ差し替わる（2 本同時に鳴る形が無い）', () => {
    const page = fakeAudio();
    const make = vi.fn(() => page);
    const synth = fakeSynth();
    unlockCounterPageVoice(make);
    playCounterPageCue('p16', 'ja', synth, make);
    playCounterTakeBackCue('takeBack', synth, make, 'ja');
    expect(page.src).toBe(TAKE_BACK_CUES.takeBack.ja.url);
    playCounterPageCue('p17', 'ja', synth, make);
    expect(make).toHaveBeenCalledTimes(1);
  });

  it('🔴 録音を鳴らすときは端末の読み上げも取り消す（合成音声と録音が重ならない）', () => {
    const page = fakeAudio();
    const synth = fakeSynth();
    unlockCounterPageVoice(() => page);
    synth.cancel.mockClear();
    playCounterTakeBackCue('forget', synth, () => fakeAudio(), 'en');
    expect(synth.cancel).toHaveBeenCalled();
  });

  it('🔴 古い声の録音が後から拒否されても、新しい声の上で合成音声が喋り出さない', async () => {
    const synth = fakeSynth();
    let reject: (e: unknown) => void = () => {};
    const plays = [() => new Promise<void>((_, r) => { reject = r; }), () => Promise.resolve()];
    const el = fakeAudio(() => (plays.shift() ?? (() => Promise.resolve()))());
    playCounterTakeBackCue('takeBack', synth, () => el, 'ja');   // 合図（まだ鳴り始めていない）
    playCounterPageCue('p17', 'ja', synth, () => el);             // 錠の前なので頁の声は黙る
    unlockCounterPageVoice(() => el);
    playCounterPageCue('p17', 'ja', synth, () => el);             // 頁の声が後から勝つ
    reject(new Error('NotAllowedError'));
    await Promise.resolve(); await Promise.resolve();
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it('陽性対照: 自分の番のまま拒否されたら合成音声へ落ちる（上の断言が空転していない）', async () => {
    const synth = fakeSynth();
    let reject: (e: unknown) => void = () => {};
    const take = fakeAudio(() => new Promise((_, r) => { reject = r; }));
    playCounterTakeBackCue('takeBack', synth, () => take, 'ja');
    reject(new Error('NotAllowedError'));
    await Promise.resolve(); await Promise.resolve();
    expect(synth.speak).toHaveBeenCalledTimes(1);
  });
});

describe('錠外しの空鳴らしは本物の声を止めない', () => {
  it('🔴 錠外しの最中（muted）の要素は他の声が止めない —— 止めると iOS の錠が外れないまま終わる', () => {
    const other = registerCounterVoiceElement(fakeAudio(() => new Promise<void>(() => {})));
    unlockCounterVoiceElement(other);
    expect(other.muted).toBe(true);
    takeCounterVoice(null, fakeSynth());
    expect(other.pause).not.toHaveBeenCalled();
  });
  it('錠外しが終われば止めて頭出しし、黙らせを解く（次の本物の声が無音にならない）', async () => {
    const el = fakeAudio();
    unlockCounterVoiceElement(el);
    await Promise.resolve(); await Promise.resolve();
    expect(el.pause).toHaveBeenCalled();
    expect([el.currentTime, el.muted]).toEqual([0, false]);
  });
  it('錠外しは 1 要素につき 1 回だけ（同じ一触で頁と取り忘れの両方から呼ばれても鳴らすのは 1 回）', () => {
    const el = fakeAudio();
    unlockCounterVoiceElement(el);
    unlockCounterVoiceElement(el);
    expect(el.play).toHaveBeenCalledTimes(1);
  });
  it('🔴 錠外しの直後に頁の声が鳴ったら、錠外しの後始末がその声を切らない', async () => {
    const page = fakeAudio();
    unlockCounterPageVoice(() => page);              // 音量 0 の空鳴らし（約束はまだ解けていない）
    playCounterPageCue('p04', 'ja', fakeSynth(), () => page);   // 同じ一触で本物が鳴る（音量 1）
    page.pause.mockClear();
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(page.pause).not.toHaveBeenCalled();
  });
});

describe('counterVoiceSpeaking: 特典の動画が「お忘れ物」の終わりを待つための判断', () => {
  const el = (over: object) => registerCounterVoiceElement({ paused: true, ended: false, muted: false, pause: vi.fn(), ...over } as unknown as HTMLAudioElement);
  const synth = (speaking: boolean) => ({ speaking, pending: false, cancel: vi.fn() }) as unknown as SpeechSynthesis;

  it('鳴っている録音だけを数える（止まった・終わった・錠外しの無音は数えない）', () => {
    expect(counterVoiceSpeaking(synth(false))).toBe(false);
    el({}); el({ paused: false, ended: true }); el({ paused: false, muted: true });
    expect(counterVoiceSpeaking(synth(false))).toBe(false);
    el({ paused: false });
    expect(counterVoiceSpeaking(synth(false))).toBe(true);
  });

  it('端末の読み上げも数える', () => { expect(counterVoiceSpeaking(synth(true))).toBe(true); });

  it('開口前の間も数える。別の声・静音で番が進めば数えない', () => {
    noteCounterVoiceLead(takeCounterVoice(null, synth(false)), 500);
    expect(counterVoiceSpeaking(synth(false))).toBe(true);
    takeCounterVoice(null, synth(false));
    expect(counterVoiceSpeaking(synth(false))).toBe(false);
  });
});
