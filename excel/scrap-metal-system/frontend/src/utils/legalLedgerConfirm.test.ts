import { describe, it, expect } from 'vitest';
import { LEDGER_CONFIRM_ABOVE, ledgerNeedsConfirm } from './legalLedgerConfirm';

describe('刷る前に確かめる境目（大王裁定 2026-09-18）', () => {
  it('🔴 境目は<b>件数</b>。条件を書いたかどうかでは決めない', () => {
    expect(ledgerNeedsConfirm(LEDGER_CONFIRM_ABOVE)).toBe(false);
    expect(ledgerNeedsConfirm(LEDGER_CONFIRM_ABOVE + 1)).toBe(true);
  });

  it('数えていない・0 件では確かめない（0 件の紙は記録として要る）', () => {
    expect(ledgerNeedsConfirm(null)).toBe(false);
    expect(ledgerNeedsConfirm(undefined)).toBe(false);
    expect(ledgerNeedsConfirm(0)).toBe(false);
  });
});
