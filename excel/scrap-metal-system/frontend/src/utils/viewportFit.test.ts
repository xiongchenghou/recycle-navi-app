import { describe, it, expect } from 'vitest';
import { clampPopup, sanitizeStoredSize, VIEWPORT_MARGIN } from './viewportFit';

/**
 * 実測値で固定する。数字の出どころ:
 * - 440 = PlateCard の地域パネルの希望幅（`PlateCard.tsx` の `pw`）
 * - 375 = 大王が使っている端末の幅
 * - 319 = 開単画面でこのパネルが置かれる枠の実効幅
 */

describe('clampPopup — 画面の中に収める', () => {
  it('広い画面では希望どおり（触らない）', () => {
    expect(clampPopup({ triggerLeft: 300, popupW: 440, viewportW: 1440 }))
      .toEqual({ left: 300, width: 440 });
  });

  it('右へ溢れるときは左へ寄せる', () => {
    // 1000 幅、左 700 から 440 → 右が出るので 1000-440-8 = 552 へ
    expect(clampPopup({ triggerLeft: 700, popupW: 440, viewportW: 1000 }))
      .toEqual({ left: 552, width: 440 });
  });

  it('375px: left が負にならない（PlateCard の実バグ。修正前は −73）', () => {
    const r = clampPopup({ triggerLeft: 120, popupW: 440, viewportW: 375 });
    expect(r.left).toBe(VIEWPORT_MARGIN);
    expect(r.left).toBeGreaterThanOrEqual(0);
  });

  it('375px: 画面より広い希望幅は縮む', () => {
    const r = clampPopup({ triggerLeft: 120, popupW: 440, viewportW: 375 });
    expect(r.width).toBe(375 - 16); // 359
  });

  it('319px（開単の枠）でも左右どちらも出ない', () => {
    const r = clampPopup({ triggerLeft: 40, popupW: 440, viewportW: 319 });
    expect(r.left).toBe(8);
    expect(r.left + r.width).toBeLessThanOrEqual(319 - VIEWPORT_MARGIN);
  });

  it('どの起点でも両端が画面内に収まる（総当たり）', () => {
    for (const viewportW of [280, 319, 375, 414, 768, 1024, 1440]) {
      for (const popupW of [240, 300, 420, 440, 640]) {
        for (const triggerLeft of [-50, 0, 40, 120, 300, 900, 2000]) {
          const r = clampPopup({ triggerLeft, popupW, viewportW });
          const where = `vw=${viewportW} pw=${popupW} left=${triggerLeft}`;
          expect(r.left, where).toBeGreaterThanOrEqual(0);
          expect(r.left + r.width, where).toBeLessThanOrEqual(viewportW);
          expect(r.width, where).toBeGreaterThan(0);
        }
      }
    }
  });

  it('margin は指定できる', () => {
    expect(clampPopup({ triggerLeft: 0, popupW: 999, viewportW: 375, margin: 16 }).left).toBe(16);
    expect(clampPopup({ triggerLeft: 0, popupW: 999, viewportW: 375, margin: 16 }).width).toBe(343);
  });
});

describe('sanitizeStoredSize — 永続化された寸法を今の画面へ合わせる', () => {
  const FB = { w: 720, h: 360 };

  it('広い画面では保存値をそのまま使う', () => {
    expect(sanitizeStoredSize({ w: 720, h: 360 }, 1440, FB)).toEqual({ w: 720, h: 360 });
  });

  it('375px: PC で保存した 720 が画面内へ縮む', () => {
    expect(sanitizeStoredSize({ w: 720, h: 360 }, 375, FB).w).toBe(359);
  });

  it('375px: リサイズ下限の 480 でも収まらないので縮む（本件の核心）', () => {
    // 保存され得る最小幅が 480 なので、PC で目一杯縮めても手機には入らない
    expect(sanitizeStoredSize({ w: 480, h: 360 }, 375, FB).w).toBe(359);
  });

  it('壊れた値・欠けた値は既定へ倒す', () => {
    expect(sanitizeStoredSize(null, 1440, FB)).toEqual(FB);
    expect(sanitizeStoredSize(undefined, 1440, FB)).toEqual(FB);
    expect(sanitizeStoredSize('壊れたJSON', 1440, FB)).toEqual(FB);
    expect(sanitizeStoredSize({}, 1440, FB)).toEqual(FB);
  });

  it('数値でない値が NaN のまま通らない（クランプは NaN を素通りする）', () => {
    const r = sanitizeStoredSize({ w: 'abc', h: 'xyz' }, 1440, FB);
    expect(Number.isFinite(r.w)).toBe(true);
    expect(Number.isFinite(r.h)).toBe(true);
    expect(r).toEqual(FB);
  });

  it('0 や負の値も既定へ倒す（幅 0 のパネルは開いていないのと同じ）', () => {
    expect(sanitizeStoredSize({ w: 0, h: -5 }, 1440, FB)).toEqual(FB);
  });

  it('高さは画面幅で縮めない（横だけの話）', () => {
    expect(sanitizeStoredSize({ w: 720, h: 900 }, 375, FB).h).toBe(900);
  });

  it('どんな保存値でも幅が画面を超えない（総当たり）', () => {
    for (const viewportW of [280, 375, 768, 1440]) {
      for (const w of [1, 100, 480, 720, 5000, NaN, -1]) {
        const r = sanitizeStoredSize({ w, h: 360 }, viewportW, FB);
        expect(r.w, `vw=${viewportW} w=${w}`).toBeLessThanOrEqual(viewportW - 16);
        expect(Number.isFinite(r.w), `vw=${viewportW} w=${w}`).toBe(true);
      }
    }
  });
});
