/**
 * 操作員管理の「ロック解除」札を出す相手（大王 2026-11-16「全按推荐」②）。
 * 時間が来て自然に解けた人には出さない（押しても何も起きない釦を残さない）。
 *
 * @param locks operatorId → 解ける時刻（後端の JST 壁時計 `2026-11-16T10:15:00`）
 * @returns operatorId → 画面に出す「HH:mm」
 */
export function activeLoginLocks(locks: ReadonlyMap<number, string>, nowMs: number): Map<number, string> {
  const out = new Map<number, string>();
  for (const [id, until] of locks) {
    const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?/.exec(until);
    if (!m) continue;
    // 時区を持たない文字列は JST として読む（店の PC の設定に左右されない）
    const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4] - 9, +m[5], +(m[6] ?? 0));
    if (ms > nowMs) out.set(id, `${m[4]}:${m[5]}`);
  }
  return out;
}
