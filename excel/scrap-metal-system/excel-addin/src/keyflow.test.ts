import { describe, expect, it } from 'vitest';
import { parseNum } from './keyflow';

describe('数値欄', () => {
  it('全角・カンマ・空', () => {
    expect(parseNum('１，８２０')).toBe(1820);
    expect(parseNum('42.3')).toBe(42.3);
    expect(parseNum('')).toBe(0);
    expect(parseNum('4a')).toBeNaN();
    expect(parseNum('1e3')).toBeNaN(); // 指数表記は打ち間違いとして弾く
  });
});
