import { describe, expect, it } from 'vitest';
import { counterInvoiceAnswerPending, formatInvoiceNumberForCounter, parseCounterInvoiceConfirm } from './counterInvoiceConfirm';

describe('counterInvoiceConfirm', () => {
  it('display の値が T＋13 桁のときだけ号码块を出す', () => {
    expect(parseCounterInvoiceConfirm({ number: 'T9234567890123' })).toEqual({ number: 'T9234567890123' });
    expect(parseCounterInvoiceConfirm({ number: '9234567890123' })).toBeNull();
    expect(parseCounterInvoiceConfirm({ number: 'T923456789012' })).toBeNull();
    expect(parseCounterInvoiceConfirm(null)).toBeNull();
    expect(parseCounterInvoiceConfirm('T9234567890123')).toBeNull();
  });

  it('号码块があって客がまだ選んでいないときだけ主釦を止める', () => {
    const c = { number: 'T9234567890123' };
    expect(counterInvoiceAnswerPending(c, 'NONE')).toBe(true);
    expect(counterInvoiceAnswerPending(c, 'CONFIRMED')).toBe(false);
    expect(counterInvoiceAnswerPending(c, 'DENIED')).toBe(false);
    expect(counterInvoiceAnswerPending(null, 'NONE')).toBe(false);
  });

  it('番号は 1＋4＋4＋4 に区切って見せる', () => {
    expect(formatInvoiceNumberForCounter('T9234567890123')).toBe('T9 2345 6789 0123');
    expect(formatInvoiceNumberForCounter('abc')).toBe('abc');
  });
});
