/**
 * 進行中の処理が<b>終わるのを、上限つきで</b>待つ。
 *
 * <p>使い道: 「印刷・出納帳へ記入」で、受付の署名を伝票へ結ぶ要求（attach-slip）が終わる前に
 * 印刷用 PDF を取りに行くと、<b>署名の無い紙</b>が出る（2026-09-25 本番 No.100031 で実測:
 * PDF 要求 19:16:07.496・結び付けの確定 07.533）。印刷の前にここで待つ。</p>
 *
 * <p>🔴 <b>印刷を止めない。</b> 結び付けが失敗しても（reject）・遅くても（上限）待ちは解け、印刷は進む。
 * 客の前で紙が出ないほうが、署名の無い紙が出るより悪い。どちらだったかは戻り値で返すので、
 * 呼ぶ側が画面で言うこと（自動で降格したことを黙らない）。</p>
 *
 * @returns 'none' = 待つものが無かった / 'done' = 終わった（成功・失敗とも）/ 'timeout' = 上限に達した
 */
export async function awaitBounded(
  pending: Promise<unknown> | null | undefined,
  timeoutMs: number,
): Promise<'none' | 'done' | 'timeout'> {
  if (!pending) return 'none';
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), timeoutMs);
  });
  const settled = pending.then(() => 'done' as const, () => 'done' as const);
  try {
    return await Promise.race([settled, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
