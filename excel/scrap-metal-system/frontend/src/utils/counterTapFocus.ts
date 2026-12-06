/**
 * 指（またはマウス）で押した受付平板の釦から、押した後の焦点を外す（大王 2026-10-17 実機截図）。
 *
 * <p>🔴 押しても頁が替わらない釦（「証明書がない」→ PC へ知らせて待つ等）は焦点が残り、
 * iPad の WebKit が既定の青枠を描く —— 客には「選ばれている／まだ押されている」に見える。
 * CSS の {@code :focus:not(:focus-visible)} だけでは消えない（実機では青枠が出た＝WebKit は
 * focus-visible と見なしていた）。そこで<b>押し終えたら焦点そのものを外す</b>。</p>
 *
 * <p>⚠️ キーボード（外付け・全キーボード操作）で Enter／空白を押した便は {@code detail === 0}。
 * これは外さない —— 焦点の枠はキーボードの人にとって唯一の「今どこか」（Codex #891 P2・1.1 指摘）。</p>
 */
export function blurAfterTap(e: Pick<MouseEvent, 'detail' | 'target'>, scope: Element | null): void {
  if (!scope || e.detail === 0) return;
  const t = e.target as Element | null;
  const button = t && typeof t.closest === 'function' ? t.closest('button') : null;
  if (button && scope.contains(button)) (button as HTMLButtonElement).blur();
}
