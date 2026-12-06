import type { CashReconcile, ReplenishKind, ReplenishRow } from '../types/cashDaily';
import { differenceClues, signedYen, yen, type CashClueTarget } from './cashDaily';
import { clockTime, settlePrecheck, type StampStep } from './cashDailyPage';
import { LEDGER_NO_FILTER, buildLedgerRows, filterLedgerRows, type LedgerChip } from './cashLedgerTable';

/**
 * 現金日結 v4 の算式の磁貼（大王 2026-10-20「照 v4 做」・D 草稿 v5）。① ＋ ② − ③ ＝ あるはず ／ ④ ／ 差額 を 1 枚ずつ大きく並べる。
 * 各磁貼の下の一行（誰が・何時・何件）をどれにするかと、押したときに何が起きるかをここで決める。金額・件数はサーバの値を渡すだけで、ここでは数えない。
 * PR2: ①② は押すと入力の小窓が開く（画面の塊①②は畳んだ）。② の磁貼の下に「＋入れる／−取り出す／⇄両替」。
 * PR3: ④・差額は全画面の決算台（CashSettleWorkbench）を開く（画面の ④ の塊は畳んだ）。
 */

export type CashTile = 'init' | 'top' | 'spent' | 'counted' | 'diff';

/** 小窓で入れる 2 つ（① 初期資金・② 途中の出し入れ）。画面の塊は畳んだので、押した先は小窓だけ */
export type CashDialogKind = 'init' | 'top';

/** 押して開く窓: ①② の小窓、または ④・差額の決算台（settle・PR3） */
export type CashOpenKind = CashDialogKind | 'settle';

/** 押したときに飛ぶ先（画面の塊の id）の既定。③ は一張一行の明細の表（未記入があるときは tileAction が出納帳の表へ替える） */
export const TILE_TARGET: Record<'spent', string> = {
  spent: 'cash-spent-detail',
};

/** ③ の「未記入 N 件」から飛んだ先で掛ける絞り込み。数える側（countCashMissing）も同じ chip で数える */
export const MISSING_CHIP: LedgerChip = 'miss';

/** 押したときに起きること: ①② は小窓・④ 差額は決算台を開く／③ は画面の塊へ飛ぶ（出納帳の表なら絞り込みつき） */
export type TileAction =
  | { kind: 'dialog'; dialog: CashOpenKind }
  | { kind: 'jump'; id: string; ledgerChip: LedgerChip | null };

/**
 * 磁貼を押したときに起きること。①② は入力の小窓、④・差額は全画面の決算台（PR3）。③ に橙の「未記入 N 件」が出ている日（cashMissing＝countCashMissing）は
 * 出納帳の表（未記入の行が一番上・補記のボタンがある）へ「未記入」で絞って飛ぶ —— 明細の表は記入済みの行しか持たないので、
 * 警告を見て押した先にその伝票が無い。未記入が無ければ既定（TILE_TARGET）のまま絞らない
 */
export function tileAction(tile: CashTile, cashMissing: number): TileAction {
  if (tile === 'init' || tile === 'top') return { kind: 'dialog', dialog: tile };
  if (tile === 'counted' || tile === 'diff') return { kind: 'dialog', dialog: 'settle' };
  if (cashMissing > 0) return { kind: 'jump', id: 'cash-reconcile-anchor', ledgerChip: MISSING_CHIP };
  return { kind: 'jump', id: TILE_TARGET.spent, ledgerChip: null };
}

/** 「ⓘ 説明」の手がかりを押したとき。①② は小窓（塊を畳んだので飛ぶ先が無い）、出納帳は表へ飛ぶだけ（絞らない） */
export function clueAction(target: CashClueTarget): TileAction {
  if (target === 'init' || target === 'top') return { kind: 'dialog', dialog: target };
  return { kind: 'jump', id: 'cash-reconcile-anchor', ledgerChip: null };
}

/**
 * ③ の「未記入」に数える伝票: 印刷済み・出納帳に未記入の<b>現金</b>の伝票だけ。後端の突合（missing）は支払方法を問わず
 * 出納帳の行が無い伝票を全部返すが、後払い（PAY_LATER）は支払うときに出納帳へ入るのが正常で、月結・振込も現金の日結に入らない。
 * 数え方は出納帳の表そのもの —— 行の読み方（buildLedgerRows）と、飛んだ先で掛ける絞り込み（MISSING_CHIP の filterLedgerRows）を
 * そのまま使う。数えた件数と、押して飛んだ先に並ぶ行を食い違わせない（#1020 査読: 後払いが飛んだ先にだけ並んでいた）
 */
export function countCashMissing(rec: CashReconcile | null): number {
  if (!rec) return 0;
  return filterLedgerRows(buildLedgerRows(rec, null), { ...LEDGER_NO_FILTER, chip: MISSING_CHIP }).length;
}

export type InitTileSub =
  | { kind: 'legacy' }
  | { kind: 'carried'; date: string }
  | { kind: 'empty' }
  | { kind: 'set'; time: string; by: string }
  | { kind: 'none' };

/** ① の下の一行。順は塊の注記と同じ（面額なしの旧データ → 前の決算の残り → まだ空）。人が入れた日は「時刻 人」 */
export function initTileSub(p: {
  countsTotal: number; legacy: number | null; carriedFrom: string | null; saving: boolean;
  setAt?: string | null; setBy?: string | null;
}): InitTileSub {
  if (p.legacy !== null) return { kind: 'legacy' };
  if (p.carriedFrom !== null) return { kind: 'carried', date: p.carriedFrom.slice(5).replace('-', '/') };
  if (p.countsTotal === 0) return p.saving ? { kind: 'none' } : { kind: 'empty' };
  const time = clockTime(p.setAt);
  const by = (p.setBy ?? '').trim();
  return time && by ? { kind: 'set', time, by } : { kind: 'none' };
}

export type TopTileSub = { kind: 'none' } | { kind: 'lump' } | { kind: 'some'; count: number; time: string; recKind: ReplenishKind | null };

/**
 * ② の下の一行: 件数と、いちばん遅い記録の時刻・種類（同じ時刻なら後の記録）。種類を返さない古いサーバの記録は種類なし。
 * 額（サーバの累計）があるのに記録の行が無い日（明細の無い旧い分）は「今日はまだ」と言わない —— 額と一行が食い違って見える
 */
export function topTileSub(rows: readonly Pick<ReplenishRow, 'time' | 'kind'>[], topTotal: number): TopTileSub {
  if (rows.length === 0) return topTotal === 0 ? { kind: 'none' } : { kind: 'lump' };
  let last = rows[0];
  let lastTime = clockTime(last.time);
  for (const r of rows.slice(1)) {
    const t = clockTime(r.time);
    if (t >= lastTime) { last = r; lastTime = t; }
  }
  return { kind: 'some', count: rows.length, time: lastTime, recKind: last.kind ?? null };
}

export interface SpentTilePart { key: 'count' | 'suspects' | 'missing'; n: number; warn: boolean }

/** ③ の下の一行の部品: 現金の買取の件数はいつも、要確認の客（分けて開いた束）と未記入の現金の伝票（countCashMissing）は 1 以上のときだけ橙で */
export function spentTileParts(count: number, suspects: number, missing: number): SpentTilePart[] {
  const parts: SpentTilePart[] = [{ key: 'count', n: count, warn: false }];
  if (suspects > 0) parts.push({ key: 'suspects', n: suspects, warn: true });
  if (missing > 0) parts.push({ key: 'missing', n: missing, warn: true });
  return parts;
}

/** ④ を「数えた」と言える線。決算の門（settlePrecheck）と同じ —— ¥0 以下は数えていない */
export function countedShown(countedTotal: number): boolean {
  return settlePrecheck(countedTotal) === null;
}

export type CountedTileSub = 'stampFirst' | 'notYet' | 'doneStamp' | 'done';

/**
 * ④ の下の一行。印紙代の判断は stampStep の結果をそのまま読む（ここで額を決めない）。
 * 決算済みの日（settled）は、取り出した記録（closed.stamp.takenBy）が在るときだけ「印紙代も取り出した」と言う。
 */
export function countedTileSub(countedTotal: number, stamp: StampStep, closedStampTaken: boolean): CountedTileSub {
  if (!countedShown(countedTotal)) return stamp.kind === 'todo' ? 'stampFirst' : 'notYet';
  return stamp.kind === 'done' || (stamp.kind === 'settled' && closedStampTaken) ? 'doneStamp' : 'done';
}

/** ② の額。取り出しが多い日だけ負号を付ける（yen は絶対値なので、そのままだと入れたように読める） */
export function tileTopAmount(topTotal: number): string {
  return topTotal < 0 ? signedYen(topTotal) : yen(topTotal);
}

/** 「ⓘ 説明」の手がかり。数え終わる前の差額（−あるはずの全額）は差額ではないので出さない（出納帳の目印と同じ線） */
export function tileClues(countedTotal: number, difference: number): CashClueTarget[] {
  return countedShown(countedTotal) ? differenceClues(difference) : [];
}

export type DiffTone = 'wait' | 'ok' | 'bad';

/** 差額の磁貼の色: 数える前は灰（−あるはずの全額は差額ではない）、0 は緑、それ以外は赤 */
export function diffTileTone(countedTotal: number, difference: number): DiffTone {
  if (!countedShown(countedTotal)) return 'wait';
  return difference === 0 ? 'ok' : 'bad';
}

export type DiffTileSub =
  | { kind: 'settled'; time: string; by: string }
  | { kind: 'changedAfter'; settledDifference: number }
  | { kind: 'wait' | 'ok' | 'short' | 'over' };

/** 差額の下の一行。決算済みの日は「時刻 人 が決算」、決算の後に直された日は決算したときの差額（いまの差額は大きい数字のほう） */
export function diffTileSub(p: {
  countedTotal: number; difference: number;
  settled: { closedAt: string; closedBy: string; difference: number } | null;
  changesAfter: number;
}): DiffTileSub {
  if (p.settled) {
    return p.changesAfter > 0
      ? { kind: 'changedAfter', settledDifference: p.settled.difference }
      : { kind: 'settled', time: clockTime(p.settled.closedAt), by: p.settled.closedBy };
  }
  if (!countedShown(p.countedTotal)) return { kind: 'wait' };
  if (p.difference === 0) return { kind: 'ok' };
  return { kind: p.difference < 0 ? 'short' : 'over' };
}

/**
 * 下へ送ったときの 44px の細い算式条を出すか。磁貼の列がスクロールの枠の上へ<b>抜けきった</b>ときだけ出す
 * （見えている間・まだ下にある間は出さない）。rootTop＝スクロールの枠の上端（画面の上からなら 0）
 */
export function slimBarVisible(entry: { isIntersecting: boolean; top: number }, rootTop: number): boolean {
  return !entry.isIntersecting && entry.top < rootTop;
}
