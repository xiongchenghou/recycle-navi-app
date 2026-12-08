/**
 * 修飾キーの札（統括窗 11-18）: Mac なら「⌘P」、Windows なら「Ctrl+P」。
 * キー自体は両方の画面で metaKey || ctrlKey を見ているので、どちらの機械でもどちらでも効く。
 */
const plat = () => (typeof navigator === 'undefined' ? '' : (navigator as any).userAgentData?.platform || navigator.platform || navigator.userAgent || '');

export function isMacLike(p: string = plat()): boolean {
  return /mac|iphone|ipad|ipod/i.test(p);
}

export function modLabel(key: string, p: string = plat()): string {
  return isMacLike(p) ? `⌘${key}` : `Ctrl+${key}`;
}

/** <kbd data-mod="P"></kbd> に札を入れる */
export function applyModLabels(root: ParentNode = document): void {
  for (const el of root.querySelectorAll<HTMLElement>('[data-mod]')) el.textContent = modLabel(el.dataset.mod!);
}
