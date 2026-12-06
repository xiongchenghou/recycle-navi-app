import { describe, expect, it } from 'vitest';
import { keepIfSame } from './sameContent';

describe('keepIfSame —— 読み直した中身が同じなら前のオブジェクトを返す（静置で描き直さない）', () => {
  it('中身が同じなら前の参照のまま', () => {
    const prev = [{ id: 1, name: 'a' }];
    expect(keepIfSame(prev, [{ id: 1, name: 'a' }])).toBe(prev);
    const obj = { readiness: 'UNKNOWN' };
    expect(keepIfSame(obj, { readiness: 'UNKNOWN' })).toBe(obj);
    expect(keepIfSame<unknown[]>([], [])).toEqual([]);
  });
  it('🔴 1 か所でも違えば新しい方（変化を握り潰さない）', () => {
    const prev = [{ id: 1, name: 'a' }];
    const next = [{ id: 1, name: 'b' }];
    expect(keepIfSame(prev, next)).toBe(next);
    const n2 = [{ id: 1, name: 'a' }, { id: 2, name: 'c' }];
    expect(keepIfSame(prev, n2)).toBe(n2);
    expect(keepIfSame<{ a?: number } | null>(null, { a: 1 })).toEqual({ a: 1 });
    const n3 = { a: 1 };
    expect(keepIfSame<{ a?: number } | null>(n3, null)).toBeNull();
  });
});
