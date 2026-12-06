/**
 * 画面が自分で焦点を置くとき（タブを戻した時の焦点の復元・「01 車両情報」の空白を押した時）に、
 * 欄の onFocus が「人が欄を押した」と取り違えて候補（車号・顧客名の顧客候補／品名の候補）を開かないための印。
 *
 * <p>大王 2026-11-22「切到其它标签再切回来，他就自动搜索了」「页面好像自己自动自发的好像人点击这个输入框一样」。
 * 候補を開くのは人の操作（欄を押す・打つ・Enter・検索釦）だけ。焦点が来ただけでは開かない。</p>
 *
 * <p>focus() の中で focus イベントは同期で配られる（React の onFocus も同じ呼び出しの中で走る）ので、
 * 呼び出しの間だけ印を立てれば足りる。</p>
 */
let quietTarget: Element | null = null;

/** 候補を開かせずに焦点を置く。 */
export function focusQuietly(el: HTMLElement, options?: FocusOptions): void {
  const prev = quietTarget;
  quietTarget = el;
  try { el.focus(options); } finally { quietTarget = prev; }
}

/** いま来た焦点が {@link focusQuietly} によるものか（onFocus の中で呼ぶ）。 */
export function isQuietFocus(el: EventTarget | null): boolean {
  return el !== null && el === quietTarget;
}
