import { describe, expect, it } from 'vitest';
import { jaJP } from '../i18n/locales/ja-JP';
import { zhCN } from '../i18n/locales/zh-CN';
import { enUS } from '../i18n/locales/en-US';
import { isFamiliarSilent } from './counterVoiceFamiliar';
import { counterVoicePressStale,
  applyCounterVoiceChipPress, counterVoiceBaseline, counterVoiceChipMuted, counterVoiceChipNoticeKey,
  COUNTER_VOICE_CHIP_NOTICE_MS, COUNTER_VOICE_CHIP_WIDTH_PX,
} from './counterVoiceChip';

const plain = JSON.stringify({ mode: 'PURCHASE' });
const auto = JSON.stringify({ voiceFamiliar: { muted: true, source: 'AUTO' } });

describe('iPad 音声札（大王 11-24）', () => {
  it('札は実際に声が出るかを出す: 自動の熟客も「音声なし」', () => {
    expect(counterVoiceChipMuted(plain)).toBe(false);
    expect(counterVoiceChipMuted(auto)).toBe(true);
    expect(counterVoiceChipMuted(null)).toBe(false);
  });

  it('「なし」を押すと刻意の静音（声も効果音も全部・PC の喇叭と同じ）になる', () => {
    const d = applyCounterVoiceChipPress(plain, 's1', { sessionId: 's1', muted: true, baseline: counterVoiceBaseline(plain) });
    expect(isFamiliarSilent(d)).toBe(true);
    expect(counterVoiceChipMuted(d)).toBe(true);
    // 押していない状態は刻意の静音ではない
    expect(isFamiliarSilent(plain)).toBe(false);
  });

  it('自動の熟客が「あり」を押すと、今回は全部言う', () => {
    const d = applyCounterVoiceChipPress(auto, 's1', { sessionId: 's1', muted: false, baseline: counterVoiceBaseline(auto) });
    expect(counterVoiceChipMuted(d)).toBe(false);
    expect(isFamiliarSilent(d)).toBe(false);
  });

  it('別の受付には効かない（次の客へ持ち越さない）', () => {
    const press = { sessionId: 's1', muted: true, baseline: counterVoiceBaseline(plain) };
    expect(applyCounterVoiceChipPress(plain, 's2', press)).toBe(plain);
    expect(applyCounterVoiceChipPress(plain, null, press)).toBe(plain);
  });

  it('サーバの印が押した時から変わればサーバを信じる（保存できた・PC が後で押した）', () => {
    const press = { sessionId: 's1', muted: true, baseline: counterVoiceBaseline(plain) };
    const pcPlay = JSON.stringify({ voiceFamiliar: { muted: false, source: 'PC' } });
    expect(applyCounterVoiceChipPress(pcPlay, 's1', press)).toBe(pcPlay);
    expect(counterVoiceChipMuted(applyCounterVoiceChipPress(pcPlay, 's1', press))).toBe(false);
  });

  it('保存に失敗して印が変わらない間は、押した向きのまま', () => {
    const press = { sessionId: 's1', muted: true, baseline: counterVoiceBaseline(plain) };
    // 輪詢で同じ印の新しい display が届いても（他の欄だけ変わる）押した向きは残る
    const polled = JSON.stringify({ mode: 'PURCHASE', step: 'SIGN' });
    expect(isFamiliarSilent(applyCounterVoiceChipPress(polled, 's1', press))).toBe(true);
  });

  it('押した向きは、受付が替わるかサーバの印が一度でも変われば捨てる（Codex #1867 指摘 1）', () => {
    const before = JSON.stringify({ voiceFamiliar: { muted: false, source: 'AUTO' } });
    const after = JSON.stringify({ voiceFamiliar: { muted: false, source: 'ONCE' } });
    const press = { sessionId: 's1', muted: true, baseline: counterVoiceBaseline(before) };
    expect(counterVoicePressStale(before, 's1', press)).toBe(false);
    expect(counterVoicePressStale(after, 's1', press)).toBe(true);
    expect(counterVoicePressStale(before, 's2', press)).toBe(true);
    expect(counterVoicePressStale(before, null, press)).toBe(true);
    expect(counterVoicePressStale(before, 's1', null)).toBe(false);
  });
  it('一言は「記録した」と「今回は」を分ける', () => {
    expect(counterVoiceChipNoticeKey(true, true)).toBe('counterTablet.voiceChip.notice.remembered.off');
    expect(counterVoiceChipNoticeKey(false, true)).toBe('counterTablet.voiceChip.notice.remembered.on');
    expect(counterVoiceChipNoticeKey(true, false)).toBe('counterTablet.voiceChip.notice.once.off');
    expect(counterVoiceChipNoticeKey(false, false)).toBe('counterTablet.voiceChip.notice.once.on');
    expect(jaJP[counterVoiceChipNoticeKey(true, false)]).toContain('今回は');
    expect(COUNTER_VOICE_CHIP_NOTICE_MS).toBe(2800);
  });

  it('三言語とも文言が在り、幅は D 稿の値（押しても幅が変わらない）', () => {
    for (const m of [jaJP, zhCN, enUS] as Array<Record<string, string>>) {
      for (const k of ['on', 'off', 'aria', 'notice.remembered.off', 'notice.remembered.on', 'notice.once.off', 'notice.once.on']) {
        expect(m[`counterTablet.voiceChip.${k}`], k).toBeTruthy();
      }
    }
    expect(COUNTER_VOICE_CHIP_WIDTH_PX).toEqual({ 'ja-JP': 146, 'zh-CN': 126, 'en-US': 169 });
  });
});
