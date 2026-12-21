import type { ScaleHistoryCurve } from '../api/scaleHistory';

/** 重さの動きの絵の寸法（草稿 JXVwame 第 2 段）。枠の高さは読み込み中も同じ（裁定 111） */
export const CURVE_BOX = { w: 330, h: 178, left: 56, right: 320, top: 20, bottom: 150 } as const;
/** 重さが変わる直前まで水平に引く。変わる間はこの長さだけ斜めにする（点は変化だけなので、端と端を直に結ぶと止まっていた間が坂に見える） */
const RAMP_MS = 500;

/** 目盛りの一番上。半分も切りのよい数になる値だけ使う */
export function curveTop(peak: number): number {
  let base = 10;
  while (peak > base * 10) base *= 10;
  return [1, 2, 4, 6, 8, 10].map((n) => n * base).find((v) => v >= peak) ?? base * 10;
}

export interface CurveShape {
  top: number;
  line: string;
  bands: { x: number; w: number }[];
  dot: { x: number; y: number };
  label: { x: number; y: number };
}

/** 曲線を絵の座標へ。{@code value}＝その読数の重さ（丸と字の高さ） */
export function curveShape(c: ScaleHistoryCurve, value: number): CurveShape {
  const { left, right, top: y0, bottom } = CURVE_BOX;
  const length = Math.max(1, Date.parse(c.endedAt) - Date.parse(c.startedAt), ...c.points.map(([ms]) => ms));
  const top = curveTop(Math.max(value, ...c.points.map(([, v]) => v)));
  const x = (ms: number) => left + (Math.min(Math.max(ms, 0), length) / length) * (right - left);
  const y = (v: number) => bottom - (Math.max(v, 0) / top) * (bottom - y0);
  const path: [number, number][] = [];
  c.points.forEach(([ms, v], i) => {
    const prev = c.points[i - 1];
    if (prev && ms - prev[0] > RAMP_MS) path.push([ms - RAMP_MS, prev[1]]);
    path.push([ms, v]);
  });
  const last = c.points[c.points.length - 1];
  if (last) path.push([length, last[1]]);
  const r1 = (n: number) => Math.round(n * 10) / 10;
  const holds = c.holds ?? [];
  const own = holds.find((h) => c.atMs >= h.fromMs && c.atMs <= h.toMs);
  const mid = own ? (x(own.fromMs) + x(own.toMs)) / 2 : x(c.atMs);
  // 字は線の上。そこが目盛りの線に掛かる高さなら線の下へ
  const above = y(value) - 8;
  const clash = [y0, (y0 + bottom) / 2, bottom].some((g) => g > above - 12 && g < above + 3);
  return {
    top,
    line: path.map(([ms, v]) => `${r1(x(ms))},${r1(y(v))}`).join(' '),
    bands: holds.map((h) => ({ x: r1(x(h.fromMs)), w: r1(Math.max(1, x(h.toMs) - x(h.fromMs))) })),
    dot: { x: r1(x(c.atMs)), y: r1(y(value)) },
    // 端に寄った字が枠の外へ切れないように
    label: { x: r1(Math.min(Math.max(mid, left + 30), right - 30)), y: r1(clash ? y(value) + 20 : above) },
  };
}
