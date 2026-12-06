import { describe, it, expect } from 'vitest';
import { formatYen, formatSignedYen } from './money';

describe('formatYen（金額表示の一本化）', () => {
  it('正数は千位区切り', () => {
    expect(formatYen(1234567)).toBe('¥1,234,567');
  });

  it('0 は ¥0（「値が無い」とは区別する）', () => {
    expect(formatYen(0)).toBe('¥0');
  });

  it('負数は符号を前に出す（-¥1,234 であって ¥-1,234 ではない）', () => {
    expect(formatYen(-1234)).toBe('-¥1,234');
  });

  it('null / undefined は「値が無い」ので -', () => {
    expect(formatYen(null)).toBe('-');
    expect(formatYen(undefined)).toBe('-');
  });

  it('小数は切り捨て（円に銭は無い）', () => {
    expect(formatYen(1234.9)).toBe('¥1,234');
    expect(formatYen(-1234.9)).toBe('-¥1,234');
  });

  it('NaN は - に倒す（画面に NaN を出さない）', () => {
    expect(formatYen(Number.NaN)).toBe('-');
  });
});

describe('formatSignedYen（差額の表示 — プラスにも符号を出す）', () => {
  it('0 は符号を付けない（ぴったり合っている顔）', () => {
    expect(formatSignedYen(0)).toBe('¥0');
  });

  it('正数は + を前に出す', () => {
    expect(formatSignedYen(200)).toBe('+¥200');
    expect(formatSignedYen(1234567)).toBe('+¥1,234,567');
  });

  it('負数は - を前に出す（¥-200 にしない）', () => {
    expect(formatSignedYen(-200)).toBe('-¥200');
    expect(formatSignedYen(-1234567)).toBe('-¥1,234,567');
  });

  it('小数は切り捨て', () => {
    expect(formatSignedYen(200.9)).toBe('+¥200');
    expect(formatSignedYen(-200.9)).toBe('-¥200');
  });

  it('切り捨てて 0 になったら符号を付けない（-¥0 を出さない）', () => {
    expect(formatSignedYen(-0.4)).toBe('¥0');
    expect(formatSignedYen(0.4)).toBe('¥0');
  });

  it('null / undefined は「値が無い」ので -', () => {
    expect(formatSignedYen(null)).toBe('-');
    expect(formatSignedYen(undefined)).toBe('-');
  });

  it('NaN は - に倒す', () => {
    expect(formatSignedYen(Number.NaN)).toBe('-');
  });

  it('符号を外すと formatYen と同じ字面になる', () => {
    expect(formatSignedYen(-1234)).toBe(formatYen(-1234));
    expect(formatSignedYen(0)).toBe(formatYen(0));
    expect(formatSignedYen(1234)).toBe('+' + formatYen(1234));
  });
});
