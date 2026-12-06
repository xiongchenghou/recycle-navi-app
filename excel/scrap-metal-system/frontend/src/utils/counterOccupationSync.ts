import type { PlateSide } from './counterPlateSync';

/**
 * 職業を PC と iPad の両側から入れる（大王 2026-09-27「两边录入」・草稿 K・0 承認）。車牌と同じ窓・同じ規則:
 * 正本は受付の display_json の {@code occupation} と {@code plateSync.who.occupation}（最後に書いた側）。
 * 相手が最後に書いた値だけを取り込み、いま選んでいる間は取り込まない。
 */
export interface SyncedOccupation {
  value: string;
  who: PlateSide;
}

const isSide = (v: unknown): v is PlateSide => v === 'OPERATOR' || v === 'CUSTOMER';

/** iPad の display から（書き手の記録が在るときだけ） */
export function occupationFromDisplaySync(display: Record<string, unknown>): SyncedOccupation | null {
  const sync = display['plateSync'];
  const who = sync && typeof sync === 'object' ? (sync as Record<string, unknown>)['who'] : undefined;
  const side = who && typeof who === 'object' ? (who as Record<string, unknown>)['occupation'] : undefined;
  if (!isSide(side)) return null;
  const v = display['occupation'];
  return { value: typeof v === 'string' ? v : '', who: side };
}

/** PC の受付条（後端 {@code CounterPlate}）から */
export function occupationFromSessionView(plate: { occupation?: string; who?: Record<string, string> } | null | undefined):
  SyncedOccupation | null {
  const side = plate?.who?.['occupation'];
  if (!plate || !isSide(side)) return null;
  return { value: plate.occupation ?? '', who: side };
}

/** 取り込む値（取り込まないなら null） */
export function occupationToAdopt(canon: SyncedOccupation | null, local: string, me: PlateSide, busy: boolean): string | null {
  if (!canon || canon.who === me || busy) return null;
  return canon.value !== local ? canon.value : null;
}

/** 知らせるか（前に見た値から、相手の書き込みで変わった） */
export function occupationChangedByOther(before: SyncedOccupation | null, after: SyncedOccupation | null, me: PlateSide): boolean {
  if (!before || !after || after.who === me) return false;
  return before.value !== after.value;
}

/**
 * 主档へ書く申告に、職業の正本（最後の一回）を重ねる。操作員が PC で入れた・直した職業が
 * 顧客主档にも残るように（台帳は後端が同じ正本を読む）。読めない JSON はそのまま返す。
 */
export function withSyncedOccupation(submittedJson: string | null | undefined, synced: SyncedOccupation | null):
  string | null | undefined {
  if (!synced || !synced.value) return submittedJson;
  try {
    const root = submittedJson ? JSON.parse(submittedJson) as Record<string, unknown> : {};
    const declared = (root['declared'] && typeof root['declared'] === 'object' ? root['declared'] : {}) as Record<string, unknown>;
    return JSON.stringify({ ...root, declared: { ...declared, occupation: synced.value } });
  } catch {
    return submittedJson;
  }
}
