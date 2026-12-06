import { describe, expect, it } from 'vitest';
import { CLICK_GRACE_MS, CLICK_SLOP_PX, DRAG_START_PX, shouldStartMouseDrag } from './productSelectorDragGuard';

describe('マウスで掴むか（⑦ drag-guard）', () => {
  it('口径の数字（草稿どおり 8px・16px・0.18 秒）', () => {
    expect([DRAG_START_PX, CLICK_SLOP_PX, CLICK_GRACE_MS]).toEqual([8, 16, 180]);
  });
  it('🔴 押してすぐ（0.18 秒未満）は 16px 以内の揺れを点選にする（旧い 4px では掴んでいた）', () => {
    expect(shouldStartMouseDrag(5, 50)).toBe(false);
    expect(shouldStartMouseDrag(12, 100)).toBe(false);
    expect(shouldStartMouseDrag(16, 179)).toBe(false);
  });
  it('押してすぐでも 16px を超えて動かせば掴む', () => {
    expect(shouldStartMouseDrag(17, 0)).toBe(true);
    expect(shouldStartMouseDrag(270, 10)).toBe(true);
  });
  it('🔴 0.18 秒以上押していれば 8px を超えたら掴む（8px ちょうどはまだ点選）', () => {
    expect(shouldStartMouseDrag(8, 180)).toBe(false);
    expect(shouldStartMouseDrag(8.5, 180)).toBe(true);
    expect(shouldStartMouseDrag(9, 2000)).toBe(true);
  });
  it('動いていない・測れない値では掴まない', () => {
    expect(shouldStartMouseDrag(0, 5000)).toBe(false);
    expect(shouldStartMouseDrag(Number.NaN, 5000)).toBe(false);
  });
});
