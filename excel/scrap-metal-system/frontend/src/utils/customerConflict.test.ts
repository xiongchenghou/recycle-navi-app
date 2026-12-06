import { describe, expect, it } from 'vitest';
import {
  activeCustomerEvidenceCount,
  draftFromCustomer, identityDirty, identityPayloads, normalizePlateNoDraft,
  parseCustomerIdentityConflict, plateMismatch, plateNoDraftValid,
} from './customerConflict';

const base = { name: '佐藤', nameKana: 'さとう', plateNo: '1234' };

describe('identityPayloads — 名前と車号は別々の本文、変更なしは送らない', () => {
  it('returns nothing when the draft equals the master', () => {
    expect(identityPayloads(base, draftFromCustomer(base))).toEqual({});
    expect(identityDirty(base, draftFromCustomer(base))).toBe(false);
  });

  it('sends only the name when the kana was not touched (backend regenerates it)', () => {
    expect(identityPayloads(base, { ...draftFromCustomer(base), name: ' 佐藤商店 ' })).toEqual({ name: { name: '佐藤商店' } });
  });

  it('sends the typed kana together with the name when the kana was touched', () => {
    const draft = { ...draftFromCustomer(base), name: '佐藤商店', kana: 'さとうしょうてん', kanaTouched: true };
    expect(identityPayloads(base, draft)).toEqual({ name: { name: '佐藤商店', nameKana: 'さとうしょうてん' } });
  });

  it('a touched-but-emptied kana falls back to regeneration', () => {
    const draft = { ...draftFromCustomer(base), name: '佐藤商店', kana: '', kanaTouched: true };
    expect(identityPayloads(base, draft)).toEqual({ name: { name: '佐藤商店' } });
  });

  it('kana-only edits still go through the name payload', () => {
    const draft = { ...draftFromCustomer(base), kana: 'さいとう', kanaTouched: true };
    expect(identityPayloads(base, draft)).toEqual({ name: { name: '佐藤', nameKana: 'さいとう' } });
  });

  it('plate changes never carry the name', () => {
    const payloads = identityPayloads(base, { ...draftFromCustomer(base), plateNo: '５６７８' });
    expect(payloads).toEqual({ plate: { plateNo: '5678' } });
    expect(payloads.plate).not.toHaveProperty('name');
  });

  it('an emptied plate is reported as a change so the panel can refuse it', () => {
    expect(identityPayloads(base, { ...draftFromCustomer(base), plateNo: '' })).toEqual({ plate: { plateNo: '' } });
    expect(plateNoDraftValid('')).toBe(false);
    expect(plateNoDraftValid('12345')).toBe(false);
    expect(plateNoDraftValid('0')).toBe(true);
  });
});

describe('normalizePlateNoDraft', () => {
  it('keeps at most four half-width digits', () => {
    expect(normalizePlateNoDraft('１２-３４５')).toBe('1234');
    expect(normalizePlateNoDraft('ab')).toBe('');
  });
});

describe('parseCustomerIdentityConflict', () => {
  it('reads the backend 409 shape with the rival', () => {
    const parsed = parseCustomerIdentityConflict({ response: { status: 409, data: {
      code: 'CUSTOMER_IDENTITY_CONFLICT', message: '同じ名前・車号', conflict: { id: 99, name: '佐藤', plateNo: '5678', merged: true, mergedIntoCustomerId: 77 },
    } } });
    expect(parsed).toEqual({ message: '同じ名前・車号', rival: { id: 99, name: '佐藤', plateNo: '5678', merged: true, mergedIntoCustomerId: 77 } });
  });

  it('ignores other errors and other 409s', () => {
    expect(parseCustomerIdentityConflict(new Error('offline'))).toBeNull();
    expect(parseCustomerIdentityConflict({ response: { status: 500, data: { code: 'CUSTOMER_IDENTITY_CONFLICT' } } })).toBeNull();
    expect(parseCustomerIdentityConflict({ response: { status: 409, data: { message: '別の 409' } } })).toBeNull();
  });

  it('tolerates a 409 without a rival block', () => {
    expect(parseCustomerIdentityConflict({ response: { status: 409, data: { code: 'CUSTOMER_IDENTITY_CONFLICT', message: 'x' } } }))
      .toEqual({ message: 'x', rival: null });
  });
});

describe('plateMismatch — 名前で選んだ候補の登録車号と打った車号', () => {
  it('asks only when both exist, the typed one is a plate, and they differ', () => {
    expect(plateMismatch('15', '1234')).toBe(true);
    expect(plateMismatch('1234', '1234')).toBe(false);
    expect(plateMismatch('', '1234')).toBe(false);
    expect(plateMismatch('15', '')).toBe(false);
    expect(plateMismatch('abc', '1234')).toBe(false);
  });
});

describe('activeCustomerEvidenceCount — 顧客名の行の履歴小札', () => {
  it('shows the lifetime count for the tab customer', () => {
    expect(activeCustomerEvidenceCount({ customerId: 7, totalTransactions: 541 }, 7)).toBe(541);
  });

  it('falls back to the 12-month count when the lifetime one was reset to zero', () => {
    expect(activeCustomerEvidenceCount({ customerId: 7, totalTransactions: 0, visitCount12m: 4 }, 7)).toBe(4);
  });

  it('shows nothing for another customer, no tab customer, or no history at all', () => {
    expect(activeCustomerEvidenceCount({ customerId: 8, totalTransactions: 5 }, 7)).toBeNull();
    expect(activeCustomerEvidenceCount({ customerId: 7, totalTransactions: 5 }, null)).toBeNull();
    expect(activeCustomerEvidenceCount(null, 7)).toBeNull();
    expect(activeCustomerEvidenceCount({ customerId: 7, totalTransactions: 0, visitCount12m: 0 }, 7)).toBeNull();
  });
});
