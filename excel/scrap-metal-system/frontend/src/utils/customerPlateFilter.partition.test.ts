import { describe, expect, it } from 'vitest';
import { partitionCustomerPlateDetails, plateDetailStanding } from './customerPlateFilter';
import type { Customer } from '../types';

const c = (id: number, over: Partial<Customer> = {}) => ({ id, name: `客${id}`, plateNo: '3', region: '', ...over }) as Customer;

describe('車牌詳細で 3 段に分ける（大王 2026-10-13・草図 WVs79ovhrw3YKdA9xTKJEF）', () => {
  const list = [
    c(1),                                                           // 未登録
    c(2, { plateRegion: '相模' }),                                  // 違う
    c(3, { plateRegion: '湘南', plateClass: '300' }),               // 一致
    c(4, { plateNo: '1909', slipPlateLastUsedAt: '2026-10-12', slipPlateRegion: '湘南' }),   // 伝票の詳細で一致
    c(5, { plateNo: '7018' }),                                      // 档案の車号が違い伝票も無い → 未登録扱い
  ];

  it('🔴 一致 → 未登録（元の順）の順、違うは別（畳む）', () => {
    const r = partitionCustomerPlateDetails(list, { plateNo: '3', plateRegion: '湘南' });
    expect(r.ordered.map((x) => x.id)).toEqual([3, 4, 1, 5]);
    expect(r.mismatched.map((x) => x.id)).toEqual([2]);
    expect(r.standing.get(3)).toBe('match');
    expect(r.standing.get(1)).toBe('unknown');
  });

  it('何も入れていない・打ちかけ（分類 2 桁）・0 号は絞らない（元の並びのまま）', () => {
    expect(partitionCustomerPlateDetails(list, { plateNo: '3' }).ordered.map((x) => x.id)).toEqual([1, 2, 3, 4, 5]);
    expect(plateDetailStanding(list[2], { plateNo: '3', plateClass: '30' })).toBeNull();
    expect(plateDetailStanding(list[2], { plateNo: '0', plateRegion: '湘南' })).toBeNull();
  });

  it('入れた項目のどれかが食い違えば「違う」（一致が他にあっても）', () => {
    expect(plateDetailStanding(list[2], { plateNo: '3', plateRegion: '湘南', plateClass: '500' })).toBe('mismatch');
    expect(plateDetailStanding(list[2], { plateNo: '3', plateRegion: '湘南', plateClass: '300' })).toBe('match');
  });
});
