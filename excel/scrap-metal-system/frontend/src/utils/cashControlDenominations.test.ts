import { describe, expect, it } from 'vitest';
import {
  CASH_DENOMINATION_FIELDS,
  cashDenominationTotal,
  emptyCashDenominationDraft,
  parseCashDenominationDraft,
} from './cashControlDenominations';

describe('cash-control nine-denomination draft', () => {
  it('contains the nine active Japanese denominations and never yen2000', () => {
    expect(CASH_DENOMINATION_FIELDS.map((item) => item.value)).toEqual([
      10_000, 5_000, 1_000, 500, 100, 50, 10, 5, 1,
    ]);
    expect(CASH_DENOMINATION_FIELDS.map((item) => item.field)).not.toContain('yen2000');
  });

  it('creates a fresh all-blank draft so blank is never silently zero', () => {
    const first = emptyCashDenominationDraft();
    const second = emptyCashDenominationDraft();

    expect(Object.values(first)).toEqual(['', '', '', '', '', '', '', '', '']);
    first.yen10000 = '1';
    expect(second.yen10000).toBe('');
    expect(parseCashDenominationDraft(second)).toEqual({
      ok: false,
      field: 'yen10000',
      reason: 'blank',
    });
  });

  it('accepts explicit zero for every field, including a legitimate all-zero blind count', () => {
    const parsed = parseCashDenominationDraft({
      yen10000: '0', yen5000: '0', yen1000: '0', yen500: '0', yen100: '0',
      yen50: '0', yen10: '0', yen5: '0', yen1: '0',
    });

    expect(parsed).toEqual({
      ok: true,
      denominations: {
        yen10000: 0, yen5000: 0, yen1000: 0, yen500: 0, yen100: 0,
        yen50: 0, yen10: 0, yen5: 0, yen1: 0,
      },
    });
  });

  it('rejects negative, decimal and unsafe quantities instead of coercing them', () => {
    const valid = {
      yen10000: '1', yen5000: '2', yen1000: '3', yen500: '4', yen100: '5',
      yen50: '6', yen10: '7', yen5: '8', yen1: '9',
    };

    expect(parseCashDenominationDraft({ ...valid, yen5000: '-1' })).toEqual({
      ok: false, field: 'yen5000', reason: 'invalid',
    });
    expect(parseCashDenominationDraft({ ...valid, yen100: '1.5' })).toEqual({
      ok: false, field: 'yen100', reason: 'invalid',
    });
    expect(parseCashDenominationDraft({ ...valid, yen1: '9007199254740992' })).toEqual({
      ok: false, field: 'yen1', reason: 'invalid',
    });
  });

  it('accepts Java int maximum quantities and rejects the first out-of-range value', () => {
    const boundary = {
      yen10000: '2147483647', yen5000: '0', yen1000: '0', yen500: '0', yen100: '0',
      yen50: '0', yen10: '0', yen5: '0', yen1: '0',
    };

    expect(parseCashDenominationDraft(boundary)).toEqual({
      ok: true,
      denominations: {
        yen10000: 2_147_483_647, yen5000: 0, yen1000: 0, yen500: 0, yen100: 0,
        yen50: 0, yen10: 0, yen5: 0, yen1: 0,
      },
    });
    expect(parseCashDenominationDraft({ ...boundary, yen10000: '2147483648' })).toEqual({
      ok: false, field: 'yen10000', reason: 'invalid',
    });
  });

  it('calculates only the operator-entered draft total from a completed vector', () => {
    expect(cashDenominationTotal({
      yen10000: 1, yen5000: 1, yen1000: 1, yen500: 1, yen100: 1,
      yen50: 1, yen10: 1, yen5: 1, yen1: 1,
    })).toBe(16_666);
  });
});
