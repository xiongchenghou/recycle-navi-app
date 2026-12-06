import type { PettyCashEntry } from '../api/cashManagement';

/** 行の同一性。kind + sourceId（表示順や並び替えに依存しない） */
export function pettyEntryKey(entry: Pick<PettyCashEntry, 'kind' | 'sourceId'>): string {
  return `${entry.kind}-${entry.sourceId}`;
}

/** 選べるのは支出行だけ。補充・繰越は合計に混ぜない（設計稿 §3） */
export function selectableKeys(entries: readonly PettyCashEntry[]): string[] {
  return entries.filter(e => e.kind === 'EXPENSE').map(pettyEntryKey);
}

/**
 * 選択の合計。選択集合に残っている古いキー（削除・月替わり）は現在の行に無ければ数えない。
 * 金額は行の現在値を読むので、訂正後も合計が古い金額のまま残らない。
 */
export function summarizeSelection(
  entries: readonly PettyCashEntry[],
  selected: ReadonlySet<string>,
): { count: number; total: number } {
  let count = 0;
  let total = 0;
  for (const e of entries) {
    if (e.kind !== 'EXPENSE' || !selected.has(pettyEntryKey(e))) continue;
    count += 1;
    total += e.amount;
  }
  return { count, total };
}
