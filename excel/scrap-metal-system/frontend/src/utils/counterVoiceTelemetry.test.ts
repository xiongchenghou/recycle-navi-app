import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUES, claimCounterPageCue, playCounterPageCue, resetCounterPageVoiceForTest, unlockCounterPageVoice } from './counterPageVoice';
import { SLOT_CUES } from './counterSlotVoice';
import { TAKE_BACK_CUES, playCounterTakeBackCue } from './counterTakeBackVoice';
import { resetCounterVoiceSwitchesForTest, setCounterVoiceDisabledCues } from './counterVoiceSwitches';
import { resetCounterVoiceTelemetryForTest, setCounterVoiceSink } from './counterVoiceTelemetry';
import { UX_VOICE_CUES, UX_VOICE_OUTCOMES, uxVoiceControl } from './counterUxVocabulary';
import { createCounterUxTracker, type UxBatch } from './counterUxTracker';

class FakeUtterance {
  lang = '';
  rate = 1;
  voice: unknown = null;
  constructor(public text: string) {}
}

function fakeSynth() {
  return { speak: vi.fn(), cancel: vi.fn(), getVoices: () => [{ lang: 'ja-JP', name: 'Kyoko' }, { lang: 'en-US', name: 'Samantha' }] } as unknown as SpeechSynthesis;
}

/** 耳（addEventListener）を持つ偽の録音。emit で playing / ended / error を起こす */
function fakeAudio(play: () => Promise<void> | void) {
  const handlers = new Map<string, Array<() => void>>();
  const el = {
    src: '', volume: 1, muted: false, currentTime: 0, play: vi.fn(play), pause: vi.fn(),
    getAttribute(name: string) { return name === 'src' ? this.src : null; },
    addEventListener(type: string, fn: () => void) { handlers.set(type, [...(handlers.get(type) ?? []), fn]); },
    emit(type: string) { for (const fn of handlers.get(type) ?? []) fn(); },
  };
  return el as unknown as HTMLAudioElement & { emit: (t: string) => void };
}

let t = 1_000;
let got: Array<[string, number | undefined]>;
const flushMicrotasks = () => new Promise<void>(r => setTimeout(r, 0));

beforeEach(() => {
  resetCounterPageVoiceForTest();
  resetCounterVoiceSwitchesForTest();
  t = 1_000;
  resetCounterVoiceTelemetryForTest(() => t);
  got = [];
  setCounterVoiceSink((c, ms) => { got.push([c, ms]); });
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
});
afterEach(() => { vi.unstubAllGlobals(); });

describe('語彙 — 声の句の名前は CUES と取り忘れの合図にそろう', () => {
  it('UX_VOICE_CUES ＝ 頁の声 47 句 ＋ take_back・forget ＋ スロット 9 句 ＋ 撤去済みの p12（足し忘れると、その句の統計が黙って捨てられる）', () => {
    const takeBack = Object.keys(TAKE_BACK_CUES).map(c => (c === 'takeBack' ? 'take_back' : c));
    // p12 は頁も録音も無い。語彙だけ残す（前後端で同じ列挙・後端を動かさない）
    expect([...UX_VOICE_CUES].sort()).toEqual([...Object.keys(CUES), 'p12', ...takeBack, ...Object.keys(SLOT_CUES)].sort());
    expect(UX_VOICE_CUES.length).toBe(60);
  });
  it('控件名は「句.言語.結果」で、列挙に無い組は null', () => {
    expect(uxVoiceControl('p17', 'ja', 'cut')).toBe('p17.ja.cut');
    expect(uxVoiceControl('p17', 'zh', 'cut')).toBeNull();
    expect(uxVoiceControl('p99', 'ja', 'cut')).toBeNull();
    expect(uxVoiceControl('p17', 'ja', 'played')).toBeNull();
    expect(UX_VOICE_OUTCOMES).toContain('blocked');
  });
});

describe('頁の声の行く末', () => {
  it('鳴り始め（押してから鳴るまでの ms）→ 最後まで（鳴った ms）', () => {
    const el = fakeAudio(() => Promise.resolve());
    unlockCounterPageVoice(() => el);
    got = [];
    playCounterPageCue('p17', 'ja', fakeSynth(), () => el);
    t += 120; el.emit('playing');
    t += 4_000; el.emit('ended');
    expect(got).toEqual([['p17.ja.start', 120], ['p17.ja.ended', 4_000]]);
  });

  it('鳴っている途中で次の声が鳴ると、前の声は「切られた」（それまでに鳴った ms）', async () => {
    const el = fakeAudio(() => Promise.resolve());
    unlockCounterPageVoice(() => el);
    got = [];
    playCounterPageCue('p09', 'ja', fakeSynth(), () => el);
    t += 50; el.emit('playing');
    t += 1_500;
    playCounterPageCue('p10_phone', 'ja', fakeSynth(), () => el);
    await flushMicrotasks();
    expect(got).toEqual([['p09.ja.start', 50], ['p09.ja.cut', 1_500]]);
  });

  it('端末が再生を拒むと「拒まれた」→ 合成音声で言った', async () => {
    const el = fakeAudio(() => Promise.reject(new Error('NotAllowedError')));
    unlockCounterPageVoice(() => el);
    got = [];
    playCounterPageCue('p03', 'en', fakeSynth(), () => el);
    await flushMicrotasks();
    expect(got.map(g => g[0])).toEqual(['p03.en.blocked', 'p03.en.synth']);
  });

  it('🔴 次の声に止められた拒否（AbortError）を「拒まれた」と数えない —— 新しい声の記録を潰さない', async () => {
    let rejectFirst: (e: Error) => void = () => {};
    const el = fakeAudio(() => new Promise<void>((_, rej) => { rejectFirst = rej; }));
    unlockCounterPageVoice(() => el);
    got = [];
    playCounterPageCue('p09', 'ja', fakeSynth(), () => el);
    const first = rejectFirst;
    vi.mocked(el.play).mockImplementation(() => Promise.resolve());
    playCounterPageCue('p10_name', 'ja', fakeSynth(), () => el);
    first(new Error('AbortError'));
    await flushMicrotasks();
    t += 30; el.emit('playing');
    expect(got.map(g => g[0])).toEqual(['p09.ja.cut', 'p10_name.ja.start']);
  });

  it('録音が読めない → 「読めない」', () => {
    const el = fakeAudio(() => Promise.resolve());
    unlockCounterPageVoice(() => el);
    got = [];
    playCounterPageCue('p16', 'ja', fakeSynth(), () => el);
    el.emit('error');
    expect(got.map(g => g[0])).toEqual(['p16.ja.error']);
  });

  it('錠外しの空鳴らし（muted）の playing は数えない', () => {
    const el = fakeAudio(() => Promise.resolve());
    playCounterPageCue('p03', 'ja', fakeSynth(), () => el);   // 錠の前 = 鳴らさない・記さない
    unlockCounterPageVoice(() => el);
    el.emit('playing');
    expect(got).toEqual([]);
  });

  it('会社設定で切った句は「切ってあった」を 1 件記す', async () => {
    setCounterVoiceDisabledCues(['p13']);
    expect(claimCounterPageCue('p13', 'ja', 'scope-1')).toBe(false);
    await flushMicrotasks();
    expect(got.map(g => g[0])).toEqual(['p13.ja.off']);
  });

  it('🔴「切ってあった」は統計の頁を切り替えた後に届く（声の effect は頁の effect より先に走る）', async () => {
    const sent: UxBatch[] = [];
    const tr = createCounterUxTracker({ version: 'v1', send: async b => { sent.push(b); }, now: () => 5_000, uid: () => 'u' + sent.length + Math.random() });
    setCounterVoiceSink((c, ms) => tr.voice(c, ms));
    tr.setPage('outer', 'p09', 'session-old');
    setCounterVoiceDisabledCues(['p13']);
    // 同じ commit の effect 順: useCounterPageVoice → useCounterUxPage
    claimCounterPageCue('p13', 'ja', 'scope-1');
    tr.setPage('outer', 'p13', 'session-new');
    await flushMicrotasks();
    await tr.flush();
    const off = sent.flatMap(b => b.events).filter(e => e.type === 'VOICE');
    expect(off).toEqual([expect.objectContaining({ page: 'p13', control: 'p13.ja.off' })]);
  });

  it('送り先が無ければ何もしない（平板以外の画面で声の部品を使っても統計は動かない・投げない）', () => {
    setCounterVoiceSink(null);
    const el = fakeAudio(() => Promise.resolve());
    unlockCounterPageVoice(() => el);
    expect(() => { playCounterPageCue('p17', 'ja', fakeSynth(), () => el); el.emit('playing'); }).not.toThrow();
    expect(got).toEqual([]);
  });
});

describe('取り忘れの合図の行く末', () => {
  it('take_back の名で記す（大文字を含まない機械の語）', () => {
    const el = fakeAudio(() => Promise.resolve());
    unlockCounterPageVoice(() => el);
    got = [];
    playCounterTakeBackCue('takeBack', fakeSynth(), () => el, 'ja');
    t += 80; el.emit('playing');
    expect(got).toEqual([['take_back.ja.start', 80]]);
  });
});

describe('追跡器 — 声は今の頁に付き、長さを持てる', () => {
  it('列挙の声だけ送り、頁と ms を付ける。ふつうの控件名を声として送らない', async () => {
    const sent: UxBatch[] = [];
    let n = 0;
    const tr = createCounterUxTracker({ version: 'v1', send: async b => { sent.push(b); }, now: () => 5_000, uid: () => `u${++n}` });
    tr.voice('p17.ja.cut', 10);   // 頁が無いうちは捨てる
    tr.setPage('outer', 'p17', 's');
    tr.voice('p17.ja.cut', 1234.4);
    tr.voice('profile-ok', 5);
    tr.voice('p17.ja.start');
    await tr.flush();
    const voices = sent.flatMap(b => b.events).filter(e => e.type === 'VOICE');
    expect(voices).toEqual([
      expect.objectContaining({ page: 'p17', control: 'p17.ja.cut', dwellMs: 1234 }),
      expect.objectContaining({ page: 'p17', control: 'p17.ja.start' }),
    ]);
    expect(voices[1]).not.toHaveProperty('dwellMs');
  });
});
