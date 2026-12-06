import { describe, expect, it } from 'vitest';
import { DRAG_RANGE_MIN_PX, isPlainLeftMouse, shouldEnterRange } from './dragRangeSelect';

const same = (a: { r: number }, b: { r: number }) => a.r === b.r;
const base = { button: 0, pointerType: 'mouse', shiftKey: false, altKey: false, ctrlKey: false, metaKey: false };

describe('isPlainLeftMouse', () => {
  it('素の左ボタン＋マウスだけ true', () => expect(isPlainLeftMouse(base)).toBe(true));
  it('🔴 ペン・タッチは始めない（スクロール／署名を吞まない）', () => {
    expect(isPlainLeftMouse({ ...base, pointerType: 'touch' })).toBe(false);
    expect(isPlainLeftMouse({ ...base, pointerType: 'pen' })).toBe(false);
  });
  it('右ボタン・修飾キー付きは別の手勢なので false', () => {
    expect(isPlainLeftMouse({ ...base, button: 2 })).toBe(false);
    for (const k of ['shiftKey', 'altKey', 'ctrlKey', 'metaKey'] as const) expect(isPlainLeftMouse({ ...base, [k]: true })).toBe(false);
  });
});

describe('shouldEnterRange', () => {
  const press = { x: 100, y: 100 };
  const far = { x: 100, y: 100 + DRAG_RANGE_MIN_PX + 10 };
  it('🔴 起点と同じセルの中では入らない（入力欄の文字選択のまま）', () => {
    expect(shouldEnterRange({ pressCell: { r: 1 }, cellUnderPointer: { r: 1 }, press, point: far, same })).toBe(false);
  });
  it('別のセルへ出て、十分動いていれば入る', () => {
    expect(shouldEnterRange({ pressCell: { r: 1 }, cellUnderPointer: { r: 2 }, press, point: far, same })).toBe(true);
  });
  it('境目での手の震え（最小移動量未満）では入らない', () => {
    expect(shouldEnterRange({ pressCell: { r: 1 }, cellUnderPointer: { r: 2 }, press, point: { x: 100, y: 101 }, same })).toBe(false);
  });
  it('起点が選べるセルでない／真下にセルが無いなら入らない', () => {
    expect(shouldEnterRange({ pressCell: null, cellUnderPointer: { r: 2 }, press, point: far, same })).toBe(false);
    expect(shouldEnterRange({ pressCell: { r: 1 }, cellUnderPointer: null, press, point: far, same })).toBe(false);
  });
});
