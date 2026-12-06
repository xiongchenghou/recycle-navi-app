import { describe, expect, it } from 'vitest';
import { checkLedgerCancelReason, LEDGER_CANCEL_REASON_MAX } from './ledgerCancelReason';

describe('記帳取消の理由', () => {
  it('空・空白だけ・null は不可', () => {
    for (const bad of ['', '   ', '\n\t', null, undefined]) {
      expect(checkLedgerCancelReason(bad)).toEqual({ ok: false, reason: 'empty' });
    }
  });
  it('前後の空白は落として通す', () => {
    expect(checkLedgerCancelReason('  金額違い  ')).toEqual({ ok: true, value: '金額違い' });
  });
  it('200 字ちょうどは通り、201 字は不可（後端と同じ上限）', () => {
    expect(LEDGER_CANCEL_REASON_MAX).toBe(200);
    expect(checkLedgerCancelReason('あ'.repeat(200)).ok).toBe(true);
    expect(checkLedgerCancelReason('あ'.repeat(201))).toEqual({ ok: false, reason: 'tooLong' });
  });
});
