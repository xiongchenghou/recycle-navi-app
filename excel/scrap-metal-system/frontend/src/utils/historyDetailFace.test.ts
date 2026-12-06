import { describe, expect, it } from 'vitest';
import { avatarInitial, detailDiffLines, detailTaxBasis, detailTaxRate, itemShares, plateText, recentSparkHeights } from './historyDetailFace';

describe('historyDetailFace', () => {
  it('tax basis: only a SALE slip with a rate snapshot is external', () => {
    expect(detailTaxBasis({ slipType: 'PURCHASE', taxRate: 10 })).toBe('internal');
    expect(detailTaxBasis({ slipType: 'SALE', taxRate: 10 })).toBe('external');
    expect(detailTaxBasis({ slipType: 'SALE', taxRate: null })).toBe('internal'); // 旧内税
    expect(detailTaxBasis({})).toBe('internal');
  });

  it('tax rate: an 8% sale shows 8, purchase and old internal-tax slips show 10', () => {
    expect(detailTaxRate({ slipType: 'SALE', taxRate: 8 })).toBe(8);
    expect(detailTaxRate({ slipType: 'SALE', taxRate: 10 })).toBe(10);
    expect(detailTaxRate({ slipType: 'SALE', taxRate: null })).toBe(10);
    expect(detailTaxRate({ slipType: 'PURCHASE', taxRate: 8 })).toBe(10);
  });

  it('plate text joins the parts and is empty without a number', () => {
    expect(plateText({ region: '相模', plateClass: '400', plateKana: 'あ', plateNo: '1234' })).toBe('相模 400 あ 1234');
    expect(plateText({ plateRegion: '湘南', region: '相模', plateNo: '12' })).toBe('湘南 12');
    expect(plateText({ region: '相模' })).toBe('');
  });

  it('diff lines: blank on the slip is not a difference, no customer means no diff', () => {
    const slip = { customerName: '青葉', plateNo: '1234', region: '相模' };
    expect(detailDiffLines(slip, null)).toEqual([]);
    expect(detailDiffLines(slip, { name: '青葉', plateNo: '1234', region: '相模' })).toEqual([]);
    expect(detailDiffLines({ ...slip, plateNo: '' }, { name: '青葉', plateNo: '9999' })).toEqual([]);
    expect(detailDiffLines(slip, { name: '北斗', plateNo: '5678', region: '相模' })).toEqual([
      { field: 'plate', slip: '相模 1234', file: '相模 5678' },
      { field: 'customer', slip: '青葉', file: '北斗' },
    ]);
  });

  it('item shares scale to the largest row and hide on single / non-positive rows', () => {
    expect(itemShares([1000, 500, 0, -200])).toEqual([100, 50, 0, 0]);
    expect(itemShares([1000, 10])).toEqual([100, 6]);
    expect(itemShares([1000])).toEqual([0]);
    expect(itemShares([0, 0])).toEqual([0, 0]);
  });

  it('spark heights are oldest→newest and need two trades', () => {
    expect(recentSparkHeights([200, 100])).toEqual([50, 100]);
    expect(recentSparkHeights([100])).toEqual([]);
    expect(recentSparkHeights([0, 0])).toEqual([8, 8]);
  });

  it('avatar initial skips spaces', () => {
    expect(avatarInitial('　青葉 太郎')).toBe('青');
    expect(avatarInitial('')).toBe('?');
    expect(avatarInitial(null)).toBe('?');
  });
});
