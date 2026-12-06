import { describe, it, expect } from 'vitest';
import {
  largestBrightBlob,
  convexHull,
  minAreaRect,
  orientLongSideHorizontal,
  cornersFromLuminance,
  ID1_ASPECT,
  type Corner,
} from './counterIdDocumentCrop';

/** 暗い台に、指定の角度で傾いた明るい ID-1 の券面を描く。 */
function drawCard(
  w: number, h: number,
  opts: { deg: number; cx?: number; cy?: number; cardW?: number; bright?: number; ground?: number },
): Float32Array {
  const { deg, cx = w / 2, cy = h / 2, cardW = w * 0.55, bright = 210, ground = 18 } = opts;
  const cardH = cardW / ID1_ASPECT;
  const rad = (deg * Math.PI) / 180;
  const cos = Math.cos(-rad), sin = Math.sin(-rad);
  const lum = new Float32Array(w * h).fill(ground);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const dx = x - cx, dy = y - cy;
      const lx = dx * cos - dy * sin;
      const ly = dx * sin + dy * cos;
      if (Math.abs(lx) <= cardW / 2 && Math.abs(ly) <= cardH / 2) lum[y * w + x] = bright;
    }
  }
  return lum;
}

/** 四隅から長辺の傾き（-90〜90 度）を測る。 */
function tiltOf(c: { topLeft: Corner; topRight: Corner }, w: number, h: number): number {
  const dx = (c.topRight.x - c.topLeft.x) * w;
  const dy = (c.topRight.y - c.topLeft.y) * h;
  let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
  while (deg > 90) deg -= 180;
  while (deg < -90) deg += 180;
  return deg;
}

describe('largestBrightBlob — 台の上の余計な物に矩形を引っ張られない', () => {
  const W = 60, H = 40;
  const mask = (rects: Array<[number, number, number, number]>) => {
    const on = new Uint8Array(W * H);
    for (const [x0, y0, x1, y1] of rects) {
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) on[y * W + x] = 1;
    }
    return on;
  };

  it('大きい塊だけが残り、離れた小さい塊は捨てられる', () => {
    // 券面（20×20=400px）と、隅に置いた「手」（15×15=225px）
    const got = largestBrightBlob(mask([[5, 5, 25, 25], [45, 20, 60, 35]]), W, H);
    expect(got).not.toBeNull();
    expect(got![10 * W + 10]).toBe(1);        // 券面の中
    expect(got![27 * W + 50]).toBe(0);        // 「手」は消えている
  });

  it('陽性対照: 塊が 1 つだけなら丸ごと残る', () => {
    const got = largestBrightBlob(mask([[5, 5, 25, 25]]), W, H);
    expect(got).not.toBeNull();
    expect(Array.from(got!).reduce((s, v) => s + v, 0)).toBe(20 * 20);
  });

  it('小さすぎる塊しか無ければ null', () => {
    expect(largestBrightBlob(mask([[0, 0, 5, 5]]), W, H)).toBeNull();
  });

  it('斜めに繋がっていれば 1 つの塊として扱う（8 近傍）', () => {
    const on = mask([[5, 5, 15, 15], [15, 15, 25, 25]]);   // 角どうしが接する
    const got = largestBrightBlob(on, W, H);
    expect(got).not.toBeNull();
    expect(Array.from(got!).reduce((s, v) => s + v, 0)).toBe(200);
  });
});

describe('convexHull', () => {
  it('内側の点は落ちる', () => {
    const hull = convexHull([
      { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 },
      { x: 5, y: 5 }, { x: 3, y: 7 },
    ]);
    expect(hull).toHaveLength(4);
    expect(hull.some((p) => p.x === 5 && p.y === 5)).toBe(false);
  });

  it('3 点未満はそのまま返す', () => {
    expect(convexHull([{ x: 1, y: 1 }])).toHaveLength(1);
  });
});

describe('minAreaRect', () => {
  it('軸に平行な矩形はその矩形自身を返す', () => {
    const rect = minAreaRect([{ x: 0, y: 0 }, { x: 20, y: 0 }, { x: 20, y: 10 }, { x: 0, y: 10 }]);
    expect(rect).not.toBeNull();
    const xs = rect!.map((p) => Math.round(p.x)).sort((a, b) => a - b);
    const ys = rect!.map((p) => Math.round(p.y)).sort((a, b) => a - b);
    expect(xs).toEqual([0, 0, 20, 20]);
    expect(ys).toEqual([0, 0, 10, 10]);
  });

  it('45 度に回した正方形では、軸平行の外接矩形より面積が小さい', () => {
    const r = 10;
    const diamond = [{ x: 0, y: -r }, { x: r, y: 0 }, { x: 0, y: r }, { x: -r, y: 0 }];
    const rect = minAreaRect(diamond)!;
    const area = Math.hypot(rect[1]!.x - rect[0]!.x, rect[1]!.y - rect[0]!.y)
      * Math.hypot(rect[2]!.x - rect[1]!.x, rect[2]!.y - rect[1]!.y);
    expect(area).toBeLessThan((2 * r) * (2 * r) * 0.75);   // 軸平行なら 400、最小は 200
  });

  it('点が足りなければ null', () => {
    expect(minAreaRect([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toBeNull();
  });
});

describe('orientLongSideHorizontal — 90/270 の場合分けを消す', () => {
  it('長辺が縦向きに来ていても、TL→TR が長辺になる', () => {
    // 縦長に並んだ矩形（p0→p1 が短辺）
    const got = orientLongSideHorizontal([
      { x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 40 }, { x: 0, y: 40 },
    ])!;
    const longSide = Math.hypot(got.topRight.x - got.topLeft.x, got.topRight.y - got.topLeft.y);
    const shortSide = Math.hypot(got.bottomRight.x - got.topRight.x, got.bottomRight.y - got.topRight.y);
    expect(longSide).toBeGreaterThan(shortSide);
  });

  it('4 点でなければ null', () => {
    expect(orientLongSideHorizontal([{ x: 0, y: 0 }])).toBeNull();
  });
});

describe('cornersFromLuminance — 傾きを実際に取り戻せるか', () => {
  const W = 320, H = 180;

  for (const deg of [0, 8, 20, 35, -15, -30]) {
    it(`${deg} 度の傾きを ±2 度で取り戻す`, () => {
      const c = cornersFromLuminance(drawCard(W, H, { deg }), W, H)!;
      expect(c).not.toBeNull();
      expect(Math.abs(tiltOf(c, W, H) - deg)).toBeLessThanOrEqual(2);
    });
  }

  it('取り戻した四隅の縦横比が ID-1 に近い', () => {
    const c = cornersFromLuminance(drawCard(W, H, { deg: 20 }), W, H)!;
    const long = Math.hypot((c.topRight.x - c.topLeft.x) * W, (c.topRight.y - c.topLeft.y) * H);
    const short = Math.hypot((c.bottomRight.x - c.topRight.x) * W, (c.bottomRight.y - c.topRight.y) * H);
    expect(long / short).toBeGreaterThan(ID1_ASPECT * 0.9);
    expect(long / short).toBeLessThan(ID1_ASPECT * 1.1);
  });

  it('🔴 台に手が写り込んでも、四隅は券面に張り付いたまま', () => {
    const lum = drawCard(W, H, { deg: 12, cx: W * 0.42, cardW: W * 0.5 });
    // 右下の隅に、券面から離れた明るい塊（＝手・紙・照り返し）
    for (let y = H - 30; y < H - 8; y++) for (let x = W - 34; x < W - 6; x++) lum[y * W + x] = 200;
    const c = cornersFromLuminance(lum, W, H)!;
    expect(c).not.toBeNull();
    // 引っ張られていれば右下まで伸びる。券面は左寄りなので右端には届かないはず
    const maxX = Math.max(c.topLeft.x, c.topRight.x, c.bottomRight.x, c.bottomLeft.x);
    expect(maxX).toBeLessThan(0.8);
    expect(Math.abs(tiltOf(c, W, H) - 12)).toBeLessThanOrEqual(3);
  });

  it('一様な絵（地と券面の差が無い）は null', () => {
    expect(cornersFromLuminance(new Float32Array(W * H).fill(30), W, H)).toBeNull();
  });

  it('暗すぎて券面が浮かばない絵は null', () => {
    expect(cornersFromLuminance(drawCard(W, H, { deg: 0, bright: 24, ground: 18 }), W, H)).toBeNull();
  });

  it('長さが合わない入力は null（母数の取り違えを弾く）', () => {
    expect(cornersFromLuminance(new Float32Array(10), W, H)).toBeNull();
  });
});
