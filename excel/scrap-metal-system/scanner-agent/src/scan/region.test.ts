import { describe, expect, it } from 'vitest';
import {
  clampRegionUnits,
  mmToPixels,
  mmToUnits,
  parseRegionMm,
  regionToPixels,
  regionToUnits,
  unitsToMm,
} from './region';

describe('parseRegionMm', () => {
  it('reads "x,y,w,h"', () => {
    expect(parseRegionMm('0,0,100,70')).toEqual({ x: 0, y: 0, w: 100, h: 70 });
  });

  it('tolerates surrounding whitespace', () => {
    expect(parseRegionMm('  5 , 3 , 100 , 70 ')).toEqual({ x: 5, y: 3, w: 100, h: 70 });
  });

  it('accepts decimals', () => {
    expect(parseRegionMm('0,0,85.6,54')).toEqual({ x: 0, y: 0, w: 85.6, h: 54 });
  });

  it('rejects a 3-part value, naming the key in Japanese', () => {
    expect(() => parseRegionMm('0,0,100')).toThrowError(/SCAN_REGION_MM/);
    expect(() => parseRegionMm('0,0,100')).toThrowError(/4つ/);
  });

  it('rejects non-numeric parts', () => {
    expect(() => parseRegionMm('a,0,100,70')).toThrowError(/SCAN_REGION_MM/);
  });

  it('rejects a non-positive width or height', () => {
    expect(() => parseRegionMm('0,0,0,70')).toThrowError(/SCAN_REGION_MM/);
    expect(() => parseRegionMm('0,0,100,-1')).toThrowError(/SCAN_REGION_MM/);
  });

  it('rejects a negative offset', () => {
    expect(() => parseRegionMm('-1,0,100,70')).toThrowError(/SCAN_REGION_MM/);
  });
});

describe('unit conversion', () => {
  it('mm -> 1/300 inch', () => {
    expect(mmToUnits(100)).toBe(1181);
    expect(mmToUnits(70)).toBe(827);
    expect(mmToUnits(0)).toBe(0);
  });

  it('mm -> pixels at a given dpi', () => {
    expect(mmToPixels(100, 300)).toBe(1181);
    expect(mmToPixels(70, 300)).toBe(827);
    expect(mmToPixels(100, 200)).toBe(787);
    expect(mmToPixels(70, 200)).toBe(551);
  });

  // これが eSCL と WIA を1つの設定値から出せる根拠。壊れたら両経路が同時に狂う。
  it('0,0,100,70 @300dpi is 1181x827 in BOTH units', () => {
    const region = parseRegionMm('0,0,100,70');
    expect(regionToUnits(region)).toEqual({ xOffset: 0, yOffset: 0, width: 1181, height: 827 });
    expect(regionToPixels(region, 300)).toEqual({ xOffset: 0, yOffset: 0, width: 1181, height: 827 });
  });

  it('offsets convert too', () => {
    expect(regionToUnits({ x: 10, y: 20, w: 100, h: 70 })).toEqual({
      xOffset: 118,
      yOffset: 236,
      width: 1181,
      height: 827,
    });
  });

  // 原稿台の幅を mm で知るための逆向き。領域を無視する機種で札を切り出すとき、
  // 画像の幅px をこれで割った値が px/mm になる（機器ごとの校正の代わり）。
  it('1/300 inch -> mm', () => {
    expect(unitsToMm(2551)).toBeCloseTo(216, 1); // 実機が申告する MaxWidth
    expect(unitsToMm(3507)).toBeCloseTo(296.9, 1);
    expect(unitsToMm(0)).toBe(0);
    expect(unitsToMm(mmToUnits(100))).toBeCloseTo(100, 1);
  });
});

describe('clampRegionUnits', () => {
  const caps = { maxWidth: 2551, maxHeight: 3508 };

  it('leaves a region that fits alone', () => {
    const u = { xOffset: 0, yOffset: 0, width: 1181, height: 827 };
    expect(clampRegionUnits(u, caps)).toEqual(u);
  });

  it('clamps a region that overhangs the platen', () => {
    const u = { xOffset: 2000, yOffset: 0, width: 1181, height: 827 };
    expect(clampRegionUnits(u, caps)).toEqual({ xOffset: 2000, yOffset: 0, width: 551, height: 827 });
  });

  it('is a no-op when the device did not advertise caps', () => {
    const u = { xOffset: 0, yOffset: 0, width: 1181, height: 827 };
    expect(clampRegionUnits(u, {})).toEqual(u);
  });

  it('rejects an origin that is off the platen entirely', () => {
    expect(() => clampRegionUnits({ xOffset: 3000, yOffset: 0, width: 100, height: 100 }, caps)).toThrowError(
      /原稿台/
    );
  });
});
