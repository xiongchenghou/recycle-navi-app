import type { Product, SlipFormItem } from '../types';
import { entryItemUnit } from './slipEntryUnits';

/**
 * 明細の「列内セル選択」の統計（Q-26・大王 2026-10-08）。Excel の選択即統計と同じ<b>純粋な表示</b>:
 * 保存データ・金額計算・store には一切書かない。行番号の「行選択」（slipRowSelection.ts）とは別の機能で、並べて使う。
 * 手勢: ①セルを押して Shift+別のセル ②Shift+↑↓ ③Alt+ドラッグ ④Ctrl/⌘＋セル（飛び飛びに足す・外す・大王 2026-10-26）。
 * 列をまたいで選んでもよいが、合計・平均は 1 列だけのとき（またげば個数だけ）—— 合計条の形はそのまま。
 */

export interface CellRef { row: number; col: number }
export interface CellSelection {
  anchor: CellRef;
  focus: CellRef;
  /**
   * Ctrl/⌘＋点で先に選んであったセル（Excel の「前の範囲」）。選択＝ base ∪ 起点〜終点の矩形。
   * Shift で広げるのは矩形だけで、base は残る
   */
  base?: readonly CellRef[];
}

const sameCell = (a: CellRef, b: CellRef) => a.row === b.row && a.col === b.col;

/** 選べる列。col は SlipForm の input[data-col]。品名(0)は数ではないので選べない */
export const CELL_COLS: ReadonlyArray<{ col: number; field: 'grossWeight' | 'emptyWeight' | 'dustRate' | 'weightDeduction' | 'netWeight' | 'unitPrice' | 'amount' }> = [
  { col: 1, field: 'grossWeight' },
  { col: 2, field: 'emptyWeight' },
  { col: 3, field: 'dustRate' },
  { col: 4, field: 'weightDeduction' },
  { col: 4.5, field: 'netWeight' },   // 正味は表示だけのセル（td[data-sel-col]）。並びは重量引きと単価の間
  { col: 5, field: 'unitPrice' },
  { col: 6, field: 'amount' },
];
const FIELD_OF = new Map(CELL_COLS.map(c => [c.col, c.field] as const));

export function isSelectableCol(col: number): boolean { return FIELD_OF.has(col); }

export function selectCellRange(anchor: CellRef, focus: CellRef): CellSelection { return { anchor, focus }; }

/** 選んでいるセル（重なりなし）。base が先、矩形は行・列の順 */
export function selectedCells(sel: CellSelection): CellRef[] {
  const r0 = Math.min(sel.anchor.row, sel.focus.row);
  const r1 = Math.max(sel.anchor.row, sel.focus.row);
  const c0 = Math.min(sel.anchor.col, sel.focus.col);
  const c1 = Math.max(sel.anchor.col, sel.focus.col);
  const out: CellRef[] = [...(sel.base ?? [])];
  for (let row = r0; row <= r1; row++) {
    for (const { col } of CELL_COLS) if (col >= c0 && col <= c1) out.push({ row, col });
  }
  return out.filter((c, i) => out.findIndex(x => sameCell(x, c)) === i);
}

/** Shift＋点: 矩形の起点は動かさず終点だけ。Ctrl で足してあったセルは残す */
export function extendCellRange(sel: CellSelection | null, current: CellRef, cell: CellRef): CellSelection {
  return { ...sel, anchor: sel?.anchor ?? current, focus: cell };
}

/**
 * Ctrl/⌘＋点: このセルを足す／外す（Excel と同じ）。選択が無ければ、いま焦点のあるセルも一緒に選ぶ。
 * 外したら、残りの最後のセルを次の Shift の起点にする。全部外れたら null
 */
export function toggleCell(sel: CellSelection | null, current: CellRef | null, cell: CellRef): CellSelection | null {
  const cells = sel ? selectedCells(sel) : current && !sameCell(current, cell) ? [current] : [];
  if (cells.some(c => sameCell(c, cell))) {
    const rest = cells.filter(c => !sameCell(c, cell));
    const last = rest[rest.length - 1];
    return last ? { anchor: last, focus: last, base: rest } : null;
  }
  return { anchor: cell, focus: cell, base: cells };
}

export function moveFocus(cell: CellRef, delta: number, rowCount: number): CellRef {
  return { row: Math.max(0, Math.min(rowCount - 1, cell.row + delta)), col: cell.col };
}

/** Shift+↑↓: 起点は動かさず終点を 1 行ずつ。選択が無ければ「いまのセル」を起点にする */
export function extendByKey(sel: CellSelection | null, current: CellRef, delta: 1 | -1, rowCount: number): CellSelection | null {
  if (rowCount <= 0) return sel;
  const anchor = sel?.anchor ?? current;
  const focus = moveFocus(sel?.focus ?? current, delta, rowCount);
  return { ...sel, anchor, focus };
}

/** 打鍵が「編集」なら選択を解除する（矢印・Tab・Enter・修飾キーだけは解除しない。コピーも編集ではない） */
export function clearIfEdited(key: string, ctrlOrMeta: boolean): boolean {
  if (ctrlOrMeta) return key.toLowerCase() === 'v' || key.toLowerCase() === 'x';
  if (key === 'Backspace' || key === 'Delete') return true;
  return key.length === 1;
}

/** 行数が減ったあとの選択（範囲外は落とす）。全部範囲外なら null */
export function clampCellSelection(sel: CellSelection | null, rowCount: number): CellSelection | null {
  if (!sel) return null;
  const base = sel.base?.filter(c => c.row < rowCount);
  const keep = base && base.length ? { base } : {};
  if (sel.anchor.row < rowCount && sel.focus.row < rowCount) {
    return base?.length === (sel.base?.length ?? 0) ? sel : { anchor: sel.anchor, focus: sel.focus, ...keep };
  }
  if (Math.min(sel.anchor.row, sel.focus.row) >= rowCount) {
    const last = base?.[base.length - 1];
    return last ? { anchor: last, focus: last, base } : null;
  }
  return { anchor: { ...sel.anchor, row: Math.min(sel.anchor.row, rowCount - 1) }, focus: { ...sel.focus, row: Math.min(sel.focus.row, rowCount - 1) }, ...keep };
}

export interface CellSelectionSummary {
  /** 選んだセルの数（空も含む） */
  cellCount: number;
  /** 数の入っているセルの数＝「個数」 */
  numericCount: number;
  sum: number | null;
  avg: number | null;
  unit: 'kg' | '円' | '%' | string | null;
  /** 列をまたぐ・単位が混ざるときは合計・平均を出さず個数だけ */
  countOnly: boolean;
}

function num(text: string | undefined): number | null {
  if (!text || !text.trim()) return null;
  const v = Number(text);
  return Number.isFinite(v) ? v : null;
}
const hundredths = (values: number[]) => values.reduce((a, v) => a + Math.round(v * 100), 0);

export function summarizeCellSelection(
  items: readonly SlipFormItem[],
  sel: CellSelection,
  products: readonly Pick<Product, 'name' | 'unit'>[],
): CellSelectionSummary {
  const cells = selectedCells(sel).filter(c => c.row >= 0 && c.row < items.length);
  const cellCount = cells.length;
  const values: { v: number; unit: string }[] = [];
  for (const { row: r, col } of cells) {
    const field = FIELD_OF.get(col);
    if (!field) continue;
    const v = num(items[r][field]);
    if (v === null) continue;
    const unit = field === 'grossWeight' || field === 'netWeight' ? entryItemUnit(items[r], products)
      : field === 'unitPrice' || field === 'amount' ? '円' : field === 'dustRate' ? '%' : 'kg';
    values.push({ v, unit });
  }
  const units = new Set(values.map(x => x.unit));
  const countOnly = new Set(cells.map(c => c.col)).size !== 1 || units.size > 1;
  if (countOnly || values.length === 0) {
    return { cellCount, numericCount: values.length, sum: null, avg: null, unit: !countOnly && units.size === 1 ? [...units][0] : null, countOnly };
  }
  const total = hundredths(values.map(x => x.v));
  return {
    cellCount, numericCount: values.length, sum: total / 100,
    avg: Math.round(total / values.length) / 100, unit: [...units][0], countOnly: false,
  };
}
