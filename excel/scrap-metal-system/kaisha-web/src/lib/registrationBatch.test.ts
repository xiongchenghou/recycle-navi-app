import { describe, expect, it } from 'vitest';
import type { CorporationHit } from '../api/lookup';
import { AUTO_CHECK_MAX, REG_BATCH_SIZE, chunkNumbers, pendingNumbers } from './registrationBatch';

function hit(n: string): CorporationHit {
  return {
    corporateNumber: n.slice(1), registrationNumber: n, name: '会社' + n, furigana: null,
    kind: '301', kindLabel: '株式会社', prefectureName: '神奈川県', cityName: '平塚市',
    streetNumber: null, postCode: null, closed: false, closeDate: null, updateDate: '2026-08-01',
  };
}
const nums = (n: number) => Array.from({ length: n }, (_, i) => 'T' + String(i + 1).padStart(13, '0'));

describe('registrationBatch: 候補ぜんぶの登録状況を押す前に出す', () => {
  it('10 件ずつに割る（国税庁の 1 リクエスト上限）', () => {
    expect(REG_BATCH_SIZE).toBe(10);
    expect(chunkNumbers(nums(23)).map((c) => c.length)).toEqual([10, 10, 3]);
    expect(chunkNumbers([])).toEqual([]);
    expect(chunkNumbers(nums(10)).length).toBe(1);
  });

  it('まだ確かめていない番号だけ・画面の順・重複は 1 回', () => {
    const visible = [hit('T1'), hit('T2'), hit('T2'), hit('T3')];
    expect(pendingNumbers(visible, new Set(['T2']))).toEqual(['T1', 'T3']);
    expect(pendingNumbers(visible, new Set(['T1', 'T2', 'T3']))).toEqual([]);
  });

  it('自動で確かめるのは 30 件まで（通信 3 回）—— 配額を守る', () => {
    expect(AUTO_CHECK_MAX).toBe(30);
    const visible = nums(50).map(hit);
    expect(pendingNumbers(visible, new Set())).toHaveLength(30);
    expect(chunkNumbers(pendingNumbers(visible, new Set()))).toHaveLength(3);
  });
});
