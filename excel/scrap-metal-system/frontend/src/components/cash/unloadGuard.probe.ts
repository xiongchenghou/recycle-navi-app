import { act, waitFor } from '@testing-library/react';
import { expect } from 'vitest';

/**
 * 「離脱を止める守衛（`beforeunload`）が効いているか」をテストから問うための探針。
 *
 * 🔴 **`await screen.findBy...` は DOM の更新までしか待たない。**
 * 守衛は `useCashCommandOutcomeGuard` の `useEffect`（passive effect）で
 * `window` に登録される。要素が現れた瞬間には**まだ付いていないことがある** ——
 * jsdom の MutationObserver は微任务で走り、React の passive effect は
 * MessageChannel（宏任务）で流れるので、**速い機械ほど**
 * 「DOM は在るのに守衛は未登録」の窓に入りやすい。
 *
 * 2026-09-18 に実際に踏んだ: `PettyCashRefillForm.test.tsx` の
 * 「送信結果不明時は…」が **手元（負荷 5.9）では緑、GitHub Actions だけ赤**。
 * 断言そのものは正しく、待ち方だけが足りていなかった。
 *
 * ⚠️ 「効いている」と「効いていない」で待ち方が逆になる。片方の書き方を
 * もう片方へ流用すると、**緑のまま何も見ていない**テストができる（下記）。
 */

/**
 * 守衛が効いていること。登録されるまで待つ。
 *
 * 探針は毎回 `cancelable` な新しいイベントを投げるので、`waitFor` が
 * 何度回っても副作用は無い（ブラウザは実際には閉じない）。
 */
export async function expectUnloadBlocked(): Promise<void> {
  await waitFor(() => {
    const probe = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(probe);
    expect(probe.defaultPrevented).toBe(true);
  });
}

/**
 * 守衛が効いて**いない**こと。
 *
 * 🔴 **こちらを `waitFor` で書いてはいけない。** 最初の 1 回で通ってしまい、
 * 「この後に登録される守衛」を永久に見逃す（＝偽の緑）。
 * 溜まっている effect を流し切ってから、**1 回だけ**問う。
 */
export async function expectUnloadAllowed(): Promise<void> {
  await act(async () => {});
  const probe = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(probe);
  expect(probe.defaultPrevented).toBe(false);
}
