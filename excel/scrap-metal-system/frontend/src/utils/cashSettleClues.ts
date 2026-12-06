import type { CancelledReplenishRow, CashReconcile, ReplenishRow } from '../types/cashDaily';
import { differenceClues, type CashClueTarget } from './cashDaily';
import { countedMiscountHints } from './cashDailyPage';
import { buildLedgerRows, type LedgerHint } from './cashLedgerTable';
import { rowKind } from './replenishRecord';

/**
 * 現金日結 v4 PR3「決算台」の手がかりの箱（D 草稿 v5）。差額がどこから来たかの見当を、当たりやすい順に並べる。
 * 🔴 手がかりは目安だけ —— 帳簿にも差額にも効かない。出納帳の行の目印は出納帳の表と<b>同じ判定</b>（buildLedgerRows の hints）を使い、
 * ここで別の基準を作らない（表の印と箱の行が食い違わない）。金額・件数はサーバの値（印紙代の件数も画面で判定しない）。
 *
 * 順: a 未記入の現金伝票（差額と同額）→ b 出納帳の行の目印（二重・伝票を確かめる・入出の逆）→ c ② の記録と同額
 *   → d 印紙代 ¥200 の倍数（件数以内）→ e ④ の数え違い → f いつもの ② → ③ → ①
 */

/** 印紙代 1 件の額（5 万円超の買取 1 件 ¥200。件数はサーバの stampCount） */
export const STAMP_UNIT = 200;
/** a・b は差額と同額の行を全部出すと長くなる日がある（同じ額の伝票が並ぶ）。それぞれ先頭からこの数まで */
export const SETTLE_CLUE_ROW_MAX = 3;

export type SettleClue =
  /** rowKey＝出納帳の表の行の key（lt-row-{rowKey}）。「明細で見る」で飛ぶ先 */
  | { kind: 'missing'; key: string; rowKey: string; slipId: number; slipNo: number | null; customer: string; amount: number }
  | { kind: 'ledger'; key: string; rowKey: string; hint: Exclude<LedgerHint, 'top'>; slipNo: number | null; customer: string; amount: number }
  | { kind: 'record'; key: string; recordId: number | string; recKind: 'IN' | 'OUT'; time: string; amount: number }
  | { kind: 'stamp'; key: string; pieces: number; amount: number; over: boolean }
  | { kind: 'miscount'; key: string; denom: number; pieces: number }
  | { kind: 'fixed'; key: string; target: CashClueTarget };

export type SettleClueState =
  /** 差額がまだ無い（④ を数えていない）: 灰で待つ */
  | { kind: 'wait' }
  /** 差額 0: 緑「差額 0、決算できます」 */
  | { kind: 'ok' }
  | { kind: 'clues'; clues: SettleClue[] };

export interface SettleClueInput {
  /** ④ − あるはず。④ を数えていなければ null（出納帳の目印と同じ線・CashLedgerTable の difference と同じ値を渡す） */
  difference: number | null;
  reconcile: CashReconcile | null;
  /** ② の今日の記録（生きている分） */
  topRows: readonly Pick<ReplenishRow, 'id' | 'time' | 'kind' | 'delta' | 'amount'>[];
  /** ② の取り消した記録。数えない（同じ id が生きている側に残っていても外す） */
  topCancelled?: readonly Pick<CancelledReplenishRow, 'id'>[];
  /** 今日の印紙代の件数（サーバの stampCount）。印紙代の無い日・v2 の日は 0 */
  stampCount: number;
  /**
   * ④ に<b>いま見えている</b>枚数の合計（day.figures.countedTotal）。e の数え違いは ④ の下の目安と同じ countedMiscountHints で止める ——
   * 枚数の無い旧い結算を開くと表は空なのに保存合計の差額が残り、空で押せない欄へ「その行へ戻る」を出してしまう
   */
  shownCountedTotal: number;
}

export function settleClues(input: SettleClueInput): SettleClueState {
  const { difference } = input;
  if (difference === null) return { kind: 'wait' };
  if (difference === 0) return { kind: 'ok' };
  const ad = Math.abs(difference);
  const clues: SettleClue[] = [];

  // a・b: 出納帳の表と同じ目印（buildLedgerRows）。a＝未記入の現金伝票（'top'）、b＝記入済みの行の目印
  if (input.reconcile) {
    const rows = buildLedgerRows(input.reconcile, difference);
    let a = 0;
    for (const r of rows) {
      if (a >= SETTLE_CLUE_ROW_MAX) break;
      if (r.kind === 'missing' && r.slipId !== null && r.hints.includes('top')) {
        clues.push({ kind: 'missing', key: `a-${r.key}`, rowKey: r.key, slipId: r.slipId, slipNo: r.slipNo, customer: r.customer, amount: r.net });
        a++;
      }
    }
    let b = 0;
    for (const r of rows) {
      if (r.kind !== 'ledger') continue;
      for (const h of r.hints) {
        if (b >= SETTLE_CLUE_ROW_MAX || h === 'top') continue;
        clues.push({ kind: 'ledger', key: `b-${r.key}-${h}`, rowKey: r.key, hint: h, slipNo: r.slipNo, customer: r.customer, amount: r.net });
        b++;
      }
    }
  }

  // c: ② の記録（入れる・取り出す。両替は額が動かないので外す・取り消した記録は数えない）と同額
  const cancelled = new Set((input.topCancelled ?? []).map(r => String(r.id)));
  for (const r of input.topRows) {
    if (cancelled.has(String(r.id))) continue;
    const k = rowKind(r);
    if (k === 'EXCHANGE') continue;
    if (Math.abs(r.amount) === ad) {
      clues.push({ kind: 'record', key: `c-${r.id}`, recordId: r.id, recKind: k, time: r.time, amount: Math.abs(r.amount) });
    }
  }

  // d: 印紙代 ¥200 の n 件分（n ≤ 今日の件数）。多い＝取り出し忘れ・少ない＝取り出しすぎ
  if (input.stampCount > 0 && ad % STAMP_UNIT === 0 && ad / STAMP_UNIT <= input.stampCount) {
    clues.push({ kind: 'stamp', key: 'd', pieces: ad / STAMP_UNIT, amount: ad, over: difference > 0 });
  }

  // e: ④ の数え違い（札・硬貨 1 種類の 1〜10 枚分）
  for (const h of countedMiscountHints(input.shownCountedTotal, difference)) {
    clues.push({ kind: 'miscount', key: `e-${h.denom}`, denom: h.denom, pieces: h.pieces });
  }

  // f: いつもの順（② → ③ → ①）
  for (const target of differenceClues(difference)) clues.push({ kind: 'fixed', key: `f-${target}`, target });

  return { kind: 'clues', clues };
}
