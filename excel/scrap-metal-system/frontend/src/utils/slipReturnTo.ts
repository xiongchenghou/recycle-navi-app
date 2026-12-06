/**
 * 「保存したあと、来た画面へ帰れるか」の判断。
 *
 * <p>取引履歴から「編集」で開いたタブだけが帰り道（`tab.returnTo`）を持つ。
 * 開単画面で普通に開いたタブには帰る先が無いので、何も添えない。</p>
 *
 * <p>⚠️ <b>自動で飛ばさない。</b> 続けて直したい人が居るので、押したときだけ戻る。
 * 帰り道が無いときに「戻る」を出すと、押しても何も起きない釦になる。</p>
 */
export interface SlipSavedToastAction {
  label: string;
  onClick: () => void;
}

export function slipSavedToastOptions(
  returnTo: string | null | undefined,
  label: string,
  go: (to: string) => void,
): { action: SlipSavedToastAction } | undefined {
  const to = (returnTo ?? '').trim();
  if (!to) return undefined;
  return { action: { label, onClick: () => go(to) } };
}
