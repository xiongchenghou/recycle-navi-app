import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Product, SlipFormItem } from '../types';
import { useDragRangeSelect } from './useDragRangeSelect';
import {
  clampCellSelection, clearIfEdited, extendByKey, extendCellRange, isSelectableCol, selectCellRange, selectedCells,
  summarizeCellSelection, toggleCell,
  type CellRef, type CellSelection,
} from '../utils/slipCellSelection';

function cellOf(target: EventTarget | null): CellRef | null {
  if (!(target instanceof Element)) return null;
  const td = target.closest('td');
  // 正味は入力欄ではなく表示だけのセル（td に data-sel-row / data-sel-col を付けてある）
  if (td?.dataset.selCol !== undefined) {
    const row = Number(td.dataset.selRow);
    const col = Number(td.dataset.selCol);
    return Number.isInteger(row) && isSelectableCol(col) ? { row, col } : null;
  }
  const input = td?.querySelector<HTMLInputElement>('input[data-row][data-col]')
    ?? (target instanceof HTMLInputElement ? target : null);
  if (!input) return null;
  const row = Number(input.dataset.row);
  const col = Number(input.dataset.col);
  return Number.isInteger(row) && isSelectableCol(col) ? { row, col } : null;
}

/** 座標の下のセル。表の外・セルの隙間なら**最も近い**選べるセル（拖して表の外へ出ても選択が続く） */
function cellAtPoint(table: HTMLTableElement | null, x: number, y: number): CellRef | null {
  if (!table) return null;
  const el = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null;
  if (el && table.contains(el)) {
    const c = cellOf(el);
    if (c) return c;
  }
  let best: { c: CellRef; d: number } | null = null;
  const consider = (td: Element | null, c: CellRef | null) => {
    if (!td || !c) return;
    const r = td.getBoundingClientRect();
    const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    const d = dx * dx + dy * dy;
    if (!best || d < best.d) best = { c, d };
  };
  table.querySelectorAll<HTMLInputElement>('input[data-row][data-col]').forEach(i => consider(i.closest('td'), cellOf(i)));
  table.querySelectorAll<HTMLElement>('td[data-sel-row][data-sel-col]').forEach(td => consider(td, cellOf(td)));
  return (best as { c: CellRef; d: number } | null)?.c ?? null;
}

/**
 * 明細の列内セル選択（Q-26）。手勢は 5 つ（④左ボタンのまま別のセルへ拖す＝Alt 不要・2026-10-10）: ①セルを押して Shift+別のセル ②Shift+↑↓ ③Alt+ドラッグ
 * ⑤Ctrl/⌘＋セル＝飛び飛びに足す・もう一度で外す（大王 2026-10-26。①②と重ねられる＝Excel と同じ）。
 * 純粋な表示（統計はいつも items から計算し直す。保存・金額計算・store には触れない）。
 * ハイライトは<b>入力欄へ属性を付ける</b>だけ（描画の props にしない）ので、行の再描画を増やさない。
 * 選択中も入力は止めない: セルに打てば解除、Esc／表の外を押しても解除。
 */
export function useSlipCellSelection(
  tableRef: RefObject<HTMLTableElement | null>,
  items: readonly SlipFormItem[],
  products: readonly Pick<Product, 'name' | 'unit'>[],
  /** 行選択（#611）と同時に持たない。セル選択が始まったら呼ぶ */
  onStart?: () => void,
  /**
   * いま見えているタブか。🔴 SlipForm は全タブ常駐で、隠れたタブも unmount されない。
   * window へ張る監視は見えているタブだけにし、隠れたら選択も解く（別タブの選択・焦点を動かさない）
   */
  isActive = true,
) {
  const [raw, setRaw] = useState<CellSelection | null>(null);
  const selection = useMemo(() => clampCellSelection(raw, items.length), [raw, items.length]);
  const active = useRef<CellRef | null>(null);   // いま焦点のあるセル（Shift+クリック／Shift+↑↓ の起点）
  const dragging = useRef(false);
  const start = useCallback((sel: CellSelection | null) => { setRaw(sel); if (sel) onStart?.(); }, [onStart]);

  const summary = useMemo(() => (selection ? summarizeCellSelection(items, selection, products) : null), [items, selection, products]);

  // ハイライト: 入力欄に data-cell-selected を付け外し（選択が変わったときだけ）
  const paint = useCallback((sel: CellSelection | null) => {
    const table = tableRef.current;
    if (!table) return;
    table.querySelectorAll('[data-cell-selected]').forEach(el => el.removeAttribute('data-cell-selected'));
    if (!sel) return;
    const on = new Set(selectedCells(sel).map(c => `${c.row}|${c.col}`));
    const mark = (el: HTMLElement, row: number, col: number) => {
      const td = el instanceof HTMLTableCellElement ? el : el.closest('td');
      if (on.has(`${row}|${col}`)) td?.setAttribute('data-cell-selected', 'true');
    };
    table.querySelectorAll<HTMLInputElement>('input[data-row][data-col]').forEach(input => mark(input, Number(input.dataset.row), Number(input.dataset.col)));
    table.querySelectorAll<HTMLElement>('td[data-sel-row][data-sel-col]').forEach(td => mark(td, Number(td.dataset.selRow), Number(td.dataset.selCol)));
  }, [tableRef]);
  // 🔴 拖している間は React の state を**一切**更新しない（SlipForm 全体の再描画が dev で約 90ms かかり、
  // 150ms 間引きでも 1 秒に 6 回の長いフレームが出た・2026-10-10 実測）。枠は DOM の属性で即座に動かし、
  // 統計の state は離したときに 1 回だけ。
  const ranging = useRef(false);
  const liveSel = useRef<CellSelection | null>(null);
  useEffect(() => {
    if (ranging.current) return;      // 拖している間は上の paint が動かす
    paint(selection);
  }, [selection, paint, items]);

  const hasSelection = selection !== null;
  useEffect(() => {
    if (!isActive) { dragging.current = false; setRaw(null); return; }
    const stop = () => { dragging.current = false; };
    window.addEventListener('mouseup', stop);
    return () => window.removeEventListener('mouseup', stop);
  }, [isActive]);
  // ④ 左ボタンのまま別のセルへ（Alt 不要）。通用の状態機械に任せ、ここは選択の更新だけ
  useDragRangeSelect<CellRef>({
    enabled: isActive,
    containerRef: tableRef,
    cellOf,
    cellAtPoint: (x, y) => cellAtPoint(tableRef.current, x, y),
    same: (a, b) => a.row === b.row && a.col === b.col,
    onStart: (anchor, focus) => { ranging.current = true; active.current = anchor; const sel = selectCellRange(anchor, focus); liveSel.current = sel; paint(sel); onStart?.(); },
    onMove: (anchor, focus) => { const sel = selectCellRange(anchor, focus); liveSel.current = sel; paint(sel); },
    onEnd: (anchor, focus) => { ranging.current = false; start(selectCellRange(anchor, focus)); },
    onCancel: () => { ranging.current = false; liveSel.current = null; setRaw(null); paint(null); },
  });
  useEffect(() => {
    if (!hasSelection || !isActive) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setRaw(null); };
    const onDown = (e: MouseEvent) => { if (!tableRef.current?.contains(e.target as Node)) setRaw(null); };
    window.addEventListener('keydown', onKey);
    window.addEventListener('mousedown', onDown);
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('mousedown', onDown); };
  }, [hasSelection, isActive, tableRef]);

  /** <table> の捕獲段階（capture）へ付ける。入力欄の onChange・onKeyDown とは競合しない */
  const handlers = useMemo(() => ({
    onFocusCapture: (e: React.FocusEvent) => { const c = cellOf(e.target); if (c) active.current = c; },
    onMouseDownCapture: (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      const cell = cellOf(e.target);
      if (!cell) { return; }
      if (e.shiftKey && active.current) {                      // ① 起点のセル＋Shift＋別のセル
        e.preventDefault();                                    // 入力欄の文字選択へ行かせない
        start(extendCellRange(selection, active.current, cell));
      } else if (e.ctrlKey || e.metaKey) {                     // ⑤ Ctrl/⌘＋セル: 足す・外す（焦点は動かさない）
        e.preventDefault();
        start(toggleCell(selection, active.current, cell));
      } else if (e.altKey) {                                   // ③ Alt+ドラッグの始点
        e.preventDefault();
        dragging.current = true;
        active.current = cell;
        start(selectCellRange(cell, cell));
      } else if (selection) {
        setRaw(null);                                          // 普通に押したら編集へ戻る
      }
    },
    onMouseOver: (e: React.MouseEvent) => {
      if (!dragging.current || e.buttons !== 1) return;
      const cell = cellOf(e.target);
      if (cell) setRaw(s => (s ? selectCellRange(s.anchor, cell) : s));
    },
    onKeyDownCapture: (e: React.KeyboardEvent) => {
      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
      const cell = cellOf(e.target);
      if (e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && cell) {   // ② Shift+↑↓
        e.preventDefault();
        e.stopPropagation();                                   // セル移動の既存ハンドラへ渡さない
        start(extendByKey(selection, active.current ?? cell, e.key === 'ArrowDown' ? 1 : -1, items.length));
        return;
      }
      if (selection && clearIfEdited(e.key, e.ctrlKey || e.metaKey)) setRaw(null);
    },
  }), [selection, items.length, start]);

  return { selection, summary, handlers, clear: useCallback(() => setRaw(null), []) };
}
