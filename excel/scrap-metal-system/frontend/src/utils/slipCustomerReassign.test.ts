import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { canReassignSlipCustomer } from './slipCustomerReassign';

describe('お客様を付け替える（大王 2026-10-15 草稿 v2）: 入口を出す伝票', () => {
  it('印刷済み・記入済みの仕入伝票に出す（記入済み＝結算済みでも直せる）', () => {
    expect(canReassignSlipCustomer({ status: 'PRINTED', slipType: 'PURCHASE' })).toBe(true);
    expect(canReassignSlipCustomer({ status: 'LEDGER_CONFIRMED', slipType: 'PURCHASE' })).toBe(true);
    expect(canReassignSlipCustomer({ status: 'PRINTED', slipType: undefined })).toBe(true);
  });

  it('下書き（伝票入力で直せる）・作廃・販売には出さない', () => {
    expect(canReassignSlipCustomer({ status: 'SAVED', slipType: 'PURCHASE' })).toBe(false);
    expect(canReassignSlipCustomer({ status: 'VOID', slipType: 'PURCHASE' })).toBe(false);
    expect(canReassignSlipCustomer({ status: 'PRINTED', slipType: 'SALE' })).toBe(false);
  });

  it('🔴 交易履歴の詳細に入口がある（条件は純関数・JSX に書き足さない）', () => {
    const page = readFileSync(new URL('../pages/TransactionHistory.tsx', import.meta.url), 'utf8');
    expect(page).toMatch(/canReassignSlipCustomer\(detailSlip\) && \(/);
    expect(page).toContain('data-testid="history-reassign-customer"');
    expect(page).toContain('<SlipCustomerReassignDialog');
  });
});
