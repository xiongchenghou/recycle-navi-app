// C4 (Task 17): what tapping the LEFT (edit) zone of a C-Detail item row does, and whether the
// row's delete column should exist at all. One weighing → straight to its value ('edit'); several
// → open the existing chooser for which 回目 (C3, unchanged) ('choose'). A read-only visit collapses
// both shapes to 'readonly': the row stays viewable (C-F2b — 明細の確認は見られます), it just shows
// no edit affordance and (in the component) no delete column at all.
export function detailRowAction(row, readOnly) {
  if (readOnly) return 'readonly';
  return row.weights.length > 1 ? 'choose' : 'edit';
}
