import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUES, claimCounterPageCue, playCounterPageCue, resetCounterPageVoiceForTest, unlockCounterPageVoice } from './counterPageVoice';
import { SLOT_CUES } from './counterSlotVoice';
import { playCounterTakeBackCue, TAKE_BACK_CUES } from './counterTakeBackVoice';
import {
  bulkToggle, COUNTER_VOICE_PROVISIONAL, COUNTER_VOICE_SWITCH_CUES, countOn, isCounterVoiceCueOn,
  resetCounterVoiceSwitchesForTest, setCounterVoiceDisabledCues,
} from './counterVoiceSwitches';
import { tabFromHash } from './companySettingsTabs';

class FakeUtterance { lang = ''; rate = 1; voice: unknown = null; constructor(public text: string) {} }
const fakeSynth = () => ({ speak: vi.fn(), cancel: vi.fn(), getVoices: () => [{ lang: 'ja-JP', name: 'Kyoko' }] }) as unknown as SpeechSynthesis & { speak: ReturnType<typeof vi.fn> };
const fakeAudio = () => ({ src: '', volume: 1, currentTime: 0, play: vi.fn(() => Promise.resolve()), pause: vi.fn(),
  getAttribute(this: { src: string }, n: string) { return n === 'src' ? this.src : null; } }) as unknown as HTMLAudioElement & { play: ReturnType<typeof vi.fn> };

beforeEach(() => { resetCounterPageVoiceForTest(); resetCounterVoiceSwitchesForTest(); vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance); });
afterEach(() => { vi.unstubAllGlobals(); resetCounterVoiceSwitchesForTest(); });

describe('開関の一覧は録音の一覧と食い違わない', () => {
  it('🔴 録音のある句は全部載っている（p15_company は #966 で録音済み・スロット 8 句は 10-31・slot_miss_perk は 11-01）', () => {
    const recorded = [...Object.keys(CUES), ...Object.keys(TAKE_BACK_CUES), ...Object.keys(SLOT_CUES)].sort();
    const switchable = COUNTER_VOICE_SWITCH_CUES.filter((c) => !COUNTER_VOICE_PROVISIONAL.has(c));
    expect([...switchable].sort()).toEqual(recorded);
    expect(COUNTER_VOICE_PROVISIONAL.size).toBe(0);
    expect(COUNTER_VOICE_SWITCH_CUES).toHaveLength(59);
    expect(new Set(COUNTER_VOICE_SWITCH_CUES).size).toBe(59);
  });
});

describe('切った句は鳴らない', () => {
  it('既定は全部オン・知らない句もオン', () => {
    expect(COUNTER_VOICE_SWITCH_CUES.every(isCounterVoiceCueOn)).toBe(true);
    expect(isCounterVoiceCueOn('p99_future')).toBe(true);
  });

  it('🔴 頁の声: 切った句は録音も端末の声も出さない・ほかの句は鳴る', () => {
    const el = fakeAudio();
    const synth = fakeSynth();
    unlockCounterPageVoice(() => el);
    setCounterVoiceDisabledCues(['p16']);
    el.play.mockClear();
    expect(playCounterPageCue('p16', 'ja', synth, () => el)).toBe('silent');
    expect(playCounterPageCue('p16', 'en', synth, () => el)).toBe('silent');   // 日英は同じ開関
    expect(el.play).not.toHaveBeenCalled();
    expect(synth.speak).not.toHaveBeenCalled();
    expect(playCounterPageCue('p17', 'ja', synth, () => el)).toBe('recording');
  });

  it('🔴 取り忘れの合図: 切ると録音も合成音声も出さない', () => {
    const el = fakeAudio();
    const synth = fakeSynth();
    setCounterVoiceDisabledCues(['forget']);
    expect(playCounterTakeBackCue('forget', synth, () => el)).toBe('silent');
    expect(el.play).not.toHaveBeenCalled();
    expect(synth.speak).not.toHaveBeenCalled();
    expect(playCounterTakeBackCue('takeBack', synth, () => el)).toBe('recording');
  });

  it('🔴 切っている間は「言った」と記さない（入れ直せば同じ受付でも次は鳴る）', () => {
    setCounterVoiceDisabledCues(['p16']);
    expect(claimCounterPageCue('p16', 'ja', 'session-1')).toBe(false);
    setCounterVoiceDisabledCues([]);
    expect(claimCounterPageCue('p16', 'ja', 'session-1')).toBe(true);
    expect(claimCounterPageCue('p16', 'ja', 'session-1')).toBe(false);   // 一客一回は変わらない
  });

  it('入れ直すと元どおり鳴る・壊れた値は全部オン扱い', () => {
    setCounterVoiceDisabledCues(['p03']);
    expect(isCounterVoiceCueOn('p03')).toBe(false);
    setCounterVoiceDisabledCues([]);
    expect(isCounterVoiceCueOn('p03')).toBe(true);
    setCounterVoiceDisabledCues(null);
    expect(isCounterVoiceCueOn('p03')).toBe(true);
  });
});

describe('一括の押し方（草稿 v1）', () => {
  it('全部オンなら全部オフへ・1 つでもオフなら全部オンへ', () => {
    expect(bulkToggle(['a', 'b'], new Set())).toEqual({ a: false, b: false });
    expect(bulkToggle(['a', 'b'], new Set(['b']))).toEqual({ a: true, b: true });
    expect(bulkToggle(['a', 'b'], new Set(['a', 'b']))).toEqual({ a: true, b: true });
  });
  it('数え方', () => {
    expect(countOn(['a', 'b', 'c'], new Set(['b', 'z']))).toBe(2);
  });
});

describe('会社設定の頁签は錨から開く', () => {
  it.each([
    ['#ocr', 'ocr'], ['#ocr-voice-cues', 'ocr'], ['#counter-screen-recording', 'ocr'],
    ['#print', 'print'], ['', 'basic'], ['#nope', 'basic'], [null, 'basic'],
  ] as const)('%s → %s', (hash, tab) => {
    expect(tabFromHash(hash)).toBe(tab);
  });
});
