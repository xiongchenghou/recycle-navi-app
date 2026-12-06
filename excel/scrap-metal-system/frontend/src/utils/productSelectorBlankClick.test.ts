import { describe, expect, it } from 'vitest';
import { isOnOwnScrollbar } from './productSelectorBlankClick';

const box = (o: Partial<Record<'clientLeft' | 'clientTop' | 'clientWidth' | 'clientHeight' | 'offsetWidth' | 'offsetHeight', number>>) => ({
  clientLeft: 0, clientTop: 0, clientWidth: 300, clientHeight: 500, offsetWidth: 300, offsetHeight: 500, ...o,
});

describe('isOnOwnScrollbar（商品選択の空き判定から滚動条を外す）', () => {
  it('縦の滚動条（17px）の上は true・中身は false', () => {
    const el = box({ clientWidth: 283 });
    expect(isOnOwnScrollbar(el, 290, 100)).toBe(true);
    expect(isOnOwnScrollbar(el, 283, 100)).toBe(true);
    expect(isOnOwnScrollbar(el, 282, 100)).toBe(false);
  });
  it('横の滚動条の上は true', () => {
    expect(isOnOwnScrollbar(box({ clientHeight: 483 }), 10, 490)).toBe(true);
  });
  it('滚動条が無い（Mac の重ね表示）なら端を押しても false', () => {
    expect(isOnOwnScrollbar(box({}), 299, 499)).toBe(false);
  });
  it('枠線の分は滚動条と数えない', () => {
    const el = box({ clientLeft: 1, clientTop: 1, clientWidth: 298, clientHeight: 498 });
    expect(isOnOwnScrollbar(el, 299, 499)).toBe(false);
  });
  it('行内の要素（clientWidth=0・offsetWidth は実寸）は滚動条と数えない', () => {
    expect(isOnOwnScrollbar(box({ clientWidth: 0, clientHeight: 0, offsetWidth: 80, offsetHeight: 20 }), 40, 10)).toBe(false);
  });
});
