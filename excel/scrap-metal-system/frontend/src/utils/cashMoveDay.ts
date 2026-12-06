import type { CashSpentRow } from '../types/cashDaily';
import type { LedgerTableRow } from './cashLedgerTable';

/**
 * 現金日結 v3 ③「別の日へ移す」（大王 2026-10-18 第 7 批・跨日挪账 草稿 v1）の純関数。
 * 🔴 範囲（今日から 31 日前まで・未来は不可・同じ日は不可）と束をまとめて移す判定は<b>サーバ</b>が最後に決める。
 * ここは画面で先に選べなくする・見込みを見せるだけ（見込みの額は束の実付額の合計。確定の額は「今日の変更」に出る）。
 */

/** 今日から何日前まで移せるか（サーバ MOVE_DAY_MAX_BACK と同じ） */
export const MOVE_DAY_MAX_BACK = 31;

/** 理由の 3 つの候補（草稿のとおり。「その他」は自分で書く） */
export const MOVE_REASON_KEYS = ['paidEarlier', 'wrongDate', 'other'] as const;
export type MoveReasonKey = typeof MOVE_REASON_KEYS[number];

/** YYYY-MM-DD に n 日足す（暦の計算だけ・時区に依らない） */
export function addDays(iso: string, n: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}

/** 移す先として選べるか */
export function canMoveTo(source: string, target: string, today: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(target) && target !== source && target <= today && target >= addDays(today, -MOVE_DAY_MAX_BACK);
}

/** 日付の早押し: 元の日の 3 日前〜前日、と翌日（今日まで）。選べない日は出さない */
export function moveDateChips(source: string, today: string): string[] {
  return [-3, -2, -1, 1].map(n => addDays(source, n)).filter(d => canMoveTo(source, d, today));
}

/** 既定は前日（選べなければ未選択） */
export function defaultMoveTarget(source: string, today: string): string | null {
  const d = addDays(source, -1);
  return canMoveTo(source, d, today) ? d : null;
}

/**
 * 一緒に移る行（同じ束＝続き伝票の 1 回の取引）。束の情報は ③ の行（spentRows）が持つ。分からなければその行だけ。
 * 現金の出納帳の行だけが対象（経費・販売・未記入は束を持たない）
 */
export function moveGroup(rows: LedgerTableRow[], r: LedgerTableRow, spentRows: CashSpentRow[]): LedgerTableRow[] {
  if (r.kind !== 'ledger' || r.slipId === null) return [r];
  const headOf = new Map(spentRows.map(s => [s.slipId, s.bundle?.headSlipId ?? s.slipId] as const));
  const head = headOf.get(r.slipId);
  if (head === undefined) return [r];
  const group = rows.filter(x => x.kind === 'ledger' && x.cash && x.slipId !== null && headOf.get(x.slipId) === head);
  return group.some(x => x.key === r.key) ? group : [r, ...group];
}

/** 束の実付額の合計（元の日のあるべき残高は +、移す先は −、の見込み） */
export const moveGroupNet = (group: LedgerTableRow[]) => group.reduce((s, x) => s + x.net, 0);
