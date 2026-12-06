import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Slip } from '../types';
import { useDragRangeSelect } from './useDragRangeSelect';
import {
  extendHistorySelection, historyCellKey, isSelectableHistoryCol, sameHistoryCell, selectHistoryRange,
  summarizeHistoryCells, toggleHistoryCell, type HistoryCell, type HistoryCellSelection,
} from '../utils/historyCellSelection';

/** 囲めるセルの印。`<td data-hcell="伝票id|列id">` */
export const HISTORY_CELL_ATTR = 'data-hcell';

function cellOf(target: EventTarget | null): HistoryCell | null {
  if (!(target instanceof Element)) return null;
  const td = target.closest(`td[${HISTORY_CELL_ATTR}]`);
  const raw = td?.getAttribute(HISTORY_CELL_ATTR);
  if (!raw) return null;
  const bar = raw.indexOf('|');
  const slipId = Number(raw.slice(0, bar));
  const col = raw.slice(bar + 1);
  return Number.isInteger(slipId) && isSelectableHistoryCol(col) ? { slipId, col } : null;
}

/** 座標の下のセル。表の外・隙間なら最も近いセル（拖して表の外へ出ても囲みが続く） */
function cellAtPoint(root: HTMLElement | null, x: number, y: number): HistoryCell | null {
  if (!root) return null;
  const el = typeof document.elementFromPoint === 'function' ? document.elementFromPoint(x, y) : null;
  if (el && root.contains(el)) {
    const c = cellOf(el);
    if (c) return c;
  }
  let best: { c: HistoryCell; d: number } | null = null;
  root.querySelectorAll<HTMLElement>(`td[${HISTORY_CELL_ATTR}]`).forEach(td => {
    const c = cellOf(td);
    if (!c) return;
    const r = td.getBoundingClientRect();
    const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    const d = dx * dx + dy * dy;
    if (!best || d < best.d) best = { c, d };
  });
  return (best as { c: HistoryCell; d: number } | null)?.c ?? null;
}

/**
 * 取引履歴の「セルを囲んで、すぐ合計」（大王 2026-10-20）。開単頁の明細の囲み（useSlipCellSelection）と同じ作り:
 * <ul>
 *   <li>点一下＝今までどおり伝票の詳細（行の onClick に触らない）。左ボタンのまま別のセルへ拖す＝囲み（離した後の click は吞むので詳細は開かない）</li>
 *   <li>Shift＋点＝起点から矩形／Ctrl・⌘＋点＝1 セル足す・外す（行の onClick へ届かせない）</li>
 *   <li>Esc は呼び出し側の層の順に載せる（`clear`）。表の外を押す・一覧を取り直す（頁送り・絞り込み・更新）で解除</li>
 *   <li>枠は DOM の属性で塗る。拖している間は state を動かさない（4,000 行の頁を再描画しない）</li>
 * </ul>
 * 張る先は `<tbody>`（`attachBody`）—— 見出しの拖し（列の並べ替え）とは混ざらない。
 * ⚠️ 読み込み中は表ごと骨架へ差し替わる（取り直すたびに `<tbody>` が作り直される）ので、要素は callback ref で受けて
 * 張り直す。ref オブジェクトを渡すだけだと最初の `<tbody>` に張ったまま、2 回目の一覧から囲めなくなる。
 */
export function useHistoryCellSelection(
  slips: readonly Pick<Slip, 'id' | 'status' | 'slipType' | 'totalAmount'>[],
  colIds: readonly string[],
) {
  const [selection, setSelection] = useState<HistoryCellSelection | null>(null);
  const [body, attachBody] = useState<HTMLTableSectionElement | null>(null);
  const bodyRef = useMemo(() => ({ current: body }), [body]);
  const rowIds = useMemo(() => slips.map(s => s.id), [slips]);
  const geo = useRef({ rowIds, colIds });
  geo.current = { rowIds, colIds };

  // 一覧を取り直した（頁送り・絞り込み・更新）・列の出し入れ → 解除
  useEffect(() => { setSelection(null); }, [slips, colIds]);

  const paint = useCallback((sel: HistoryCellSelection | null) => {
    const root = body;
    if (!root) return;
    root.querySelectorAll('[data-cell-selected]').forEach(el => el.removeAttribute('data-cell-selected'));
    if (!sel) return;
    const keys = new Set(sel.cells.map(historyCellKey));
    root.querySelectorAll<HTMLElement>(`td[${HISTORY_CELL_ATTR}]`).forEach(td => {
      if (keys.has(td.getAttribute(HISTORY_CELL_ATTR) ?? '')) td.setAttribute('data-cell-selected', 'true');
    });
  }, [body]);
  const ranging = useRef(false);
  useEffect(() => { if (!ranging.current) paint(selection); }, [selection, paint, slips, colIds]);

  useDragRangeSelect<HistoryCell>({
    enabled: body !== null,
    containerRef: bodyRef,
    cellOf,
    cellAtPoint: (x, y) => cellAtPoint(bodyRef.current, x, y),
    same: sameHistoryCell,
    onStart: (a, f) => { ranging.current = true; paint(selectHistoryRange(a, f, geo.current.rowIds, geo.current.colIds)); },
    onMove: (a, f) => paint(selectHistoryRange(a, f, geo.current.rowIds, geo.current.colIds)),
    onEnd: (a, f) => { ranging.current = false; setSelection(selectHistoryRange(a, f, geo.current.rowIds, geo.current.colIds)); },
    onCancel: () => { ranging.current = false; setSelection(null); paint(null); },
  });

  const hasSelection = selection !== null;
  useEffect(() => {
    if (!hasSelection) return;
    const onDown = (e: MouseEvent) => { if (!bodyRef.current?.contains(e.target as Node)) setSelection(null); };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [hasSelection, bodyRef]);

  /** `<tbody>` へ付ける */
  const handlers = useMemo(() => ({
    // Shift＋点で文字が選ばれないように（押した瞬間に止める）
    onMouseDownCapture: (e: React.MouseEvent) => {
      if (e.button === 0 && e.shiftKey && cellOf(e.target)) e.preventDefault();
    },
    onClickCapture: (e: React.MouseEvent) => {
      if (e.button !== 0) return;
      const cell = cellOf(e.target);
      const toggle = e.ctrlKey || e.metaKey;
      if (cell && (e.shiftKey || toggle)) {
        e.preventDefault();
        e.stopPropagation();                       // 行の onClick（伝票の詳細）へ届かせない
        const { rowIds: r, colIds: c } = geo.current;
        setSelection(s => (toggle ? toggleHistoryCell(s, cell) : extendHistorySelection(s, cell, r, c)));
        return;
      }
      // 普通にセルを押した＝詳細を開く。囲みは解く。左端の勾選・囲めない列（写真・操作の釦）を押しても解かない
      if (cell) setSelection(null);
    },
  }), []);

  const summary = useMemo(() => (selection ? summarizeHistoryCells(selection, slips) : null), [selection, slips]);
  const clear = useCallback(() => setSelection(null), []);
  return { selection, summary, handlers, clear, attachBody };
}
