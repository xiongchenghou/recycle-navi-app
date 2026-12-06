/**
 * 商品選択の ▲▼ を<b>直近の改定だけ</b>に出す（大王 2026-09-26 問答卡「只显示 7 天内的改价，保留红蓝」）。
 *
 * <h2>なぜ</h2>
 * `products.price_direction` は一度立つと二度と消えない。本番（09-26 只読）で在用 64 品目のうち
 * 54 品目に矢印が付いていて、18 品目は 30 日以上前の改定だった —— 「今日どれが動いたか」を読む印が、
 * 過去の改定の履歴で埋まって読めなくなっていた。
 *
 * <p>赤▲青▼そのものは配色宪法の例外 1 号（相場の慣例）で、色は変えない。変えるのは「いつまで出すか」だけ。</p>
 *
 * <p>🔴 <b>時刻が分からない矢印は出さない。</b>改定履歴の無い品目で古い矢印を出し続けると、
 * この修正の意味が無くなる。</p>
 */
export const RECENT_PRICE_CHANGE_DAYS = 7;

export function recentPriceDirection(
  direction: string | null | undefined,
  changedAt: string | null | undefined,
  now: Date,
  days: number = RECENT_PRICE_CHANGE_DAYS
): 'up' | 'down' | null {
  if (direction !== 'up' && direction !== 'down') return null;
  if (!changedAt) return null;
  const at = new Date(changedAt).getTime();
  if (Number.isNaN(at)) return null;
  const age = now.getTime() - at;
  if (age > days * 24 * 60 * 60 * 1000) return null;
  return direction;
}
