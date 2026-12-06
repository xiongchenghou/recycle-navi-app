/**
 * 走査領域の単位換算（純関数）。
 *
 * eSCL の長さは **常に 1/300 インチ**で、走査解像度とは無関係。
 * WIA の XEXTENT/YEXTENT は **現在の解像度でのピクセル数**。
 * したがって **300dpi のときだけ両者の数値が一致する**（1/300 inch = 1 px）。
 * `SCAN_REGION_MM=0,0,100,70` は両方で 1181 × 827 になる。
 * region.test.ts がこの一致を固定している。
 */

export interface RegionMm {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface RegionUnits {
  xOffset: number;
  yOffset: number;
  width: number;
  height: number;
}

export interface PlatenCaps {
  maxWidth?: number;
  maxHeight?: number;
}

export const ESCL_UNITS_PER_INCH = 300;
const MM_PER_INCH = 25.4;

const REGION_HINT =
  'SCAN_REGION_MM の形式が不正です。x,y,幅,高さ をミリメートルで4つ、カンマ区切りで指定してください。例: 0,0,100,70';

export function parseRegionMm(raw: string): RegionMm {
  const parts = raw.split(',').map((p) => p.trim());
  if (parts.length !== 4) throw new Error(REGION_HINT);
  const nums = parts.map((p) => (p === '' ? Number.NaN : Number(p)));
  if (nums.some((n) => !Number.isFinite(n))) throw new Error(REGION_HINT);
  const [x, y, w, h] = nums as [number, number, number, number];
  if (x < 0 || y < 0) throw new Error(REGION_HINT);
  if (w <= 0 || h <= 0) throw new Error(REGION_HINT);
  return { x, y, w, h };
}

export function mmToUnits(mm: number): number {
  return Math.round((mm / MM_PER_INCH) * ESCL_UNITS_PER_INCH);
}

export function mmToPixels(mm: number, dpi: number): number {
  return Math.round((mm / MM_PER_INCH) * dpi);
}

/** eSCL の長さ（1/300 インチ）を mm へ。原稿台の幅を知るのに使う。 */
export function unitsToMm(units: number): number {
  return (units / ESCL_UNITS_PER_INCH) * MM_PER_INCH;
}

export function regionToUnits(region: RegionMm): RegionUnits {
  return {
    xOffset: mmToUnits(region.x),
    yOffset: mmToUnits(region.y),
    width: mmToUnits(region.w),
    height: mmToUnits(region.h),
  };
}

export function regionToPixels(region: RegionMm, dpi: number): RegionUnits {
  return {
    xOffset: mmToPixels(region.x, dpi),
    yOffset: mmToPixels(region.y, dpi),
    width: mmToPixels(region.w, dpi),
    height: mmToPixels(region.h, dpi),
  };
}

/**
 * 原稿台の能力に合わせて縮める。能力が分からない（機器が申告しない）ときは何もしない。
 * 原点そのものが台の外なら、縮めようがないので落とす — 黙って幅0で投げると
 * 機器ごとに違う謎の失敗になる。
 */
export function clampRegionUnits(region: RegionUnits, caps: PlatenCaps): RegionUnits {
  const out = { ...region };
  if (typeof caps.maxWidth === 'number' && caps.maxWidth > 0) {
    if (out.xOffset >= caps.maxWidth) {
      throw new Error(
        `スキャン領域の原点が原稿台の外です（X=${out.xOffset} / 最大 ${caps.maxWidth}）。SCAN_REGION_MM を見直してください。`
      );
    }
    out.width = Math.min(out.width, caps.maxWidth - out.xOffset);
  }
  if (typeof caps.maxHeight === 'number' && caps.maxHeight > 0) {
    if (out.yOffset >= caps.maxHeight) {
      throw new Error(
        `スキャン領域の原点が原稿台の外です（Y=${out.yOffset} / 最大 ${caps.maxHeight}）。SCAN_REGION_MM を見直してください。`
      );
    }
    out.height = Math.min(out.height, caps.maxHeight - out.yOffset);
  }
  return out;
}
