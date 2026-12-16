const mb = (bytes: number) => (bytes / 1_048_576).toFixed(1);

/** 落としている途中の一言（「45%（0.4 / 0.9MB）」）。全体の大きさが分からない応答では、届いた分だけ */
export function downloadProgressLabel(e: { loaded: number; total?: number }): string {
  if (!e.total || e.total < e.loaded) return `${mb(e.loaded)}MB`;
  return `${Math.floor((e.loaded / e.total) * 100)}%（${mb(e.loaded)} / ${mb(e.total)}MB）`;
}
