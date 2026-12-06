import { describe, it, expect } from 'vitest';
import { canConfirmToLedger } from './slipLedgerEntryEligibility';

describe('canConfirmToLedger', () => {
  it('PRINTED かつ PURCHASE なら記帳できる', () => {
    expect(canConfirmToLedger({ status: 'PRINTED', slipType: 'PURCHASE' })).toBe(true);
  });

  it('slipType が無い（旧データ）場合も PURCHASE とみなして記帳できる', () => {
    expect(canConfirmToLedger({ status: 'PRINTED', slipType: undefined })).toBe(true);
  });

  it('VOID は記帳できない', () => {
    expect(canConfirmToLedger({ status: 'VOID', slipType: 'PURCHASE' })).toBe(false);
  });

  it('LEDGER_CONFIRMED は記帳できない（既に記帳済み）', () => {
    expect(canConfirmToLedger({ status: 'LEDGER_CONFIRMED', slipType: 'PURCHASE' })).toBe(false);
  });

  it('SALE 伝票は記帳できない（出荷管理で管理される）', () => {
    expect(canConfirmToLedger({ status: 'PRINTED', slipType: 'SALE' })).toBe(false);
  });

  it('SAVED（未印刷）は記帳できない', () => {
    expect(canConfirmToLedger({ status: 'SAVED', slipType: 'PURCHASE' })).toBe(false);
  });
});
