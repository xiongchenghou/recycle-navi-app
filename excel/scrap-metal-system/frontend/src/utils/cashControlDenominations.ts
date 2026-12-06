import type { CashDenominations } from '../types/cashControl';

export type CashDenominationField = keyof CashDenominations;
export type CashDenominationDraft = Record<CashDenominationField, string>;

export const CASH_DENOMINATION_FIELDS = [
  { field: 'yen10000', value: 10_000 },
  { field: 'yen5000', value: 5_000 },
  { field: 'yen1000', value: 1_000 },
  { field: 'yen500', value: 500 },
  { field: 'yen100', value: 100 },
  { field: 'yen50', value: 50 },
  { field: 'yen10', value: 10 },
  { field: 'yen5', value: 5 },
  { field: 'yen1', value: 1 },
] as const satisfies ReadonlyArray<{ field: CashDenominationField; value: number }>;

export function emptyCashDenominationDraft(): CashDenominationDraft {
  return {
    yen10000: '',
    yen5000: '',
    yen1000: '',
    yen500: '',
    yen100: '',
    yen50: '',
    yen10: '',
    yen5: '',
    yen1: '',
  };
}

export type CashDenominationParseResult =
  | { ok: true; denominations: CashDenominations }
  | { ok: false; field: CashDenominationField; reason: 'blank' | 'invalid' };

/** Converts a completed draft without ever coercing blank to zero. */
export function parseCashDenominationDraft(
  draft: CashDenominationDraft,
): CashDenominationParseResult {
  const denominations = {} as CashDenominations;
  for (const { field } of CASH_DENOMINATION_FIELDS) {
    const raw = draft[field].trim();
    if (raw === '') return { ok: false, field, reason: 'blank' };
    if (!/^\d+$/.test(raw)) return { ok: false, field, reason: 'invalid' };
    const quantity = Number(raw);
    if (!Number.isSafeInteger(quantity) || quantity > 2_147_483_647) {
      return { ok: false, field, reason: 'invalid' };
    }
    denominations[field] = quantity;
  }
  return { ok: true, denominations };
}

/** The only client-side total: a summary of the operator's current input. */
export function cashDenominationTotal(denominations: CashDenominations): number {
  let total = 0;
  for (const { field, value } of CASH_DENOMINATION_FIELDS) {
    total += denominations[field] * value;
    if (!Number.isSafeInteger(total)) {
      throw new RangeError('Cash denomination total exceeds the browser safe integer range');
    }
  }
  return total;
}
