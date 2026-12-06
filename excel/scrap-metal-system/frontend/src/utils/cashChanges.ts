import type { DayChangeItem } from '../types/cashDaily';

/** 今日の変更の絞り込み（草稿: すべて／理由あり／決算後だけ・既定はすべて） */
export type DayChangeFilter = 'all' | 'reason' | 'afterClose';
export const DAY_CHANGE_FILTERS: readonly DayChangeFilter[] = ['all', 'reason', 'afterClose'];

export function filterDayChanges(items: readonly DayChangeItem[], filter: DayChangeFilter): DayChangeItem[] {
  if (filter === 'reason') return items.filter(i => !!i.reason && i.reason.trim() !== '');
  if (filter === 'afterClose') return items.filter(i => i.afterClose);
  return [...items];
}

/** 見出しの件数（全件・うち決算後） */
export function dayChangeCounts(items: readonly DayChangeItem[]): { total: number; afterClose: number } {
  return { total: items.length, afterClose: items.filter(i => i.afterClose).length };
}

/** 「あるべき残高 ±」を出す行か。式に入らない（経費・精算）・記録から言えない（null）・動いていない（0）行は出さない */
export function showExpectedDelta(item: DayChangeItem): item is DayChangeItem & { expectedDelta: number } {
  return item.expectedDelta !== null && item.expectedDelta !== 0;
}

/** 決算の境目の線を、この行の直後に引くか（すべてを見ているときだけ・最初の精算の行） */
export function isCloseBoundary(item: DayChangeItem, filter: DayChangeFilter): boolean {
  return filter === 'all' && item.kind === 'SETTLE';
}

/** 別の日へ移した行の向きと相手の日（第 7 批）。移した行でない・相手の日が無いときは null */
export function moveDirection(item: DayChangeItem): { dir: 'to' | 'from'; date: string } | null {
  if (!item.otherDate) return null;
  if (item.kind === 'LEDGER_MOVE_OUT' || item.kind === 'EXPENSE_MOVE_OUT') return { dir: 'to', date: item.otherDate };
  if (item.kind === 'LEDGER_MOVE_IN' || item.kind === 'EXPENSE_MOVE_IN') return { dir: 'from', date: item.otherDate };
  return null;
}
