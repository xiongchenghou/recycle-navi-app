/**
 * 関所の一時停止の判定（V52）。
 *
 * <p>⚠️ <b>期限の正はサーバの時計</b>。ここは表示と、次に方針を取りに行くまでの
 * つなぎのための判定でしかない。端末の時計は狂うし、利用者が変えられる。
 * だから<b>止まっているほうへは寄せない</b> —— 判断がつかない値（null・壊れた文字列）は
 * すべて「稼働中」に倒す。</p>
 */
export function isPaused(pausedUntil: string | null | undefined, now: number = Date.now()): boolean {
  if (!pausedUntil) return false;
  const t = Date.parse(pausedUntil);
  if (!Number.isFinite(t)) return false;   // 壊れた値 → 稼働中（保護する側へ倒す）
  return t > now;
}

/** あと何分で自動復帰するか。停止していなければ 0 */
export function pausedMinutesLeft(pausedUntil: string | null | undefined, now: number = Date.now()): number {
  if (!isPaused(pausedUntil, now)) return 0;
  return Math.max(0, Math.ceil((Date.parse(pausedUntil!) - now) / 60000));
}

/** 「あと2時間15分」のような表示。停止していなければ空文字 */
export function formatPausedLeft(pausedUntil: string | null | undefined, now: number = Date.now()): string {
  const m = pausedMinutesLeft(pausedUntil, now);
  if (m <= 0) return '';
  const h = Math.floor(m / 60);
  const mm = m % 60;
  return h > 0 ? `あと${h}時間${mm}分` : `あと${mm}分`;
}

/** 選べる停止時間。⚠️ 後端の PAUSE_MAX_HOURS(24) を超えない */
export const PAUSE_CHOICES = [
  { hours: 1, label: '1時間' },
  { hours: 4, label: '4時間' },
  { hours: 8, label: '8時間' },
  { hours: 24, label: '24時間' },
] as const;
