/**
 * 取引履歴の日時列を、<b>その伝票自身の日付</b>で描き分ける。
 *
 * <h3>直したもの</h3>
 * <p>旧実装は絞り込みの期間（`timeRange === 'today'`）で形を選んでいた。
 * つまり「今週」で見ると<b>今日の伝票にも年が付く</b>し、「今日」で見ると
 * 日付をまたいだ深夜の伝票が月日だけになる。見ている人にとって
 * 「いつの取引か」は絞り込みの都合ではなく伝票の事実なので、伝票の側で決める。</p>
 */
export type HistoryDateKind = 'today' | 'sameYear' | 'otherYear' | 'invalid';

export function historyDateFace(iso: string | null | undefined, now: Date): HistoryDateKind {
  if (!iso) return 'invalid';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'invalid';
  if (
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate()
  ) {
    return 'today';
  }
  return d.getFullYear() === now.getFullYear() ? 'sameYear' : 'otherYear';
}

/** `toLocaleString` に渡す選択肢。今日は時刻だけ、今年は月日＋時刻、それ以外は年から */
export function historyDateOptions(kind: HistoryDateKind): Intl.DateTimeFormatOptions {
  if (kind === 'today') return { hour: '2-digit', minute: '2-digit' };
  if (kind === 'sameYear') {
    return { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' };
  }
  return { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' };
}
