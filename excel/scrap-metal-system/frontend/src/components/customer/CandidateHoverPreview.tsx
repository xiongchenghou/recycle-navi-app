import { createPortal } from 'react-dom';

const WIDTH = 360;
const HEIGHT = 240;
const GAP = 8;

/**
 * 候補行の写し（証件の小図・司機の小図）に鼠標を乗せている間だけ出す拡大（大王 2026-10-24 問答卡「点哪里都选客」）。
 *
 * <ul>
 *   <li>🔴 <b>押せない</b>（pointer-events なし）。押す働きは行の「客を選ぶ」だけに一本化した ——
 *       7445 の法人行で司機の小図を押すと拡大が開いて選べず、客を待たせた（10-24 14:18 本番の軌跡）</li>
 *   <li>出すのは行で既に取ってある小図（長辺 320px）。原図は取りに行かない —— 画像の口は取るたびに閲覧監査が積まれ、
 *       鼠標が横切るたびに 600KB を取ることになるため。原図は「詳細」の証件タブで見る</li>
 *   <li>右に入らなければ左へ、上下は画面内へ収める。読み上げは元の小図の alt が担う（ここは aria-hidden）</li>
 * </ul>
 */
export default function CandidateHoverPreview({ anchor, src }: { anchor: DOMRect; src: string }) {
  const left = anchor.right + GAP + WIDTH > window.innerWidth ? Math.max(GAP, anchor.left - GAP - WIDTH) : anchor.right + GAP;
  const top = Math.max(GAP, Math.min(anchor.top + anchor.height / 2 - HEIGHT / 2, window.innerHeight - HEIGHT - GAP));
  return createPortal(<div data-testid="candidate-hover-preview" aria-hidden="true"
    className="pointer-events-none fixed z-[70] rounded-lg border border-line bg-surface-card p-1 shadow-xl"
    style={{ left, top, width: WIDTH, height: HEIGHT }}>
    <img src={src} alt="" draggable={false} className="h-full w-full object-contain" />
  </div>, document.body);
}
