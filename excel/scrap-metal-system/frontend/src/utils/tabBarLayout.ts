/**
 * 订单标签栏の配置判断（大王点头 Q-20261006-06）。
 *
 * <p>判断は JSX に書かない（この頁には描画テストが薄い）。標籤を「並べる／空白へ合流する」の分け方、
 * 選択中を中央へ寄せる行き先、iPad を持つ標籤が画面の外にあるかを、ここの純関数で決める。</p>
 */

/**
 * 標籤の幅（大王 2026-10-24 問答卡「乙 等宽」）: 選択中も含めて全部同じ幅で並べ、溢れる前に揃って縮む。
 * 選択中だけ広げると、押すたびに間の標籤が横へずれる（最高指示 111）ので、選択中は色と太字だけで示す。
 */
export const TAB_MAX_W = 360;
export const TAB_MIN_W = 190;

export interface BlankSplitInput {
  id: string;
  /** 内容なし（`getVisualState === 'empty'`） */
  isBlank: boolean;
}

/** 畳まないもの: 選択中（押している標籤が消えると居場所を失う）／iPad を握る標籤・署名が届いて未受取の標籤（印が消えると探せない） */
function foldable<T extends BlankSplitInput>(tab: T, activeTabId: string, pinnedIds: ReadonlySet<string>): boolean {
  return tab.isBlank && tab.id !== activeTabId && !pinnedIds.has(tab.id);
}

/**
 * 最小幅で一行に何枚並ぶか。`reservedPx` は同じ行の「＋」（と「＋N 空白」）が取る幅。
 */
export function tabCapacity(trackWidth: number, reservedPx: number, gapPx: number, minW = TAB_MIN_W): number {
  return Math.max(1, Math.floor((trackWidth - reservedPx + gapPx) / (minW + gapPx)));
}

/**
 * どの空白を「＋N 空白」へ畳むか（大王 2026-10-24 屏 B「照这个规则」）。
 *
 * <p>全部が最小幅まで縮んでも一行に入らないときだけ、<b>最右の空白から</b> 1 枚ずつ畳む。
 * 入るなら空白も普通の標籤として並べる。`capacityWithPill` は胶囊が出た分だけ減った枚数。
 * 呼ぶのは標籤を開いた／閉じた瞬間だけ（打鍵・切替のたびに出入りさせない＝最高指示 111）。</p>
 */
export function planBlankFold<T extends BlankSplitInput>(
  ordered: readonly T[],
  activeTabId: string,
  pinnedIds: ReadonlySet<string>,
  capacity: number,
  capacityWithPill: number,
): Set<string> {
  const folded = new Set<string>();
  if (ordered.length <= capacity) return folded;
  let shown = ordered.length;
  for (let i = ordered.length - 1; i >= 0 && shown > capacityWithPill; i--) {
    if (!foldable(ordered[i], activeTabId, pinnedIds)) continue;
    folded.add(ordered[i].id);
    shown--;
  }
  return folded;
}

/**
 * 畳むと決めた空白（`folded`）を右の「＋N 空白」へ分ける。並び順は変えない。
 * 決めた後で選択中になった／iPad を握った標籤は畳まない。
 */
export function splitBlankTabs<T extends BlankSplitInput>(
  ordered: readonly T[],
  activeTabId: string,
  pinnedIds: ReadonlySet<string>,
  folded: ReadonlySet<string>,
): { shown: T[]; merged: T[] } {
  const shown: T[] = [];
  const merged: T[] = [];
  for (const tab of ordered) {
    if (folded.has(tab.id) && foldable(tab, activeTabId, pinnedIds)) merged.push(tab);
    else shown.push(tab);
  }
  return { shown, merged };
}

/**
 * 選択中の標籤を軌道の中央に置くための scrollLeft。両端で止める（端で隙間を作らない）。
 * `elLeft` は<b>スクロール内容の左端から</b>の位置（getBoundingClientRect の差に scrollLeft を足したもの）。
 */
export function centerScrollTarget(
  track: { clientWidth: number; scrollWidth: number },
  elLeft: number,
  elWidth: number,
  reservedRightPx = 0,
): number {
  const visible = Math.max(0, track.clientWidth - reservedRightPx);
  const max = Math.max(0, track.scrollWidth - track.clientWidth);
  const target = elLeft - (visible - elWidth) / 2;
  return Math.round(Math.min(max, Math.max(0, target)));
}

export type OffscreenSide = 'left' | 'right' | null;

/**
 * 標籤が軌道の見える範囲の外にあるか。ほとんど（`slackPx` を除いて）見えなければ外と数える。
 * `reservedRightPx` は右に貼り付く + が覆っている幅。
 */
export function offscreenSide(
  trackRect: { left: number; right: number },
  elRect: { left: number; right: number },
  reservedRightPx = 0,
  slackPx = 24,
): OffscreenSide {
  // 幅 0 ＝まだ配置されていない／隠れている。「外」とは言わない（印が誤って立つ）
  if (elRect.right - elRect.left <= 0) return null;
  if (elRect.right <= trackRect.left + slackPx) return 'left';
  if (elRect.left >= trackRect.right - reservedRightPx - slackPx) return 'right';
  return null;
}
