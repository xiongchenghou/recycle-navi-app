import { describe, expect, it } from 'vitest';
import { FIELD_CAR_SLOTS, stripSlots } from './fieldCarStrip';

describe('上の帯の車卡は 3 枠まで・溢れたら 3 枠目を「ほか N 台」に（v2 定稿 J3TefZ9opoLLkNSu9gMsxq）', () => {
  it('3 台までは全部並べる', () => {
    expect(FIELD_CAR_SLOTS).toBe(3);
    expect(stripSlots(['a', 'b', 'c'], 'c')).toEqual({ shown: ['a', 'b', 'c'], hidden: [] });
    expect(stripSlots(['a'], null)).toEqual({ shown: ['a'], hidden: [] });
  });
  it('4 台以上は 2 枚＋「ほか」・選んでいる車は必ず見える所に置く', () => {
    expect(stripSlots(['a', 'b', 'c', 'd'], 'a')).toEqual({ shown: ['a', 'b'], hidden: ['c', 'd'] });
    expect(stripSlots(['a', 'b', 'c', 'd'], 'b')).toEqual({ shown: ['a', 'b'], hidden: ['c', 'd'] });
    // 3 枚目を選んだ時も 2 枚目と差し替えて見える枠へ（境目 idx==2・変異 `>=`→`>` で選んだ車が隠れた）
    expect(stripSlots(['a', 'b', 'c', 'd'], 'c')).toEqual({ shown: ['a', 'c'], hidden: ['b', 'd'] });
    expect(stripSlots(['a', 'b', 'c', 'd'], 'd')).toEqual({ shown: ['a', 'd'], hidden: ['b', 'c'] });
  });
  it('選んでいる車が無い（null・一覧に無い）なら先頭の 2 枚', () => {
    expect(stripSlots(['a', 'b', 'c', 'd', 'e'], null)).toEqual({ shown: ['a', 'b'], hidden: ['c', 'd', 'e'] });
    expect(stripSlots(['a', 'b', 'c', 'd'], 'zz')).toEqual({ shown: ['a', 'b'], hidden: ['c', 'd'] });
  });
});
