/**
 * 読み直した値の中身が前と同じなら、前のオブジェクトをそのまま返す（性能体検・静置時の描き直し）。
 *
 * <p>定期的に後端を読み直す store・state は、中身が同じでも新しい配列・オブジェクトを set すると
 * 購読している画面（開単頁など）が丸ごと描き直される。中身を丸ごと比べ、同じなら参照を保つ
 * （#1718 の details-receipt と同じ考え方）。比べるのは JSON で表せる値（API の応答）だけ。</p>
 */
export function keepIfSame<T>(prev: T, next: T): T {
  if (prev === next) return prev;
  return JSON.stringify(prev) === JSON.stringify(next) ? prev : next;
}
