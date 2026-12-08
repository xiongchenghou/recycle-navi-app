import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROWS_PER_SLIP, continuationSizes, splitNote } from './continuation';

/** 後端の正本 SlipContinuationPlanTest の表（1〜30 行）をそのまま読む。後端が切り方を変えたらここが赤になる */
const javaTest = readFileSync(resolve(__dirname, '../../backend/src/test/java/com/scrapmetalrecycling/util/SlipContinuationPlanTest.java'), 'utf8');
const table = [...javaTest.matchAll(/"(\d+)\|([\d+]+)"/g)].map((m) => [Number(m[1]), m[2].split('+').map(Number)] as const);

describe('続き伝票の切り方 ＝ 後端 SlipContinuationPlan.split（大王 09-23・断網でも同じ切り方）', () => {
  it('後端の表が読めている（1〜30 行）', () => expect(table.map(([n]) => n)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1)));
  it.each(table)('%i 行 → %j', (n, want) => expect(continuationSizes(n)).toEqual(want));
  it('0 行以下は空', () => { expect(continuationSizes(0)).toEqual([]); expect(continuationSizes(-3)).toEqual([]); });
  it('1 枚 7 行', () => expect(ROWS_PER_SLIP).toBe(7));
});

describe('保存前に「何枚に分かれるか」を言う', () => {
  it('7 行までは言わない', () => expect(splitNote(7)).toBe(''));
  it('8 行 → 2 枚（5＋3）', () => expect(splitNote(8)).toBe('8 行あるので 2 枚に分けて保存します（5＋3 行）'));
  it('15 行 → 3 枚（5＋5＋5）', () => expect(splitNote(15)).toBe('15 行あるので 3 枚に分けて保存します（5＋5＋5 行）'));
});
