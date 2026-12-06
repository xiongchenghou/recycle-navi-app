/**
 * 予算の算術（純関数）。job を claim した瞬間に1つ作り、
 * 以降のネットワーク呼び出しは必ず `clamp()` を通す — そうすればどの再試行ループも
 * job の寿命を超えられない。
 *
 * 数字の出どころ（仕様書 §4.1）:
 *   180s サーバ側の期限
 *   -45s アップロード（UPLOAD_TIMEOUT_MS）
 *   -25s 紙のコピー（PRINT_BUDGET_MS）
 *   =110s スキャン（SCAN_BUDGET_MS）
 */
export interface Deadline {
  readonly totalMs: number;
  /** 残り ms（負にはならない）。 */
  remaining(): number;
  expired(): boolean;
  /** 希望値と残りの小さいほう。負にはならない。 */
  clamp(preferredMs: number): number;
  /** 子予算を切り出す。親より長くはならず、親とは独立に消費される。 */
  grant(ms: number): Deadline;
}

export function createDeadline(totalMs: number, now: () => number): Deadline {
  const startedAt = now();
  const deadlineAt = startedAt + Math.max(0, totalMs);

  const self: Deadline = {
    totalMs,
    remaining: () => Math.max(0, deadlineAt - now()),
    expired: () => now() >= deadlineAt,
    clamp: (preferredMs: number) => Math.max(0, Math.min(preferredMs, self.remaining())),
    grant: (ms: number) => createDeadline(Math.min(ms, self.remaining()), now),
  };
  return self;
}
