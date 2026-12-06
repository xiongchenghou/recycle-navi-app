import { describe, expect, it } from 'vitest';
import { detailsRowsHiddenBelow } from './counterFlow';

/* 行高・字の fit は counterDetailsLayout.test.ts（裁定 232〔仮番〕で置き換えた） */
describe('detailsRowsHiddenBelow', () => {
  const rows = Array.from({ length: 8 }, (_, i) => ({ top: 34 + i * 34, height: 34 }));
  it('窓の下端より中心が下の行を数える', () => {
    expect(detailsRowsHiddenBelow(rows, 0, 34 + 6 * 34)).toBe(2);
  });
  it('一番下まで滾らせれば 0', () => {
    expect(detailsRowsHiddenBelow(rows, 200, 34 + 6 * 34)).toBe(0);
  });
});
