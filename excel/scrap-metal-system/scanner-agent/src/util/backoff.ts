/** 指数バックオフ（純関数）。時計にも乱数にも依存しない — random は引数で渡す。 */

export interface BackoffOptions {
  baseMs: number;
  capMs: number;
  /** 0〜1。0.2 なら公称値の ±20% に散らす。既定 0（散らさない）。 */
  jitterRatio?: number;
  random?: () => number;
}

export function backoffDelay(attempt: number, opts: BackoffOptions): number {
  const n = Math.max(0, Math.floor(attempt));
  const nominal = Math.min(opts.capMs, opts.baseMs * 2 ** n);
  const ratio = opts.jitterRatio ?? 0;
  if (ratio <= 0) return Math.round(nominal);
  const r = (opts.random ?? Math.random)();
  const factor = 1 + (r * 2 - 1) * ratio;
  return Math.max(0, Math.round(nominal * factor));
}

/** スキャンの再試行: 2s → 4s → 8s（仕様書 §4.2）。散らさない — 相手は1台しか居ない。 */
export const SCAN_BACKOFF: BackoffOptions = Object.freeze({ baseMs: 2000, capMs: 8000, jitterRatio: 0 });

/** クラウド API の再試行: 1.5s → 3 → 6 → 12 → 24 → 30s 上限、±20% で散らす。 */
export const API_BACKOFF: BackoffOptions = Object.freeze({ baseMs: 1500, capMs: 30000, jitterRatio: 0.2 });
