import { drawInkSegment, drawInkStroke } from './inkStroke';

export interface HandwritingPoint { x: number; y: number }
export type HandwritingStroke = HandwritingPoint[];
export const HANDWRITING_WIDTH = 900;
export const HANDWRITING_HEIGHT = 260;
const INK = '#0f172a';
const HANDWRITING_WIDTH_PX = () => 4;

export function handwritingPoint(clientX: number, clientY: number, rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>): HandwritingPoint {
  return {
    x: Math.max(0, Math.min(HANDWRITING_WIDTH, (clientX - rect.left) * HANDWRITING_WIDTH / Math.max(1, rect.width))),
    y: Math.max(0, Math.min(HANDWRITING_HEIGHT, (clientY - rect.top) * HANDWRITING_HEIGHT / Math.max(1, rect.height))),
  };
}

/**
 * 消去と戻すも同じ筆跡から再描画する。画像は読み取り時だけ作り、保存しない。
 * 線は署名欄と同じ描き方（中点を結ぶ二次曲線・`utils/inkStroke.ts`）—— 折れ線にすると
 * Apple Pencil で速く書いた字が角張り、読み取りの精度も落ちる。
 */
export function paintHandwriting(canvas: HTMLCanvasElement, strokes: readonly HandwritingStroke[]): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, HANDWRITING_WIDTH, HANDWRITING_HEIGHT);
  ctx.strokeStyle = INK; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (const stroke of strokes) drawInkStroke(ctx, stroke, HANDWRITING_WIDTH_PX, INK);
}

/**
 * 書いている最中の 1 画に、新しく届いた点の区間だけを描き足す（from 番目の点から）。
 * 🔴 点ごとに全部を描き直すと、Pencil の 240Hz で点が 4 倍になった分だけ後半ほど重くなり、
 * 古い iPad では書くほど遅れる（2026-10-14 査読）。全体の描き直しは押した時と離した時だけ。
 */
export function paintHandwritingTail(canvas: HTMLCanvasElement, stroke: HandwritingStroke, from: number): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.strokeStyle = INK; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  for (let i = Math.max(1, from); i < stroke.length; i++) drawInkSegment(ctx, stroke, i, HANDWRITING_WIDTH_PX);
}
