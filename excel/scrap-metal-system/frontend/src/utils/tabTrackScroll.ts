/**
 * 一行固定のタブ軌道を「左右に引く」ための判定。
 *
 * <p><b>なぜ要るか。</b>大王の裁定 2026-09-16 でタブは常に一行になり、溢れた分は
 * 左右に送って辿る。ネイティブの横スクロールバーは Windows では**場所を取り**、
 * 5 枚目で出た瞬間に 56px の列が跳ねて下の入力欄まで押し下げる。だから軌道は
 * スクロールバーを隠したうえで、送る手段と「右にまだある」の告知をこちらで持つ。</p>
 *
 * <p><b>奪わない条件を守る。</b>拡大縮小（Ctrl+ホイール）、横 delta（トラックパッドの
 * 横スワイプはブラウザが正しく扱う）、溢れていないとき、そして<b>端に着いたあと</b>は
 * 手を出さない。端で握り続けると、その上でホイールを回している人がページを送れなくなる。</p>
 */

/** `DOM_DELTA_LINE` 1 行あたりの画素。Firefox は 1 ノッチ = 3 行で送ってくる。 */
const LINE_HEIGHT_PX = 16;

/** 端の判定に使う遊び。`scrollWidth`/`clientWidth` は整数に丸められる一方 `scrollLeft` は
 *  小数を持つ（ブラウザ拡大・Windows の 125% 表示）。厳密比較だと「端に着いたのに
 *  1px 足りない」が永久に続き、**その上でホイールを回す人がページを送れなくなる**。 */
const EDGE_TOLERANCE_PX = 1;

export interface WheelInput {
  deltaX: number;
  deltaY: number;
  ctrlKey: boolean;
  /** `WheelEvent.deltaMode`: 0=画素 / 1=行 / 2=頁。**省略は画素扱い**。 */
  deltaMode?: number;
}

export interface TrackMetrics {
  scrollLeft: number;
  scrollWidth: number;
  clientWidth: number;
}

/**
 * ホイールの縦回転を画素に直す。
 *
 * <p>Firefox（実体ホイール）は `deltaMode=1`・`deltaY≈3`、Windows の一部のドライバは
 * 「一度に一画面」設定で `deltaMode=2`・`deltaY=1` を送る。画素として足すと
 * <b>3px しか動かないのに preventDefault だけは効く</b>ので、
 * ホイールが死んだうえページも動かない、という一番たちの悪い形になる。</p>
 */
function toPixels(wheel: WheelInput, track: TrackMetrics): number {
  if (wheel.deltaMode === 1) return wheel.deltaY * LINE_HEIGHT_PX;
  if (wheel.deltaMode === 2) return wheel.deltaY * track.clientWidth;
  return wheel.deltaY;
}

/**
 * 縦ホイールを横送りに読み替える。
 * @returns 新しい scrollLeft。`null` なら「触らない＝ブラウザに任せる」
 */
export function wheelToHorizontalScroll(wheel: WheelInput, track: TrackMetrics): number | null {
  if (wheel.ctrlKey) return null;
  if (Math.abs(wheel.deltaX) > Math.abs(wheel.deltaY)) return null;
  if (!wheel.deltaY || !Number.isFinite(wheel.deltaY)) return null;
  const max = track.scrollWidth - track.clientWidth;
  if (max <= 0) return null;
  const next = Math.max(0, Math.min(max, track.scrollLeft + toPixels(wheel, track)));
  return Math.abs(next - track.scrollLeft) < EDGE_TOLERANCE_PX ? null : next;
}

/**
 * まだ右にタブが残っているか。
 *
 * <p>スクロールバーを隠したので、「右にまだある」を伝えるのはこの判定だけになった。
 * 軌道の右端（貼り付いた + の手前）に薄い影を出すために使う。</p>
 */
export function hasMoreTabsToTheRight(track: TrackMetrics): boolean {
  return track.scrollWidth - track.clientWidth - track.scrollLeft > EDGE_TOLERANCE_PX;
}

/** つまみの最小幅。これより短いと掴めない。 */
export const MIN_THUMB_PX = 32;

export interface ScrollbarGeometry {
  /** 溢れていなければ出さない */
  visible: boolean;
  thumbLeft: number;
  thumbWidth: number;
}

/**
 * 浮かせたスクロールバーの寸法。
 *
 * <p><b>なぜ自前で描くか。</b>ネイティブの横スクロールバーは Windows では場所を取り、
 * 5 枚目で出た瞬間に 56px のタブ列が跳ねて下の入力欄を押し下げる。かといって
 * 隠すだけだと、<b>鼠だけの人が「掴んで送る」手段を失う</b>（2026-09-16 に大王が実際に踏んだ）。
 * so: 隠したうえで、場所を取らない（絶対配置の）つまみを自分で描く。</p>
 *
 * <p>つまみは「見える幅 / 中身の幅」の比で決まるが、短くなりすぎると掴めないので
 * {@link MIN_THUMB_PX} で下限を切る。下限で切ったぶん移動できる距離が縮むので、
 * 位置は「軌道の残り幅」に対する比で出す（ここを scrollWidth 基準で書くと、
 * 端まで送ってもつまみが右端に着かない）。</p>
 */
export function tabScrollbarGeometry(track: TrackMetrics, railWidth: number): ScrollbarGeometry {
  const maxScroll = track.scrollWidth - track.clientWidth;
  if (maxScroll <= 0 || railWidth <= 0) return { visible: false, thumbLeft: 0, thumbWidth: 0 };
  const ratio = track.clientWidth / track.scrollWidth;
  const thumbWidth = Math.max(MIN_THUMB_PX, Math.round(railWidth * ratio));
  const travel = railWidth - thumbWidth;
  const progress = Math.min(1, Math.max(0, track.scrollLeft / maxScroll));
  return { visible: true, thumbLeft: Math.round(travel * progress), thumbWidth };
}

/**
 * つまみを `deltaPx` 動かしたときの新しい scrollLeft。
 *
 * <p>つまみの移動できる距離（travel）と中身の送れる距離（maxScroll）は違うので、
 * 比で換算する。travel が 0（＝中身がほぼ収まっている）ときに割ると Infinity になるため、
 * その場合は動かさない。</p>
 */
export function thumbDragToScrollLeft(
  startScrollLeft: number,
  deltaPx: number,
  track: TrackMetrics,
  railWidth: number,
): number {
  const maxScroll = track.scrollWidth - track.clientWidth;
  const { thumbWidth } = tabScrollbarGeometry(track, railWidth);
  const travel = railWidth - thumbWidth;
  if (maxScroll <= 0 || travel <= 0) return startScrollLeft;
  const next = startScrollLeft + (deltaPx / travel) * maxScroll;
  return Math.round(Math.min(maxScroll, Math.max(0, next)));
}

/** まだ左にタブが残っているか（左端の「前の頁へ」の出し入れに使う） */
export function hasMoreTabsToTheLeft(track: Pick<TrackMetrics, 'scrollLeft'>): boolean {
  return track.scrollLeft > EDGE_TOLERANCE_PX;
}

/**
 * 「一頁ぶん送る」の行き先。見えている幅から + の占有幅を引いた分だけ動かし、
 * 端で止める。`direction` は -1（左）／+1（右）。
 */
export function pageScrollTarget(track: TrackMetrics, direction: -1 | 1, reservedPx = 0): number {
  const max = Math.max(0, track.scrollWidth - track.clientWidth);
  const step = Math.max(1, track.clientWidth - reservedPx);
  return Math.round(Math.min(max, Math.max(0, track.scrollLeft + direction * step)));
}
