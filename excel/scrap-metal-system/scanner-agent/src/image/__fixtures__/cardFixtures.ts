import { encode } from 'jpeg-js';

/**
 * 試験用の合成画像。**本物の免許証は 1 枚も置かない**
 * （実際のスキャンには氏名・住所・生年月日・免許証番号が写っている）。
 *
 * ここで作るのは「白い台の上に、ID-1 比率（85.6:54 = 1.585）の黒枠と、
 * 顔写真の代わりの色の塊と、スキャナのゴミに見立てた 1px の点」だけ。
 * 検出が本当に見ているもの（暗画素の密度）だけを再現している。
 */

export interface Canvas {
  width: number;
  height: number;
  data: Uint8Array;
}

export type Rgb = readonly [number, number, number];

export const WHITE: Rgb = [255, 255, 255];
export const INK: Rgb = [20, 20, 20];
/** 顔写真の代わり。青い背景＋肌色 ≒ 彩度の高い塊。 */
export const PHOTO: Rgb = [70, 110, 190];

export function canvas(width: number, height: number, fill: Rgb = WHITE): Canvas {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, data };
}

export function fillRect(c: Canvas, x: number, y: number, w: number, h: number, rgb: Rgb): void {
  for (let yy = Math.max(0, y); yy < Math.min(c.height, y + h); yy++) {
    for (let xx = Math.max(0, x); xx < Math.min(c.width, x + w); xx++) {
      const i = (yy * c.width + xx) * 4;
      c.data[i] = rgb[0];
      c.data[i + 1] = rgb[1];
      c.data[i + 2] = rgb[2];
      c.data[i + 3] = 255;
    }
  }
}

export function strokeRect(
  c: Canvas,
  x: number,
  y: number,
  w: number,
  h: number,
  thickness: number,
  rgb: Rgb = INK
): void {
  fillRect(c, x, y, w, thickness, rgb);
  fillRect(c, x, y + h - thickness, w, thickness, rgb);
  fillRect(c, x, y, thickness, h, rgb);
  fillRect(c, x + w - thickness, y, thickness, h, rgb);
}

/** スキャナのゴミ。1px の点は密度の閾値に届かないので捨てられる**はず**。 */
export function speckle(c: Canvas, points: ReadonlyArray<readonly [number, number]>): void {
  for (const [x, y] of points) fillRect(c, x, y, 1, 1, INK);
}

export interface CardOptions {
  x: number;
  y: number;
  w: number;
  h: number;
  /** 枠の太さ。細すぎると 2% の密度に届かない（＝本物の免許証より薄い紙になる）。 */
  border?: number;
  /**
   * 顔写真の位置。縦置き（h > w）の札では upper / lower が回転方向を決める。
   * none は白黒スキャン相当（色の手掛かりが無い）。
   */
  photo?: 'upper' | 'lower' | 'left' | 'right' | 'none';
}

/** 白い台に免許証を 1 枚置いた絵。 */
export function drawCard(c: Canvas, o: CardOptions): void {
  const border = o.border ?? 6;
  strokeRect(c, o.x, o.y, o.w, o.h, border);

  // 文字の代わりの帯。実物の免許証は内側にも黒が詰まっている。
  const bars = 5;
  for (let i = 0; i < bars; i++) {
    const by = o.y + Math.round(((i + 1) * o.h) / (bars + 1));
    fillRect(c, o.x + border * 2, by, Math.round(o.w * 0.5), 2, INK);
  }

  const photo = o.photo ?? 'none';
  if (photo === 'none') return;
  const pw = Math.round(o.w * (o.h > o.w ? 0.45 : 0.22));
  const ph = Math.round(o.h * (o.h > o.w ? 0.22 : 0.45));
  const px =
    photo === 'right'
      ? o.x + o.w - border - pw - 4
      : photo === 'left'
        ? o.x + border + 4
        : o.x + Math.round((o.w - pw) / 2);
  const py =
    photo === 'lower'
      ? o.y + o.h - border - ph - 4
      : photo === 'upper'
        ? o.y + border + 4
        : o.y + Math.round((o.h - ph) / 2);
  fillRect(c, px, py, pw, ph, PHOTO);
}

export function toJpeg(c: Canvas, quality = 92): Buffer {
  return encode({ width: c.width, height: c.height, data: c.data }, quality).data;
}

/**
 * 「機器が領域を無視して全面を返した」1 枚。既定は実機（Brother MFC-J5630CDW が
 * 1680x2193 を返した）と同じ縦横比・同じ置き方を小さくしたもの。
 */
export function fullBedPage(
  opts: { photo?: CardOptions['photo']; dust?: boolean; pageW?: number; pageH?: number } = {}
): { page: Canvas; card: { x: number; y: number; w: number; h: number } } {
  const pageW = opts.pageW ?? 400;
  const pageH = opts.pageH ?? 520;
  const page = canvas(pageW, pageH);
  // 縦置き（長辺が縦）。1.585 比率 → 180 x 285。
  const card = { x: 60, y: 90, w: 180, h: 285 };
  drawCard(page, { ...card, photo: opts.photo ?? 'upper' });
  if (opts.dust !== false) {
    speckle(page, [
      [3, 4],
      [pageW - 5, 12],
      [8, pageH - 6],
      [pageW - 9, pageH - 3],
      [200, 6],
      [370, 300],
    ]);
  }
  return { page, card };
}
