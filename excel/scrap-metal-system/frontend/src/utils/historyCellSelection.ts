/**
 * 取引履歴の「セルを囲んで、すぐ合計」（大王 2026-10-20・D 草稿 https://claude.ai/artifact/Gm3NjgEjL433n7CnSt6NrD ）。
 * 開単頁の明細の囲み（slipCellSelection.ts・Q-26）と同じ<b>純粋な表示</b>: 保存・金額計算・store には一切書かない。
 * 左端の勾選（一括操作の「N 件選択中」）とは別の機能で、並べて使う。
 *
 * <h2>大王 10-20 に決めた 3 つ（草稿の三問）</h2>
 * <ol>
 *   <li>小札は表の見出し条の右（開単頁と同じ位置）</li>
 *   <li>作廃の伝票は<b>数えない</b>。小札に「作廃 N 件は除外」と書く</li>
 *   <li>仕入と売りが混ざったら<b>分けて書く</b>（仕入 ¥X（n）売り ¥Y（m）・平均は出さない）。
 *       片方だけなら 合計・平均・個数。文字の列・列をまたぐときは個数だけ</li>
 * </ol>
 *
 * 位置は「伝票 id × 列 id」で持つ（行番号ではない）。一覧を取り直したら呼び出し側が選択を捨てる。
 */
import type { Slip } from '../types';

export interface HistoryCell { slipId: number; col: string }

export interface HistoryCellSelection {
  /** 選んだセル（重複なし・押した順） */
  cells: readonly HistoryCell[];
  /** Shift で広げるときの起点（最後に単独で押した／囲み始めたセル） */
  anchor: HistoryCell;
}

/** 囲めない列（数も字も「値」ではない: 証明書の絵・写真・操作の釦） */
const NOT_SELECTABLE: ReadonlySet<string> = new Set(['idDocument', 'photos', 'actions']);

export function isSelectableHistoryCol(col: string): boolean {
  return !NOT_SELECTABLE.has(col);
}

export function sameHistoryCell(a: HistoryCell, b: HistoryCell): boolean {
  return a.slipId === b.slipId && a.col === b.col;
}

export function historyCellKey(c: HistoryCell): string {
  return `${c.slipId}|${c.col}`;
}

/** 画面に並んでいる順（行＝一覧の順・列＝描いている順）で、2 つのセルを角とする矩形 */
export function historyCellRect(
  a: HistoryCell,
  b: HistoryCell,
  rowIds: readonly number[],
  colIds: readonly string[],
): HistoryCell[] {
  const r0 = rowIds.indexOf(a.slipId);
  const r1 = rowIds.indexOf(b.slipId);
  const c0 = colIds.indexOf(a.col);
  const c1 = colIds.indexOf(b.col);
  if (r0 < 0 || r1 < 0 || c0 < 0 || c1 < 0) return [];
  const cols = colIds.slice(Math.min(c0, c1), Math.max(c0, c1) + 1).filter(isSelectableHistoryCol);
  const out: HistoryCell[] = [];
  for (const slipId of rowIds.slice(Math.min(r0, r1), Math.max(r0, r1) + 1)) {
    for (const col of cols) out.push({ slipId, col });
  }
  return out;
}

/** 囲み（左ボタンで別のセルへ拖す）・Shift＋点: 起点〜このセルを選び直す。起点は動かさない */
export function selectHistoryRange(
  anchor: HistoryCell,
  focus: HistoryCell,
  rowIds: readonly number[],
  colIds: readonly string[],
): HistoryCellSelection | null {
  const cells = historyCellRect(anchor, focus, rowIds, colIds);
  return cells.length ? { cells, anchor } : null;
}

/** Shift＋点。選択が無ければこのセルだけを選び、ここを起点にする */
export function extendHistorySelection(
  sel: HistoryCellSelection | null,
  cell: HistoryCell,
  rowIds: readonly number[],
  colIds: readonly string[],
): HistoryCellSelection | null {
  return selectHistoryRange(sel?.anchor ?? cell, cell, rowIds, colIds);
}

/** Ctrl/⌘＋点: このセルを足す／外す（Excel と同じ）。起点はこのセルへ。全部外れたら null */
export function toggleHistoryCell(sel: HistoryCellSelection | null, cell: HistoryCell): HistoryCellSelection | null {
  const cells = sel?.cells ?? [];
  const has = cells.some(c => sameHistoryCell(c, cell));
  const next = has ? cells.filter(c => !sameHistoryCell(c, cell)) : [...cells, cell];
  return next.length ? { cells: next, anchor: cell } : null;
}

type SummarySlip = Pick<Slip, 'id' | 'status' | 'slipType' | 'totalAmount'>;

export interface HistoryAmountPart { sum: number; count: number }

export type HistoryCellSummary =
  /** 金額の列だけ・仕入か売りの片方だけ */
  | { kind: 'amount'; cellCount: number; sum: number | null; avg: number | null; count: number; voidExcluded: number }
  /** 金額の列だけ・仕入と売りが混ざっている（平均は出さない） */
  | { kind: 'split'; cellCount: number; purchase: HistoryAmountPart; sale: HistoryAmountPart; voidExcluded: number }
  /** 文字の列・列をまたぐ: 値の入っているセルの個数だけ */
  | { kind: 'count'; cellCount: number; count: number; voidExcluded: number };

function hasValue(slip: SummarySlip, col: string): boolean {
  const v = (slip as unknown as Record<string, unknown>)[col];
  return v !== null && v !== undefined && String(v).trim() !== '';
}

export function summarizeHistoryCells(
  sel: HistoryCellSelection,
  slips: readonly SummarySlip[],
): HistoryCellSummary {
  const byId = new Map(slips.map(s => [s.id, s] as const));
  const live = sel.cells.filter(c => byId.has(c.slipId));
  const cellCount = live.length;
  const voidIds = new Set(live.filter(c => byId.get(c.slipId)?.status === 'VOID').map(c => c.slipId));
  const voidExcluded = voidIds.size;
  const counted = live.filter(c => !voidIds.has(c.slipId));

  const amountOnly = live.length > 0 && live.every(c => c.col === 'totalAmount');
  if (!amountOnly) {
    const count = counted.filter(c => hasValue(byId.get(c.slipId) as SummarySlip, c.col)).length;
    return { kind: 'count', cellCount, count, voidExcluded };
  }

  const purchase: HistoryAmountPart = { sum: 0, count: 0 };
  const sale: HistoryAmountPart = { sum: 0, count: 0 };
  for (const c of counted) {
    const slip = byId.get(c.slipId) as SummarySlip;
    const amount = Number(slip.totalAmount);
    if (!Number.isFinite(amount)) continue;
    const part = slip.slipType === 'SALE' ? sale : purchase;
    part.sum += amount;
    part.count += 1;
  }
  if (purchase.count > 0 && sale.count > 0) return { kind: 'split', cellCount, purchase, sale, voidExcluded };
  const one = sale.count > 0 ? sale : purchase;
  return {
    kind: 'amount', cellCount,
    sum: one.count ? one.sum : null,
    avg: one.count ? Math.round(one.sum / one.count) : null,
    count: one.count, voidExcluded,
  };
}
