/**
 * 商品選択の窓の「空いている所を押したら Esc と同じ」（大王 2026-11-10「除了商品按钮外，点击其它所有空白处都可以返回主页面」）。
 *
 * <p>空いている所＝押した要素から窓の根まで辿って、下の「触れる物」に 1 つも当たらない所。
 * 品目の札・釦・入力欄・分類の見出し（掴んで動かす所）・右クリックの菜单・中の小窓・下の一言は空きではない。</p>
 *
 * <p>🔴 押し始めと離した所の<b>両方</b>が空きで、その間に 8px 以上動いていないときだけ数える。
 * click は押した所と離した所の共通の祖先に飛ぶので、札を掴んで空きへ落とすと「格子を押した」に見える
 * （それで窓を閉じると、並べ替えた直後に窓が消える）。</p>
 *
 * <p>🔴 窓の中に押せる物を足すときは <code>button</code> にするか <code>data-ps-keep-open</code> を付ける。
 * ただの <code>div onClick</code> は「空き」と数えられ、押すと窓が閉じる（A 査読 #1497 ④）。</p>
 *
 * <p>🔴 滚動条の上は空きではない（本番の柜台 PC＝Windows は滚動条が常に出ている。槽を押して巻いたら窓が消えた、を防ぐ）。</p>
 */
export const KEEP_OPEN_SELECTOR = [
  'button', 'a', 'input', 'textarea', 'select', 'label', 'summary', '[contenteditable="true"]',
  '[role="button"]', '[role="menu"]', '[role="menuitem"]', '[role="dialog"]', '[role="status"]', '[role="tab"]',
  '[data-product-id]', '[data-ps-cat-header]', '[data-ps-keep-open]',
].join(',');

/** この要素を押したのは窓の「空き」か（root の外は空きではない＝背景の扱いは別） */
export function isBlankTarget(target: EventTarget | null, root: Element | null): boolean {
  if (!root || !(target instanceof Element) || !root.contains(target)) return false;
  const hit = target.closest(KEEP_OPEN_SELECTOR);
  return !hit || !root.contains(hit);
}

/**
 * 押した点が要素自身の滚動条の上か。滚動条を押すと target はその巻ける要素自身になり、
 * 点は内容の幅（clientLeft + clientWidth）・高さの外に落ちる。点は要素の左上からの距離で渡す。
 */
export function isOnOwnScrollbar(
  el: { clientLeft: number; clientTop: number; clientWidth: number; clientHeight: number; offsetWidth: number; offsetHeight: number },
  offsetX: number, offsetY: number,
): boolean {
  // 行内の要素（span 等）は規格上 clientWidth/Height が 0 で offsetWidth だけ実寸 → 滚動条と誤認しない（A 査読 #1500）
  if (el.clientWidth === 0 || el.clientHeight === 0) return false;
  const vbar = el.offsetWidth - el.clientWidth - el.clientLeft * 2 > 0;
  const hbar = el.offsetHeight - el.clientHeight - el.clientTop * 2 > 0;
  return (vbar && offsetX >= el.clientLeft + el.clientWidth) || (hbar && offsetY >= el.clientTop + el.clientHeight);
}

/** 押し始めから離すまでに動いた距離がこれ未満なら「押した」（それ以上は掴んで動かした） */
export const BLANK_CLICK_SLOP_PX = 8;

export interface PressStart { x: number; y: number; blank: boolean }

/** 押し始め（pointerdown）と離した時（click）から、空きを押したかを決める */
export function isBlankClick(start: PressStart | null, end: { x: number; y: number }, endBlank: boolean): boolean {
  if (!start || !start.blank || !endBlank) return false;
  return Math.hypot(end.x - start.x, end.y - start.y) < BLANK_CLICK_SLOP_PX;
}
