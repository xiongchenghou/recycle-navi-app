import { describe, expect, it } from 'vitest';
import { normalizeLoginCode, toHalfWidthLoginInput } from './loginCode';

describe('ログインID の形（後端 LoginCodeNormalizer と同じ口径）', () => {
  it('IME のまま打った全角英数は入力欄でその場に半角へ', () => {
    expect(toHalfWidthLoginInput('ｔａｎａｋａ０１')).toBe('tanaka01');
    expect(toHalfWidthLoginInput('Tanaka ')).toBe('Tanaka ');
  });
  it('照合形は NFKC → 前後の空白 → 小文字', () => {
    expect(normalizeLoginCode(' ＴＡＮＡＫＡ　')).toBe('tanaka');
  });
});
