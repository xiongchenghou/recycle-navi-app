import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  changedFields, formatUpdatedAt, getCounterVoiceCredits, idleCreditText, isAudioResponse, isVoiceRecorded, optionsFor, previewUrl,
  resetCounterVoiceCreditsForTest, setCounterVoiceCredits, subscribeCounterVoiceCredits, type VoiceOption, type VoiceSetState,
} from './counterVoiceSet';

const saved: VoiceSetState = { guideVoice: 'bp_bonnie', slotVoice: 'bp_poppy', slotVoiceEn: 'bp_poppy', updatedAt: null, updatedBy: null };

afterEach(() => resetCounterVoiceCreditsForTest());

describe('声の人の判断', () => {
  it('下拉はその言葉を話す声だけ・並び順は後端のまま', () => {
    const opts: VoiceOption[] = [
      { key: 'bp_poppy', lang: 'ja', labelJa: 'Poppy', engine: 'BYTEPLUS' },
      { key: 'vv_metan', lang: 'ja', labelJa: '四国めたん', engine: 'VOICEVOX', credit: 'VOICEVOX:四国めたん' },
      { key: 'bp_poppy', lang: 'en', labelJa: 'Poppy', engine: 'BYTEPLUS' },
      { key: 'en_dacey', lang: 'en', labelJa: 'Dacey', engine: 'BYTEPLUS' },
    ];
    expect(optionsFor(opts, 'ja').map((o) => o.key)).toEqual(['bp_poppy', 'vv_metan']);
    expect(optionsFor(opts, 'en').map((o) => o.key)).toEqual(['bp_poppy', 'en_dacey']);
  });

  it('🔴 録音があるのは案内＝Bonnie・スロット日英＝Poppy だけ（大王 11-06「没录音的声不能选」）', () => {
    expect(isVoiceRecorded('guideVoice', 'bp_bonnie')).toBe(true);
    expect(isVoiceRecorded('guideVoice', 'bp_poppy')).toBe(false);
    expect(isVoiceRecorded('guideVoice', 'vv_metan')).toBe(false);
    expect(isVoiceRecorded('slotVoice', 'bp_poppy')).toBe(true);
    expect(isVoiceRecorded('slotVoice', 'bp_bonnie')).toBe(false);
    expect(isVoiceRecorded('slotVoiceEn', 'bp_poppy')).toBe(true);
    expect(isVoiceRecorded('slotVoiceEn', 'en_dacey')).toBe(false);
  });

  it('保存で送るのは変えた欄だけ・変えていなければ null', () => {
    expect(changedFields(saved, { guideVoice: 'bp_bonnie', slotVoice: 'bp_poppy', slotVoiceEn: 'bp_poppy' })).toBeNull();
    expect(changedFields(saved, { guideVoice: 'vv_metan', slotVoice: 'bp_poppy', slotVoiceEn: 'en_dacey' }))
      .toEqual({ guideVoice: 'vv_metan', slotVoiceEn: 'en_dacey' });
  });

  it('試聴の録音は public/voice/{key}/ の样句', () => {
    expect(previewUrl('vv_metan', 'ja')).toBe('/voice/vv_metan/sample-ja.mp3');
    expect(previewUrl('bp_poppy', 'en')).toBe('/voice/bp_poppy/sample-en.mp3');
  });

  it('🔴 200 でも中身が音でなければ「無い」（SPA は無いファイルに index.html を返す）', () => {
    expect(isAudioResponse(200, 'audio/mpeg')).toBe(true);
    expect(isAudioResponse(200, 'text/html; charset=utf-8')).toBe(false);
    expect(isAudioResponse(404, 'audio/mpeg')).toBe(false);
    expect(isAudioResponse(200, null)).toBe(false);
  });

  it('最終更新の時刻', () => {
    expect(formatUpdatedAt('2026-10-31T14:05:33.123456')).toBe('2026-10-31 14:05');
    expect(formatUpdatedAt(null)).toBeNull();
  });

  it('待機画面の署名: VOICEVOX を選んでいなければ字なし・同じ人は 1 回', () => {
    expect(idleCreditText([])).toBeNull();
    expect(idleCreditText(null)).toBeNull();
    expect(idleCreditText(['', '  '])).toBeNull();
    expect(idleCreditText(['VOICEVOX:四国めたん'])).toBe('VOICEVOX:四国めたん');
    expect(idleCreditText(['VOICEVOX:四国めたん', 'VOICEVOX:九州そら', 'VOICEVOX:四国めたん'])).toBe('VOICEVOX:四国めたん・VOICEVOX:九州そら');
  });

  it('端末の署名: 旧い後端（credits なし）は前の値のまま・変われば知らせる', () => {
    const l = vi.fn();
    subscribeCounterVoiceCredits(l);
    setCounterVoiceCredits(['VOICEVOX:冥鳴ひまり']);
    expect(getCounterVoiceCredits()).toEqual(['VOICEVOX:冥鳴ひまり']);
    setCounterVoiceCredits(undefined);
    expect(getCounterVoiceCredits()).toEqual(['VOICEVOX:冥鳴ひまり']);
    setCounterVoiceCredits(['VOICEVOX:冥鳴ひまり']);
    expect(l).toHaveBeenCalledTimes(1);
    setCounterVoiceCredits([]);
    expect(getCounterVoiceCredits()).toEqual([]);
    expect(l).toHaveBeenCalledTimes(2);
  });
});
