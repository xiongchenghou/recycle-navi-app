/**
 * 外場の口へ「続けてつながらない」長さ（D 草稿 v2 b・大王 10-19）。
 * 🔴 「最後に読めてから」では測らない —— #908 以後は変化があるときだけ読み、外場が静かなら変化待ちが 25 秒で戻るまで
 * 付帯事実を読まない。最後に読めた時刻から測ると、つながっているのに 25 秒のうち 10 秒ほど赤くなり、署名を飛ばす釦を不要に出す（A 査読）。
 * だから読みが「失敗し始めた時刻」を口ごと（変化待ち・付帯事実・巡回）に持ち、その口が 1 回でも成功したら消す
 * （変化待ちの 25 秒の空振りも成功）。どれか 1 つの口が 15 秒以上失敗し続けていれば「つながらない」。
 * 画面の再描画は呼び手（useFieldReturnStuck）が受け持つ。ここは時刻を持つだけ（保存しない・画面を開き直せば数え直す）。
 */
export type FieldReachChannel = 'wait' | 'extras' | 'poll';

const failingSince = new Map<FieldReachChannel, number>();
let counting = false;

/** 数え始める（読みの輪が動き出した）。前の失敗は持ち越さない */
export function startFieldReachCount(): void {
  counting = true;
  failingSince.clear();
}

/** 画面へ戻った（裏では読まない）: 失敗中の口は今から数え直す —— 裏にいた間を「つながらない」に数えない */
export function restartFieldReachCount(now: number = Date.now()): void {
  for (const channel of failingSince.keys()) failingSince.set(channel, now);
}

/** 読みの輪が止まった（ログアウト・外場を映さない操作員） */
export function stopFieldReachCount(): void {
  counting = false;
  failingSince.clear();
}

/** その口の読みが落ちた（続けて落ちている間は最初の時刻のまま） */
export function noteFieldReachFailed(channel: FieldReachChannel, now: number = Date.now()): void {
  if (!failingSince.has(channel)) failingSince.set(channel, now);
}

/** その口の読みが通った */
export function noteFieldReachOk(channel: FieldReachChannel): void {
  failingSince.delete(channel);
}

/**
 * 続けてつながらない長さ（ms）。読みの輪が動いていなければ 0 —— 時間では赤くしない
 * （取り消しを押して届かなければ、その失敗で赤くなる）
 */
export function fieldUnreachableMs(now: number = Date.now()): number {
  if (!counting) return 0;
  let oldest = now;
  for (const since of failingSince.values()) oldest = Math.min(oldest, since);
  return Math.max(0, now - oldest);
}

/** テスト用 */
export function resetFieldReach(): void {
  failingSince.clear();
  counting = false;
}
