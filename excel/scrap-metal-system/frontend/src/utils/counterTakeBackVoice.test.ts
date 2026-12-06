import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COUNTER_FORGET_PHRASE, COUNTER_FORGET_VOICE, COUNTER_TAKE_BACK_PHRASE, COUNTER_TAKE_BACK_VOICE } from './counterTakeBack';
import { resetCounterVoiceBusForTest } from './counterVoiceBus';
import { resetCounterVoiceFamiliarForTest, setCounterVoiceFamiliar } from './counterVoiceFamiliar';
import { COUNTER_FORGET_PHRASE_EN, COUNTER_TAKE_BACK_PHRASE_EN, TAKE_BACK_CUES, playCounterTakeBackCue, unlockCounterTakeBackVoice } from './counterTakeBackVoice';

class FakeUtterance {
  lang = '';
  rate = 1;
  volume = 1;
  voice: unknown = null;
  constructor(public text: string) {}
}

function fakeSynth(voices: { lang: string; name: string; localService?: boolean }[] = [{ lang: 'ja-JP', name: 'Kyoko', localService: true }]) {
  return { speak: vi.fn(), cancel: vi.fn(), getVoices: () => voices } as unknown as SpeechSynthesis & { speak: ReturnType<typeof vi.fn> };
}

function fakeAudio(play: () => Promise<void> | void) {
  return { src: '', muted: false, volume: 0.5, currentTime: 3, play: vi.fn(play), pause: vi.fn() } as unknown as HTMLAudioElement & { play: ReturnType<typeof vi.fn> };
}

beforeEach(() => { resetCounterVoiceBusForTest(); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('playCounterTakeBackCue — 録音 → 合成音声 → 無音', () => {
  it('録音が鳴らせれば録音（音量を戻し頭から）', () => {
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    const el = fakeAudio(() => Promise.resolve());
    const synth = fakeSynth();
    expect(playCounterTakeBackCue('takeBack', synth, () => el)).toBe('recording');
    expect(el.play).toHaveBeenCalledTimes(1);
    expect([el.volume, el.currentTime]).toEqual([1, 0]);
    expect(synth.speak).not.toHaveBeenCalled();
  });

  it('🔴 録音の再生が約束の拒否で返ったら、同じ一文を合成音声で読む（黙って無音にしない）', async () => {
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    const synth = fakeSynth();
    playCounterTakeBackCue('forget', synth, () => fakeAudio(() => Promise.reject(new Error('NotAllowedError'))));
    await Promise.resolve(); await Promise.resolve();
    expect(synth.speak).toHaveBeenCalledTimes(1);
    expect((synth.speak.mock.calls[0][0] as FakeUtterance).text).toBe(COUNTER_FORGET_VOICE);
  });

  it('録音の要素が作れない端末は合成音声で読む', () => {
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    const synth = fakeSynth();
    expect(playCounterTakeBackCue('takeBack', synth, () => { throw new Error('no audio'); })).toBe('voice');
    expect((synth.speak.mock.calls[0][0] as FakeUtterance).text).toBe(COUNTER_TAKE_BACK_VOICE);
    expect((synth.speak.mock.calls[0][0] as FakeUtterance).lang).toBe('ja-JP');
  });

  it('日本語の声がおどけ声しか無い端末は黙る（電子音も足さない・合図の本体は画面）', () => {
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    const synth = fakeSynth([{ lang: 'ja-JP', name: 'Eddy (日本語（日本）)' }]);
    expect(playCounterTakeBackCue('takeBack', synth, () => { throw new Error('no audio'); })).toBe('silent');
    expect(synth.speak).not.toHaveBeenCalled();
  });
});

describe('unlockCounterTakeBackVoice — iOS の錠を最初の一触で外す', () => {
  it('🔴 録音の要素 1 個を黙らせて（muted）一瞬鳴らし、終われば止めて黙らせを解く（iOS は volume を書けない）', async () => {
    const made: { url: string; el: HTMLAudioElement & { play: ReturnType<typeof vi.fn> } }[] = [];
    unlockCounterTakeBackVoice((url) => { const el = fakeAudio(() => Promise.resolve()); made.push({ url, el }); return el; });
    expect(made).toHaveLength(1);
    const { el } = made[0];
    expect(el.play).toHaveBeenCalledTimes(1);
    expect(el.muted).toBe(true);
    await Promise.resolve(); await Promise.resolve();
    expect(el.pause).toHaveBeenCalled();
    expect(el.muted).toBe(false);
  });

  it('🔴 錠を外した要素と鳴らす要素は同じ物（2 文 × 日英でも Audio は 1 個だけ作る）', () => {
    const urls: string[] = [];
    class CountingAudio {
      volume = 1; currentTime = 0; muted = false;
      constructor(public src: string) { urls.push(src); }
      getAttribute(name: string) { return name === 'src' ? this.src : null; }
      play() { return Promise.resolve(); }
      pause() {}
    }
    vi.stubGlobal('Audio', CountingAudio);
    unlockCounterTakeBackVoice();
    unlockCounterTakeBackVoice();
    playCounterTakeBackCue('takeBack');
    playCounterTakeBackCue('forget');
    playCounterTakeBackCue('takeBack');
    playCounterTakeBackCue('forget', undefined, undefined, 'en');
    expect(urls).toHaveLength(1);
  });
});

describe('声の言語は画面に従う（大王 2026-10-16）', () => {
  it('英語を頼めば英語の録音を鳴らす（日本語の録音ではない）', () => {
    const urls: string[] = [];
    const el = fakeAudio(() => Promise.resolve());
    expect(playCounterTakeBackCue('takeBack', fakeSynth(), (u) => { urls.push(u); return el; }, 'en')).toBe('recording');
    expect(urls).toEqual([TAKE_BACK_CUES.takeBack.en.url]);
    expect(TAKE_BACK_CUES.takeBack.en.url).not.toBe(TAKE_BACK_CUES.takeBack.ja.url);
  });

  it('既定は日本語の録音（言語を渡さない呼び方は従来どおり）', () => {
    const urls: string[] = [];
    playCounterTakeBackCue('forget', fakeSynth(), (u) => { urls.push(u); return fakeAudio(() => Promise.resolve()); });
    expect(urls).toEqual([TAKE_BACK_CUES.forget.ja.url]);
  });

  it('🔴 英語の録音が拒否されたら、英語の声で英語の一文を読む（日本語へ落とさない）', async () => {
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    const synth = fakeSynth([{ lang: 'ja-JP', name: 'Kyoko', localService: true }, { lang: 'en-US', name: 'Samantha', localService: true }]);
    playCounterTakeBackCue('forget', synth, () => fakeAudio(() => Promise.reject(new Error('NotAllowedError'))), 'en');
    await Promise.resolve(); await Promise.resolve();
    const u = synth.speak.mock.calls[0][0] as FakeUtterance;
    expect([u.text, u.lang]).toEqual([COUNTER_FORGET_PHRASE_EN, 'en-US']);
  });

  it('錠を外した 1 個の要素が日英どちらも鳴らす（英語の画面で最初に鳴らす要素が錠つきのまま、を防ぐ）', () => {
    const urls: string[] = [];
    const el = fakeAudio(() => Promise.resolve()) as HTMLAudioElement & { src: string };
    unlockCounterTakeBackVoice((u) => { urls.push(u); return el; });
    playCounterTakeBackCue('forget', fakeSynth(), (u) => { urls.push(u); return fakeAudio(() => Promise.resolve()); }, 'en');
    expect(urls).toHaveLength(1);
    expect(el.src).toBe(TAKE_BACK_CUES.forget.en.url);
    expect(COUNTER_TAKE_BACK_PHRASE_EN).toMatch(/ID/);
    // 声の全文は画面の大見出し・見出しの一文を含む（10-17: その後に押す釦を続ける）
    expect(COUNTER_TAKE_BACK_VOICE.startsWith(COUNTER_TAKE_BACK_PHRASE)).toBe(true);
    // 11-11: 取り忘れの一文を先に言う（実測で 196 回中 171 回が言い終わる前に切られ、末尾の一文は届いていなかった）
    expect(COUNTER_FORGET_VOICE.startsWith(COUNTER_FORGET_PHRASE)).toBe(true);
  });
});

describe('🔴 刻意の静音は取り忘れの声も出さない（大王 2026-11-06「一直静音」・画面の札は残る）', () => {
  afterEach(() => { resetCounterVoiceFamiliarForTest(); });

  it('PC で固定した客: 録音も合成音声も鳴らさない・自動の熟客は従来どおり鳴る', () => {
    vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
    const el = fakeAudio(() => Promise.resolve());
    const synth = fakeSynth();
    setCounterVoiceFamiliar('s-1', { voiceFamiliar: { muted: true, source: 'PC' } });
    for (const cue of ['takeBack', 'forget'] as const) {
      expect(playCounterTakeBackCue(cue, synth, () => el)).toBe('silent');
    }
    expect(el.play).not.toHaveBeenCalled();
    expect(synth.speak).not.toHaveBeenCalled();
    setCounterVoiceFamiliar('s-2', { voiceFamiliar: { muted: true, source: 'AUTO' } });
    expect(playCounterTakeBackCue('takeBack', synth, () => el)).toBe('recording'); // 陽性対照
  });
});
