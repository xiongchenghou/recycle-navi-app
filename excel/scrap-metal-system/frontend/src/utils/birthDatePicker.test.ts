import { describe, expect, it } from 'vitest';
import {
  birthEras, daysInMonth, eraIndexOf, formatBirthDate, parseBirthDate, warekiNumber, warekiOfDate,
} from './birthDatePicker';

/**
 * 担当者の生年月日を「年 → 月 → 日」で選ぶ（草稿 F・大王 2026-09-26 19:3x 問答卡「大字和暦、小字西暦」「照草稿做」）。
 * iPad の日付ホイールは今日（2026 年）から始まり、1970 年生まれの客は 56 年ぶん回す必要があった。
 */
describe('年号の並び', () => {
  const today = new Date(2026, 8, 26);
  it('昭和（1926〜1989・64 年は 1 月 7 日まで）と平成（1989〜）の 2 枚。平成は今年 18 歳になる年（2008＝平成 20 年）まで', () => {
    expect(birthEras(today)).toEqual([
      { key: 'showa', start: 1926, from: 1, to: 64 },
      { key: 'heisei', start: 1989, from: 1, to: 20 },
    ]);
  });
  it('年が明けると上限も 1 年ずれる（固定の数字を持たない）', () => {
    expect(birthEras(new Date(2027, 0, 1))[1]!.to).toBe(21);
  });
});

describe('和暦の数字', () => {
  it('元年は「元」', () => {
    expect(warekiNumber(1926)).toEqual({ key: 'showa', n: '元' });
    expect(warekiNumber(1989)).toEqual({ key: 'heisei', n: '元' });
  });
  it('昭和 45 年 = 1970・平成 20 年 = 2008', () => {
    expect(warekiNumber(1970)).toEqual({ key: 'showa', n: '45' });
    expect(warekiNumber(2008)).toEqual({ key: 'heisei', n: '20' });
  });
  it('開く年号: 値の年を含む年号、無ければ昭和', () => {
    expect(eraIndexOf(1995)).toBe(1);
    expect(eraIndexOf(1970)).toBe(0);
    expect(eraIndexOf(null)).toBe(0);
  });
});

describe('月の日数', () => {
  it('2 月は閏年で 29', () => {
    expect(daysInMonth(2000, 2)).toBe(29);
    expect(daysInMonth(1900 + 70, 2)).toBe(28);
    expect(daysInMonth(1970, 4)).toBe(30);
    expect(daysInMonth(1970, 12)).toBe(31);
  });
});

describe('保存の形は従来どおり YYYY-MM-DD（PC・台帳は変えない）', () => {
  it('組み立て', () => {
    expect(formatBirthDate(1970, 3, 12)).toBe('1970-03-12');
  });
  it('読み戻し・壊れた値は null', () => {
    expect(parseBirthDate('1970-03-12')).toEqual({ y: 1970, m: 3, d: 12 });
    expect(parseBirthDate('')).toBeNull();
    expect(parseBirthDate('1970-02-30')).toBeNull();
    expect(parseBirthDate('abc')).toBeNull();
  });
});

describe('🔴 1989 年 1 月 1〜7 日は昭和 64 年（平成は 1 月 8 日から・A の査読 #345）', () => {
  it('日付まで判っていれば、その日の年号で名乗る', () => {
    expect(warekiOfDate(1989, 1, 7)).toEqual({ key: 'showa', n: '64' });
    expect(warekiOfDate(1989, 1, 8)).toEqual({ key: 'heisei', n: '元' });
    expect(warekiOfDate(1989, 12, 31)).toEqual({ key: 'heisei', n: '元' });
  });
  it('月日が未定なら年だけで（従来どおり）', () => {
    expect(warekiOfDate(1989, null, null)).toEqual({ key: 'heisei', n: '元' });
  });
  it('昭和の並びに 64（1989）が在る —— 証明書に「昭和64年」と刷ってある客が探せる', () => {
    const showa = birthEras(new Date(2026, 8, 27))[0]!;
    expect(showa.to).toBe(64);
  });
});
