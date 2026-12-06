import { describe, it, expect } from 'vitest';
import { mergeColumnOrder } from './columnOrder';

const DEFINED = ['slipNo', 'date', 'plateNo', 'customerName', 'slipType', 'amount', 'actions'];

describe('mergeColumnOrder', () => {
  it('保存が無ければ既定をそのまま返す', () => {
    expect(mergeColumnOrder(null, DEFINED)).toEqual(DEFINED);
    expect(mergeColumnOrder(undefined, DEFINED)).toEqual(DEFINED);
    expect(mergeColumnOrder([], DEFINED)).toEqual(DEFINED);
  });

  it('列が増えても利用者の並び順は保たれる（この関数の存在理由）', () => {
    // 利用者が「金額を先頭に、車号を最後に」並べ替えていた状態。slipType はまだ無い。
    const saved = ['amount', 'slipNo', 'date', 'customerName', 'actions', 'plateNo'];

    const merged = mergeColumnOrder(saved, DEFINED);

    // 保存済みの相対順序が壊れていないこと
    const savedOnly = merged.filter((id) => saved.includes(id));
    expect(savedOnly).toEqual(saved);
    // 新しい列も必ず入る
    expect(merged).toContain('slipType');
    expect(merged).toHaveLength(DEFINED.length);
  });

  it('新しい列は既定での直前の列の後ろに入る（末尾送りにしない）', () => {
    const saved = ['slipNo', 'date', 'plateNo', 'customerName', 'amount', 'actions'];

    const merged = mergeColumnOrder(saved, DEFINED);

    // 既定では customerName の次が slipType。だから customerName の直後に来る。
    expect(merged.indexOf('slipType')).toBe(merged.indexOf('customerName') + 1);
    // 「操作」より後ろに行っていないこと
    expect(merged.indexOf('slipType')).toBeLessThan(merged.indexOf('actions'));
  });

  it('消えた列は捨てる', () => {
    const saved = ['slipNo', 'legacyColumn', 'date'];
    expect(mergeColumnOrder(saved, DEFINED)).not.toContain('legacyColumn');
  });

  it('壊れた保存（重複・全部未知）でも既定の集合を返す', () => {
    expect(mergeColumnOrder(['slipNo', 'slipNo', 'date'], DEFINED).sort()).toEqual([...DEFINED].sort());
    expect(mergeColumnOrder(['nope', 'gone'], DEFINED)).toEqual(DEFINED);
  });

  it('返す集合は常に既定と一致する（列が消えも増えもしない）', () => {
    const saved = ['actions', 'amount'];
    expect(mergeColumnOrder(saved, DEFINED).sort()).toEqual([...DEFINED].sort());
  });

  it('保存と既定が同じならそのまま', () => {
    expect(mergeColumnOrder(DEFINED, DEFINED)).toEqual(DEFINED);
  });

  it('複数の新列がまとめて入っても既定の相対順序を保つ', () => {
    const saved = ['slipNo', 'actions'];
    const merged = mergeColumnOrder(saved, DEFINED);
    // 新しく入った 5 本は既定どおりの並びで固まっている
    const inserted = merged.filter((id) => id !== 'slipNo' && id !== 'actions');
    expect(inserted).toEqual(['date', 'plateNo', 'customerName', 'slipType', 'amount']);
  });
});
