import { afterEach, describe, expect, it } from 'vitest';
import { fieldUnreachableMs, noteFieldReachFailed, noteFieldReachOk, resetFieldReach, restartFieldReachCount, startFieldReachCount, stopFieldReachCount } from './fieldReach';

afterEach(() => resetFieldReach());

describe('fieldReach（外場の口へ続けてつながらない長さ・D 草稿 v2 b）', () => {
  it('🔴 落ちていなければ、何秒読まなくても 0（変化待ちの 25 秒の間に赤くしない・A 査読）', () => {
    startFieldReachCount();
    expect(fieldUnreachableMs(25_000)).toBe(0);
    expect(fieldUnreachableMs(999_000)).toBe(0);
  });

  it('🔴 落ち始めた時刻から測り、続けて落ちても最初の時刻のまま。通ったら 0', () => {
    startFieldReachCount();
    noteFieldReachFailed('wait', 1000);
    noteFieldReachFailed('wait', 9000);
    expect(fieldUnreachableMs(16_000)).toBe(15_000);
    noteFieldReachOk('wait');
    expect(fieldUnreachableMs(16_000)).toBe(0);
  });

  it('口ごと: 変化待ちが通っても、付帯事実が落ち続けていれば数え続ける', () => {
    startFieldReachCount();
    noteFieldReachFailed('extras', 1000);
    noteFieldReachFailed('wait', 5000);
    noteFieldReachOk('wait');
    expect(fieldUnreachableMs(16_000)).toBe(15_000);
    noteFieldReachOk('extras');
    expect(fieldUnreachableMs(16_000)).toBe(0);
  });

  it('画面へ戻ったら、落ちている口は今から数え直す（裏にいた間は数えない）', () => {
    startFieldReachCount();
    noteFieldReachFailed('poll', 0);
    restartFieldReachCount(60_000);
    expect(fieldUnreachableMs(61_000)).toBe(1000);
  });

  it('読みの輪が動いていなければ 0。数え始めは前の失敗を持ち越さない', () => {
    noteFieldReachFailed('wait', 0);
    expect(fieldUnreachableMs(99_000)).toBe(0);
    startFieldReachCount();
    expect(fieldUnreachableMs(99_000)).toBe(0);
    noteFieldReachFailed('wait', 0);
    stopFieldReachCount();
    expect(fieldUnreachableMs(99_000)).toBe(0);
  });

  it('🔴 いくつかの口が落ちていれば、いちばん早く落ち始めた口から測る', () => {
    startFieldReachCount();
    noteFieldReachFailed('wait', 9000);
    noteFieldReachFailed('extras', 1000);
    noteFieldReachFailed('poll', 5000);
    expect(fieldUnreachableMs(16_000)).toBe(15_000);
    noteFieldReachOk('extras');
    expect(fieldUnreachableMs(16_000)).toBe(11_000);
  });
});
