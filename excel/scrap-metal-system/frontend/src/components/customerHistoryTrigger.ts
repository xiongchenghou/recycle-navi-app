/**
 * 顧客履歴パネルの<b>引き金の印</b>。
 *
 * <h2>なぜ印が要るのか</h2>
 *
 * <p>パネルは「外を押したら閉じる」（大王裁定 2026-09-18）。
 * この判定は `document` の <code>mousedown</code> を<b>捕捉段</b>で見ているので、
 * 引き金の釦を押したときも<b>先に</b>走る。印が無いと:</p>
 *
 * <ol>
 *   <li>外押しの判定が「パネルの外だ」と見て<b>閉じる</b></li>
 *   <li>直後に釦自身の <code>toggleFor</code> が走り、閉じているので<b>開き直す</b></li>
 * </ol>
 *
 * <p>＝ <b>押しても閉じない釦</b>になる。大王が今まさに困っていた形そのものに戻る。</p>
 *
 * <h2>使い方</h2>
 *
 * <pre>&lt;button {...customerHistoryTriggerProps} onMouseDown={...toggleFor(id)}&gt;</pre>
 *
 * <p>⚠️ 属性名を文字列で直に書かないこと —— 片方だけ改名したときに、
 * 例外もテスト失敗も出さずに<b>釦が閉じられなくなる</b>だけで表に出る。</p>
 */
export const CUSTOMER_HISTORY_TRIGGER_ATTR = 'data-customer-history-trigger';

/** 引き金の釦へ展開する属性。JSX 側はこれを撒くだけでよい */
export const customerHistoryTriggerProps = { [CUSTOMER_HISTORY_TRIGGER_ATTR]: '' } as const;
