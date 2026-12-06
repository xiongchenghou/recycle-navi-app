/**
 * 「クリア」の確認ダイアログを出すかどうか。
 *
 * <p><b>なぜ設定にしたか。</b> 伝票を打ち直すたびに確認が出るのは、
 * 一日に何十枚も切る現場では純粋な邪魔になる（大王の指摘 2026-08-16）。</p>
 *
 * <p><b>なぜ判定をここに置くか。</b> 設定画面群は描画テストを持たない
 * （`AppearanceSettingsPage.tsx` の冒頭が「判定を画面に書くな」と明記している）。
 * 画面に <code>if</code> を書くと誰も守れないので、純関数にしてテストで固定する。</p>
 *
 * <p>⚠️ <b>消毒は安全側へ倒す。</b> `useLayoutStore` の persist には
 * version も migrate も無いので、古い版・壊れた値・手で書き換えられた値が
 * localStorage に残り続ける。<b>「確認を出さない」と断言できるとき以外は必ず出す</b> —
 * クリアは取り消せない操作で、確認を飛ばして失うほうが、
 * 余分に一度確認するより明らかに損が大きい。</p>
 */

/**
 * 保存された値から「確認を省略してよいか」を決める。
 *
 * ```
 * shouldSkipClearConfirm(true)     → true   // 明示的に true のときだけ
 * shouldSkipClearConfirm(false)    → false
 * shouldSkipClearConfirm(undefined)→ false  // 未設定＝既定は「出す」
 * shouldSkipClearConfirm('true')   → false  // 文字列は信用しない
 * shouldSkipClearConfirm(1)        → false
 * ```
 */
export function shouldSkipClearConfirm(raw: unknown): boolean {
  return raw === true;
}

/**
 * クリアの確認を出すか。`shouldSkipClearConfirm` の裏返しだが、
 * 呼び出し側が二重否定を書かなくて済むように用意する
 * （`if (!shouldSkip(...))` は読み違えやすい）。
 */
export function shouldShowClearConfirm(raw: unknown): boolean {
  return !shouldSkipClearConfirm(raw);
}

/** 取り消し用トーストの表示時間（ミリ秒）。既定の4秒では押す間が無い */
export const CLEAR_UNDO_DURATION_MS = 8000;
