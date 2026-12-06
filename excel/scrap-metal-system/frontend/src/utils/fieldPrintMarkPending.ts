import type { FieldWorkRef, SlipStatus } from '../types';
import { needsFieldPrintMark } from './fieldLaunch';

/**
 * 印刷済みをまだ外場へ伝えられていないのにタブを閉じた分（#949 査読 P2）。
 * タブが無くなると取り直す人がいなくなり、外場には「送信済」のまま残る —— 閉じる瞬間にここへ移し、
 * useFieldOrderTabs がタブと同じ 15 秒おきに伝え直す（伝わった・ALREADY_FINAL／SLIP_NOT_FOUND で消す）。
 *
 * 置き場は sessionStorage: 伝えるのに使う deviceKey（この PC が外場の班次へ登録した鍵）も sessionStorage にあり、
 * 鍵が消えた後まで残しても伝えられない。1 日を過ぎた分は捨てる（来場は当日だけ）。
 */
export type FieldPrintMarkPending = { workId: string; shiftId: string; slipId: number; actor: number | null; at: number };

const KEY = 'field-print-mark-pending/1';
const MAX_AGE_MS = 24 * 3600_000;

function read(): FieldPrintMarkPending[] {
  try {
    const raw = sessionStorage.getItem(KEY);
    const list = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(list)
      ? list.filter((p): p is FieldPrintMarkPending => !!p && typeof p.workId === 'string' && typeof p.shiftId === 'string' && typeof p.slipId === 'number' && typeof p.at === 'number')
      : [];
  } catch {
    return [];
  }
}

function write(list: FieldPrintMarkPending[]): void {
  try {
    if (list.length === 0) sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, JSON.stringify(list));
  } catch { /* 置けなければ従来どおり（タブを閉じたら伝え直さない）。閉じる操作は止めない */ }
}

/** 閉じるタブのうち、印刷済みをまだ伝えていない分を残す（伝える必要が無いタブは何もしない） */
export function keepFieldPrintMarks(
  tabs: { fieldWork?: FieldWorkRef; slipStatus?: SlipStatus; savedSlipId?: number | null }[],
  actor: number | null,
  now: number = Date.now(),
): void {
  const add = tabs.filter(needsFieldPrintMark).map((t) => ({
    workId: t.fieldWork!.workId, shiftId: t.fieldWork!.shiftId, slipId: t.savedSlipId!, actor, at: now,
  }));
  if (add.length === 0) return;
  const kept = read().filter((p) => !add.some((a) => a.workId === p.workId));
  write([...kept, ...add]);
}

/** その班次で、この操作員が伝え直す分（古すぎる分はここで捨てる） */
export function pendingFieldPrintMarks(shiftId: string, actor: number | null, now: number = Date.now()): FieldPrintMarkPending[] {
  const all = read();
  const fresh = all.filter((p) => now - p.at < MAX_AGE_MS);
  if (fresh.length !== all.length) write(fresh);
  return fresh.filter((p) => p.shiftId === shiftId && p.actor === actor);
}

/** 伝わった・もう伝えられない分を消す */
export function dropFieldPrintMark(workId: string): void {
  const all = read();
  const rest = all.filter((p) => p.workId !== workId);
  if (rest.length !== all.length) write(rest);
}
