import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  counterSlotVoiceUrl, playCounterSlotCue, resetCounterSlotVoiceForTest, setCounterSlotVoices, SLOT_CUES, stopCounterSlotCue,
  type CounterSlotCue,
} from './counterSlotVoice';
import { resetCounterVoiceSwitchesForTest, setCounterVoiceDisabledCues } from './counterVoiceSwitches';
import { resetCounterPageVoiceForTest } from './counterPageVoice';
import { takeCounterVoice } from './counterVoiceBus';
import { resetCounterVoiceFamiliarForTest, setCounterVoiceFamiliar } from './counterVoiceFamiliar';

const fakeAudio = () => ({ src: '', volume: 1, muted: false, currentTime: 0, play: vi.fn(() => Promise.resolve()), pause: vi.fn(),
  getAttribute(this: { src: string }, n: string) { return n === 'src' ? this.src : null; } }) as unknown as HTMLAudioElement & { play: ReturnType<typeof vi.fn> };

/** 置いてある録音（public の下）。母数を断言する —— glob が空振りすると下の断言が全部空転する */
const FILES = Object.keys(import.meta.glob('../../public/voice/*/slot_*.mp3', { query: '?url', eager: true }))
  .map((p) => p.replace('../../public', ''));

beforeEach(() => { resetCounterPageVoiceForTest(); resetCounterVoiceSwitchesForTest(); resetCounterSlotVoiceForTest(); });
afterEach(() => { resetCounterVoiceSwitchesForTest(); resetCounterSlotVoiceForTest(); });

describe('録音の置き場', () => {
  it('🔴 9 句 × 日英 ＝ 18 本が Poppy の下に全部ある（試聴頁 v5 と同じ物）', () => {
    expect(Object.keys(SLOT_CUES)).toHaveLength(9);
    const want = (Object.keys(SLOT_CUES) as CounterSlotCue[]).flatMap((c) => [counterSlotVoiceUrl(c, 'ja'), counterSlotVoiceUrl(c, 'en')]);
    expect(want).toHaveLength(18);
    expect(FILES.length).toBeGreaterThanOrEqual(18);
    for (const u of want) expect(FILES).toContain(u);
  });

  it('URL は /voice/{声}/slot_{句}-{ja|en}.mp3', () => {
    expect(counterSlotVoiceUrl('slot_start', 'ja')).toBe('/voice/bp_poppy/slot_start-ja.mp3');
    expect(counterSlotVoiceUrl('slot_details', 'en')).toBe('/voice/bp_poppy/slot_details-en.mp3');
  });

  it('🔴 録音の無い声・空を会社設定が指しても Poppy で鳴らす（無い mp3 を叩いて黙らない）', () => {
    setCounterSlotVoices('bp_bonnie', undefined);
    expect(counterSlotVoiceUrl('slot_reach', 'ja')).toBe('/voice/bp_poppy/slot_reach-ja.mp3');
    expect(counterSlotVoiceUrl('slot_reach', 'en')).toBe('/voice/bp_poppy/slot_reach-en.mp3');
    setCounterSlotVoices('bp_poppy', 'bp_poppy');
    expect(counterSlotVoiceUrl('slot_reach', 'en')).toBe('/voice/bp_poppy/slot_reach-en.mp3');
  });
});

describe('鳴らす・黙る', () => {
  it('既定はオンで録音を鳴らす', () => {
    const el = fakeAudio();
    expect(playCounterSlotCue('slot_cola_under', 'ja', () => el)).toBe('recording');
    expect(el.play).toHaveBeenCalledTimes(1);
    expect(el.src).toBe('/voice/bp_poppy/slot_cola_under-ja.mp3');
  });

  it('🔴 逐句の開関で切った句は鳴らない・ほかのスロットの句は鳴る', () => {
    const el = fakeAudio();
    setCounterVoiceDisabledCues(['slot_reach']);
    expect(playCounterSlotCue('slot_reach', 'ja', () => el)).toBe('silent');
    expect(playCounterSlotCue('slot_reach', 'en', () => el)).toBe('silent');
    expect(el.play).not.toHaveBeenCalled();
    expect(playCounterSlotCue('slot_start', 'en', () => el)).toBe('recording');
  });

  it('🔴 刻意の静音（PC の喇叭）はスロットの声も出さない（大王 2026-11-06）', () => {
    setCounterVoiceFamiliar('s-1', { voiceFamiliar: { muted: true, source: 'PC' } });
    try {
      const el = fakeAudio();
      expect(playCounterSlotCue('slot_miss_over', 'ja', () => el)).toBe('silent');
      expect(el.play).not.toHaveBeenCalled();
    } finally {
      resetCounterVoiceFamiliarForTest();
    }
  });

  it('🔴 自動の熟練（熟客で黙る）はスロットに効かない', () => {
    setCounterVoiceFamiliar('s-1', { voiceFamiliar: { muted: true, source: 'AUTO' } });
    try {
      const el = fakeAudio();
      expect(playCounterSlotCue('slot_miss_over', 'ja', () => el)).toBe('recording');
      expect(el.play).toHaveBeenCalledTimes(1);
    } finally {
      resetCounterVoiceFamiliarForTest();
    }
  });

  it('録音を作れない端末は黙る（合成音声へ落とさない）', () => {
    vi.stubGlobal('Audio', undefined);
    try {
      expect(playCounterSlotCue('slot_normal', 'ja')).toBe('silent');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('止める（機械が外れた・受付が替わった）', () => {
  it('🔴 スロットの句がまだ鳴っていれば止める・2 回目は何もしない', () => {
    const el = fakeAudio();
    playCounterSlotCue('slot_normal', 'ja', () => el);
    expect(stopCounterSlotCue()).toBe(true);
    expect(el.pause).toHaveBeenCalled();
    expect(stopCounterSlotCue()).toBe(false);
  });

  it('🔴 後から別の声が鳴っていれば止めない（p17 を切らない）', () => {
    const el = fakeAudio();
    playCounterSlotCue('slot_normal', 'ja', () => el);
    takeCounterVoice(el, null);   // 頁の声が同じ要素で鳴り始めた
    (el.pause as ReturnType<typeof vi.fn>).mockClear();
    expect(stopCounterSlotCue()).toBe(false);
    expect(el.pause).not.toHaveBeenCalled();
  });

  it('何も鳴らしていなければ何もしない', () => { expect(stopCounterSlotCue()).toBe(false); });
});
