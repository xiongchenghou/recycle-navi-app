import { describe, it, expect } from 'vitest';
import { foldPinyin } from './pinyinFold';

describe('foldPinyin — そり舌音の脱落を吸収する', () => {
  it.each([
    ['zhuangsi', 'zuangsi'],
    ['changtian', 'cangtian'],
    ['shitian', 'sitian'],
  ])('%s → %s', (input, expected) => {
    expect(foldPinyin(input)).toBe(expected);
  });

  it.each([
    ['bing', 'bin'],
    ['xing', 'xin'],
  ])('-ing → -in: %s → %s', (input, expected) => {
    expect(foldPinyin(input)).toBe(expected);
  });

  it('-eng → -en は zh/ch/sh 折り畳みと合成される', () => {
    expect(foldPinyin('zheng')).toBe('zen');
    expect(foldPinyin('cheng')).toBe('cen');
    expect(foldPinyin('sheng')).toBe('sen');
  });

  it('ang は畳まない(an と衝突させない)', () => {
    expect(foldPinyin('zhang')).toBe('zang');
    expect(foldPinyin('chang')).toBe('cang');
  });

  it('ü と v は u へ', () => {
    expect(foldPinyin('lü')).toBe('lu');
    expect(foldPinyin('lv')).toBe('lu');
  });

  it('大文字は小文字化される', () => {
    expect(foldPinyin('ZHANG')).toBe('zang');
  });

  it('冪等性: 畳んだ結果を再度畳んでも変わらない', () => {
    const samples = ['zhuangsi', 'shengtian', 'bintian', 'lüzetian', 'abc', ''];
    for (const s of samples) {
      const once = foldPinyin(s);
      expect(foldPinyin(once)).toBe(once);
    }
  });
});
