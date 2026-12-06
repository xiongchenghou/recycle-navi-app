import { describe, expect, it } from 'vitest';
import { PINNED_COLUMN_IDS, pinnedRightPx, pinShadowVisible } from './slipPinnedColumns';
import { SLIP_ITEM_COLUMNS } from './slipItemColumns';

describe('slipPinnedColumns（金額を右へ釘付け）', () => {
  it('釘付けの列は予算書の最後の 2 列（金額・消す）', () => {
    const ids = SLIP_ITEM_COLUMNS.map(c => c.id);
    expect(ids.slice(-2)).toEqual([...PINNED_COLUMN_IDS]);
  });

  it('消すは右端 0・金額は消すの幅だけ左', () => {
    expect(pinnedRightPx('clear', { clear: 32 })).toBe(0);
    expect(pinnedRightPx('amount', { clear: 32 })).toBe(32);
    // 消す列の幅が無くても 0（金額が消すの上に重なる）にせず、予算書の 32px で描く（画面を落とさない）
    expect(pinnedRightPx('amount', {})).toBe(32);
    expect(SLIP_ITEM_COLUMNS.find(c => c.id === 'clear')?.widthPx).toBe(32);
  });

  it('影は右に巻き残しがあるときだけ', () => {
    // 1366 幅: 器 1284・表 1308（24px 巻ける）
    expect(pinShadowVisible(0, 1284, 1308)).toBe(true);
    expect(pinShadowVisible(24, 1284, 1308)).toBe(false);
    // 小数の巻き位置
    expect(pinShadowVisible(23.4, 1284, 1308)).toBe(false);
    expect(pinShadowVisible(22, 1284, 1308)).toBe(true);
    // 巻く必要が無い
    expect(pinShadowVisible(0, 1500, 1500)).toBe(false);
  });
});
