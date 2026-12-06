import { describe, expect, it } from 'vitest';
import { PICK_TOP_N, PICK_WINDOW_DAYS, appendPick, parsePickLog, pickLogKey, topPicks, type PickEntry } from './productPickLog';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 9, 9, 6, 0, 0);

describe('よく使う（個人・直近 30 日）', () => {
  it('回数の多い順。同数は最後に選んだ方が先', () => {
    const e: PickEntry[] = [[1, NOW - 5 * DAY], [2, NOW - 4 * DAY], [2, NOW - 3 * DAY], [3, NOW - 1 * DAY], [1, NOW - 2 * DAY], [3, NOW - 2 * DAY]];
    expect(topPicks(e, NOW)).toEqual([{ productId: 3, count: 2 }, { productId: 1, count: 2 }, { productId: 2, count: 2 }]);
  });
  it('🔴 30 日より古い選択は数えない（季節品が自然に入れ替わる）', () => {
    const e: PickEntry[] = [[9, NOW - (PICK_WINDOW_DAYS + 1) * DAY], [9, NOW - (PICK_WINDOW_DAYS + 2) * DAY], [4, NOW - DAY]];
    expect(topPicks(e, NOW)).toEqual([{ productId: 4, count: 1 }]);
  });
  it('上限 12 件。足すときに古い記録も落ちる', () => {
    const e: PickEntry[] = Array.from({ length: 20 }, (_, i) => [i + 1, NOW - i * 1000] as PickEntry);
    expect(topPicks(e, NOW)).toHaveLength(PICK_TOP_N);
    const grown = appendPick([[7, NOW - 40 * DAY]], 8, NOW);
    expect(grown).toEqual([[8, NOW]]);
  });
  it('壊れた記録・窓外・未来すぎる時刻は黙って捨てる', () => {
    expect(parsePickLog('{oops', NOW)).toEqual([]);
    expect(parsePickLog('{"a":1}', NOW)).toEqual([]);
    expect(parsePickLog(JSON.stringify([[1, NOW - DAY], ['x', NOW], [2, NOW - 90 * DAY], [3, NOW + 30 * DAY], [4]]), NOW)).toEqual([[1, NOW - DAY]]);
    expect(parsePickLog(null, NOW)).toEqual([]);
  });
  it('記録キーは設定キーから人ごとに決まる', () => {
    expect(pickLogKey('jinwa:product-selector:prefs:kuma')).toBe('jinwa:product-selector:picks:kuma');
  });
});
