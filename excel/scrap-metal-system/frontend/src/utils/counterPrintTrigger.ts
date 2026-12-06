import type { CounterPrintSettings } from '../api/counter';
import type { TranslationKey } from '../i18n';

/**
 * 受付端末の画面の「伝票を刷る時機」（大王 2026-11-24 問答卡: 2 档・既定は署名後・全店で 1 つ・管理者が変える・記録を残す）。
 * 判断はここ（JSX に条件を書かない）。刷る側の判断は `counterPrintReadyRevision`（utils/counterStrip.ts）。
 */
export type CounterPrintTrigger = CounterPrintSettings['printTrigger'];

/** 画面の並び（推奨＝署名後を先に） */
export const COUNTER_PRINT_TRIGGERS: readonly CounterPrintTrigger[] = ['SIGNED', 'CONFIRMED'];

export function counterPrintTriggerLabelKey(trigger: string): TranslationKey {
  return trigger === 'SIGNED' ? 'counterPrintTrigger.signed' : 'counterPrintTrigger.confirmed';
}

export function counterPrintTriggerHintKey(trigger: string): TranslationKey {
  return trigger === 'SIGNED' ? 'counterPrintTrigger.signedHint' : 'counterPrintTrigger.confirmedHint';
}

/** 「2026-11-24T12:34:56」→「2026-11-24 12:34」（後端は JST の LocalDateTime をそのまま返す） */
export function formatCounterPrintTriggerTime(at: string | null | undefined): string {
  if (!at) return '—';
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(at);
  return m ? `${m[1]} ${m[2]}` : at;
}

/** 押した档が今と同じ・保存中なら何も送らない */
export function counterPrintTriggerToSend(current: CounterPrintTrigger | null, picked: CounterPrintTrigger, busy: boolean): CounterPrintTrigger | null {
  if (busy || current == null || current === picked) return null;
  return picked;
}
