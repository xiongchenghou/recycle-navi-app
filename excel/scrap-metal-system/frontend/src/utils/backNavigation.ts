/**
 * 「戻る」を押したときに何をするかを決める純関数。
 *
 * ## なぜ要るのか（大王 2026-08-17）
 *
 * > 全系统都应该有个返回
 * > **不光是手机需要返回，pc也要的哦**，这点你get得到吗？
 *
 * 私は最初これを手機の話として枠にはめたが、根本原因は PC でも全く同じ:
 * `PageTransition.tsx` の `<div key={pathname}>` により、戻ると**モーダルが閉じるのではなく
 * ページごと再マウントされる**。むしろ PC のほうが不便ですらある —— 目線は画面中央に在るのに
 * ブラウザの戻るはウィンドウの左上隅に在る。
 *
 * ## ⚠️ 2026-08-18 に判定の意味が変わった
 *
 * 以前はここが**ボタンを出すかどうか**を決めていた（`idx > 0` のときだけ出す）。
 * それを大王が却下した:
 *
 * > 買掛金管理，ダッシュボード，統計レポート，还有好多好多页面都没有返回按钮，
 * > **这是为什么呢？** … 每个页面的显示位置都不太一样，**窜来窜去的，怎么不统一呢？**
 *
 * 「在ったり無かったり」こそが不満の本体なので、**ボタンは常に出す**ことにした
 * （大王の裁定「照旧显示，没上一页就回首页」）。ここが決めるのは
 * **押したときの行き先**だけになる。
 *
 * 副産物として、実測で見つかっていた 2 つの不具合が同時に消えた:
 * - 新しいタブで `/history` を直開き → 伝票詳細を開くと **`useBackClosesLayer` が
 *   履歴を 1 つ積むので `idx` が 0→1 になり、戻るボタンが凭空出現**。閉じると消えた
 * - 401 の再ログイン・404 の生 `<a>` 遷移の後は `idx` が 0 に戻り、**ボタンが消えた**
 *
 * ## 判定の根拠
 *
 * React Router v6 は `history.state.idx` に**このアプリ内で何番目の画面か**を持たせる。
 * `push` のときだけ +1 し、`replace` では動かない（`@remix-run/router` の実装を確認）。
 * - `idx === 0` … アプリ内に戻り先が無い。ログイン直後の着地・新しいタブで直開き・
 *   ブックマーク・401 再ログイン後がこれ。**ここで `navigate(-1)` するとアプリの外へ出る**
 * - `idx > 0`  … アプリ内に戻り先が在る
 *
 * ⚠️ `idx` は React Router が入れる値なので、**素の `pushState` を混ぜると壊れる**。
 * 混ぜたくなったら `navigate()` を使うこと（`hooks/useBackClosesLayer.ts` はそうしている）。
 *
 * ⚠️ `history.length` では判定できない。ブラウザのタブが持つ履歴全体の長さなので、
 * 別サイトから来ただけで 2 以上になり、「戻る」がアプリの外へ出る口になる。
 */

/** React Router v6 が `window.history.state` に入れている形（必要な分だけ）。 */
export interface RouterHistoryState {
  idx?: unknown;
}

/** アプリ内に戻り先が在るか。 */
export function hasHistoryToGoBack(state: RouterHistoryState | null | undefined): boolean {
  if (!state) return false;
  const idx = state.idx;
  if (typeof idx !== 'number') return false;
  if (!Number.isFinite(idx)) return false;
  return idx > 0;
}

/**
 * 「戻る」を押したときの行き先。
 *
 * - `history` … 1 つ戻る
 * - `home` … 戻り先が無いので**その人の首頁**へ。押した人をアプリの外へ出さないための逃がし
 */
export type BackAction = { kind: 'history' } | { kind: 'home' };

export function decideBackAction(state: RouterHistoryState | null | undefined): BackAction {
  return hasHistoryToGoBack(state) ? { kind: 'history' } : { kind: 'home' };
}
