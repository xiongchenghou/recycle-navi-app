/**
 * 印刷の前に署名の結び付け（attach-slip）を待った結果から、「紙に署名が無ければ再印刷」を言うかを決める。
 *
 * <p>2026-09-25 PR #289 の独立査読（A）の指摘: 以前は上限（timeout）だけを見ており、結び付けが
 * <b>失敗して終わった</b>ときは「正常に終わった」と区別できず黙っていた。そのときも紙に署名は載らない。</p>
 *
 * @param waited {@link awaitBounded} の戻り値
 * @param linked 結び付けの結果（済んだ・結ぶものが無かった = true / 失敗 = false）。終わっていなければ undefined
 */
export function shouldWarnSignatureMissing(
  waited: 'none' | 'done' | 'timeout',
  linked: boolean | undefined,
): boolean {
  if (waited === 'timeout') return true;
  return waited === 'done' && linked === false;
}
