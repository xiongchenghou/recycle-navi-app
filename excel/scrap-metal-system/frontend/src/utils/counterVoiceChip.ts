import type { Locale, TranslationKey } from '../i18n/types';
import { parseVoiceFamiliar } from './counterVoiceFamiliar';

/**
 * iPad 右上の「音声あり／音声なし」札（大王 2026-11-24 問答卡 2 回・D 稿 CuVCq8GW3CpZSKxrPxdgu3）。
 * 客が自分で押す。人が決まる客はその人へ固定（PC の喇叭と同じ表）・決まらない客は今回だけ（決まったらサーバがその人へ移す）。
 * 判断はここだけに置く（受付頁には描画テストが無い・並行窓口の作法 ⑦）。
 */

/** 札の幅（言語ごとに「あり／なし」の長い方で固定・押しても幅が変わらない＝裁定 111）。D 稿の実測値 */
export const COUNTER_VOICE_CHIP_WIDTH_PX: Readonly<Record<Locale, number>> = {
  'ja-JP': 146,
  'zh-CN': 126,
  'en-US': 169,
};

/** 札が出すのは「この受付で実際に声が出るか」。自動の熟客（案内を黙る）も「音声なし」 */
export function counterVoiceChipMuted(display: unknown): boolean {
  return parseVoiceFamiliar(display)?.muted === true;
}

/** 押した直後の手元の向き。サーバの印が押した時のまま（まだ書き換わっていない・保存に失敗した）間だけ効く */
export interface CounterVoiceChipPress {
  sessionId: string;
  muted: boolean;
  /** 押した時のサーバの印（これと違う印が届いたらサーバを信じる —— PC が後で喇叭を押した等） */
  baseline: string;
}

export function counterVoiceBaseline(display: unknown): string {
  return JSON.stringify(parseVoiceFamiliar(display) ?? null);
}

function asObject(display: unknown): Record<string, unknown> {
  if (typeof display === 'string') {
    try {
      const v: unknown = JSON.parse(display);
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
    } catch { return {}; }
  }
  return display && typeof display === 'object' ? { ...(display as Record<string, unknown>) } : {};
}

/**
 * 押した向きをもう使わないか。受付が替わった、またはサーバの印が押した時から一度でも変わった（保存できた・PC が後で押した）。
 * 🔴 true を見たら押した向きを捨てる —— 捨てずに持つと、PC が印を押した時の形へ戻した瞬間に古い向きが蘇る（Codex #1867 指摘 1）。
 */
export function counterVoicePressStale(display: unknown, sessionId: string | null | undefined, press: CounterVoiceChipPress | null): boolean {
  if (!press) return false;
  return !sessionId || press.sessionId !== sessionId || counterVoiceBaseline(display) !== press.baseline;
}

/**
 * 声の判断へ渡す display。押した向きが効いている間は印を差し替える:
 * 黙る＝刻意の静音（PC と同じ・声も効果音も全部・裁定 225）／戻す＝今回は全部言う。
 */
export function applyCounterVoiceChipPress(display: unknown, sessionId: string | null | undefined, press: CounterVoiceChipPress | null): unknown {
  if (!press || counterVoicePressStale(display, sessionId, press)) return display;
  const d = asObject(display);
  d.voiceFamiliar = press.muted ? { muted: true, source: 'PC' } : { muted: false, source: 'ONCE' };
  return d;
}

/** 押した後の一言（浮き層・2.8 秒）。remembered＝その人に記録した／false＝今回だけ（人が決まらない・保存できなかった・テスト） */
export function counterVoiceChipNoticeKey(muted: boolean, remembered: boolean): TranslationKey {
  if (remembered) return muted ? 'counterTablet.voiceChip.notice.remembered.off' : 'counterTablet.voiceChip.notice.remembered.on';
  return muted ? 'counterTablet.voiceChip.notice.once.off' : 'counterTablet.voiceChip.notice.once.on';
}

export const COUNTER_VOICE_CHIP_NOTICE_MS = 2800;
