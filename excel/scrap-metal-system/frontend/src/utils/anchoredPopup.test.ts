import { describe, expect, it } from 'vitest';
import { placeAnchoredPopup, type AnchoredPopupInput } from './anchoredPopup';

const base: AnchoredPopupInput = {
  anchor: { left: 100, right: 250, top: 80, bottom: 120 },
  viewport: { left: 0, top: 0, width: 800, height: 600 },
  width: 320, height: 300, maxHeight: 256,
};

describe('anchored popup placement follows visible space', () => {
  it('opens below an input when its full capped height fits', () => {
    expect(placeAnchoredPopup(base)).toEqual({ left: 100, top: 124, width: 320, maxHeight: 256, side: 'bottom' });
  });

  it('opens above a low input regardless of its worksheet row number', () => {
    expect(placeAnchoredPopup({ ...base, anchor: { ...base.anchor, top: 480, bottom: 520 } })).toEqual({
      left: 100, top: 220, width: 320, maxHeight: 256, side: 'top',
    });
  });

  it('caps menu height to the larger actual gap in a short viewport', () => {
    expect(placeAnchoredPopup({
      ...base, viewport: { ...base.viewport, height: 375 },
      anchor: { ...base.anchor, top: 180, bottom: 220 },
    })).toEqual({ left: 100, top: 8, width: 320, maxHeight: 168, side: 'top' });
  });

  it('uses natural height when a short menu fits the preferred side', () => {
    expect(placeAnchoredPopup({
      ...base, height: 40, preferredSide: 'top',
    })).toMatchObject({ top: 36, side: 'top' });
  });

  it('flips a top-preferred action menu when there is no room above', () => {
    expect(placeAnchoredPopup({ ...base, preferredSide: 'top' })).toMatchObject({ top: 124, side: 'bottom' });
  });

  it('clamps both edges and shrinks overwide popups using the shared viewport rule', () => {
    expect(placeAnchoredPopup({
      ...base, width: 720, align: 'end', viewport: { ...base.viewport, width: 375 },
    })).toMatchObject({ left: 8, width: 359 });
  });

  it('keeps a layer inside an offset visual viewport after mobile zoom or keyboard resize', () => {
    expect(placeAnchoredPopup({
      ...base, width: 288, height: 430, maxHeight: 430, align: 'end', preferredSide: 'top',
      anchor: { left: 370, right: 410, top: 360, bottom: 390 },
      viewport: { left: 50, top: 100, width: 375, height: 300 },
    })).toEqual({ left: 122, top: 108, width: 288, maxHeight: 248, side: 'top' });
  });
});
