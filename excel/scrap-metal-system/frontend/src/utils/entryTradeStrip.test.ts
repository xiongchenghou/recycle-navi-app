import { describe, expect, it } from 'vitest';
import { tradeStripAtTop } from './entryTradeStrip';

describe('第 10 版の交易条の置き場', () => {
  it('PC は客のカードの上の交易条、手機は従来どおりカードの中', () => {
    expect(tradeStripAtTop(false)).toBe(true);
    expect(tradeStripAtTop(true)).toBe(false);
  });
});
