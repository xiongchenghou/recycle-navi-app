import { beforeEach, describe, expect, it, vi } from 'vitest';

const getMock = vi.fn();
const postMock = vi.fn();

vi.mock('./client', () => ({
  default: {
    get: (...args: unknown[]) => getMock(...args),
    post: (...args: unknown[]) => postMock(...args),
  },
}));

import { cashControlApi } from './cashControl';
import type { VarianceSettlementRequest } from '../types/cashControl';

const denominations = {
  yen10000: 1,
  yen5000: 2,
  yen1000: 3,
  yen500: 4,
  yen100: 5,
  yen50: 6,
  yen10: 7,
  yen5: 8,
  yen1: 9,
} as const;

const varianceSettlementBase = {
  settlementDenominations: denominations,
  finalDenominations: denominations,
  reason: '差額精算',
  pin: '1234',
};

const operatorProviderSettlement: VarianceSettlementRequest = {
  ...varianceSettlementBase,
  fundsProviderOperatorId: 7,
};
const namedProviderSettlement: VarianceSettlementRequest = {
  ...varianceSettlementBase,
  fundsProviderName: '外部資金提供者',
};
const sealedOverageSettlement: VarianceSettlementRequest = {
  ...varianceSettlementBase,
  sealNo: 'SEAL-001',
};

// @ts-expect-error provider operator and external name are mutually exclusive
const mixedProviderSettlement: VarianceSettlementRequest = {
  ...varianceSettlementBase,
  fundsProviderOperatorId: 7,
  fundsProviderName: '担当者',
};
// @ts-expect-error shortage provider and overage seal are mutually exclusive
const providerAndSealSettlement: VarianceSettlementRequest = {
  ...varianceSettlementBase,
  fundsProviderOperatorId: 7,
  sealNo: 'SEAL-002',
};
// @ts-expect-error exactly one settlement source is required
const missingSettlementSource: VarianceSettlementRequest = varianceSettlementBase;

void operatorProviderSettlement;
void namedProviderSettlement;
void sealedOverageSettlement;
void mixedProviderSettlement;
void providerAndSealSettlement;
void missingSettlementSource;

beforeEach(() => {
  getMock.mockReset();
  postMock.mockReset();
  getMock.mockResolvedValue({ data: {} });
  postMock.mockResolvedValue({ data: {} });
});

describe('cashControlApi read contract', () => {
  it('reads the operator workspace and ADMIN manager overview from distinct routes', async () => {
    await cashControlApi.getWorkspace();
    await cashControlApi.getManagerOverview();

    expect(getMock).toHaveBeenNthCalledWith(1, '/cash-control/workspace');
    expect(getMock).toHaveBeenNthCalledWith(2, '/cash-control/manager/overview');
  });

  it('reads one immutable event by its server id', async () => {
    await cashControlApi.getEvent(42);
    expect(getMock).toHaveBeenCalledWith('/cash-control/events/42');
  });

  it('reads adjudication evidence only from the ADMIN route', async () => {
    await cashControlApi.getAdjudication('session-1');
    expect(getMock).toHaveBeenCalledWith('/cash-control/count-sessions/session-1/adjudication');
  });

  it('reads variance and SAFE finalize command contexts before enabling ADMIN writes', async () => {
    await cashControlApi.getVarianceSettlementContext('session-2');
    await cashControlApi.getSafeFinalizeContext('session-3');

    expect(getMock).toHaveBeenNthCalledWith(
      1,
      '/cash-control/count-sessions/session-2/variance-settlement-context',
    );
    expect(getMock).toHaveBeenNthCalledWith(
      2,
      '/cash-control/count-sessions/session-3/safe-finalize-context',
    );
  });
});

describe('cashControlApi Task 2/3 physical-cash commands', () => {
  it('sends exact transfer fields, a stable idempotency key and PIN-safe 401 handling', async () => {
    const body = {
      toAccount: 'PURCHASE_DRAWER' as const,
      denominations,
      pin: '1234',
      reason: '朝の補充',
    };

    await cashControlApi.transfer(body, 'transfer-key');

    expect(postMock).toHaveBeenCalledWith('/cash-control/transfers', body, {
      headers: { 'Idempotency-Key': 'transfer-key' },
      skipAuthRedirect: true,
    });
  });

  it('sends exact external-cash fields only to SAFE', async () => {
    const body = {
      direction: 'IN' as const,
      source: 'BANK',
      externalReference: 'bank-20260831-1',
      denominations,
      pin: '1234',
      reason: '銀行から補充',
    };

    await cashControlApi.externalCash(body, 'external-key');

    expect(postMock).toHaveBeenCalledWith('/cash-control/safe/external-cash', body, {
      headers: { 'Idempotency-Key': 'external-key' },
      skipAuthRedirect: true,
    });
  });

  it('keeps custody initiate/cancel non-PIN commands separate from confirm/emergency PIN commands', async () => {
    await cashControlApi.initiateCustody(
      'PURCHASE_DRAWER',
      { incomingOperatorId: 8, reason: '夜勤へ交代' },
      'init-key',
    );
    await cashControlApi.confirmCustody('handover-1', { pin: '1234' }, 'confirm-key');
    await cashControlApi.cancelCustody('handover-1', { reason: '担当変更' }, 'cancel-key');
    await cashControlApi.emergencyTakeover(
      'handover-1',
      { pin: '1234', reason: '受取人が退勤済み' },
      'emergency-key',
    );

    expect(postMock).toHaveBeenNthCalledWith(
      1,
      '/cash-control/accounts/PURCHASE_DRAWER/custody-handovers',
      { incomingOperatorId: 8, reason: '夜勤へ交代' },
      { headers: { 'Idempotency-Key': 'init-key' } },
    );
    expect(postMock).toHaveBeenNthCalledWith(
      2,
      '/cash-control/custody-handovers/handover-1/confirm',
      { pin: '1234' },
      { headers: { 'Idempotency-Key': 'confirm-key' }, skipAuthRedirect: true },
    );
    expect(postMock).toHaveBeenNthCalledWith(
      3,
      '/cash-control/custody-handovers/handover-1/cancel',
      { reason: '担当変更' },
      { headers: { 'Idempotency-Key': 'cancel-key' } },
    );
    expect(postMock).toHaveBeenNthCalledWith(
      4,
      '/cash-control/custody-handovers/handover-1/emergency-takeover',
      { pin: '1234', reason: '受取人が退勤済み' },
      { headers: { 'Idempotency-Key': 'emergency-key' }, skipAuthRedirect: true },
    );
  });

  it('keeps order handover and payout return as explicit row-specific commands', async () => {
    const handover = {
      slipVersion: 3,
      confirmationAmount: 25_000,
      handoverState: 'CASH_DELIVERED' as const,
      pin: '1234',
    };
    const cashReturn = { confirmationAmount: 25_000, reason: '伝票取消後の返金', pin: '1234' };

    await cashControlApi.handoverOrderCash(71, handover, 'order-key');
    await cashControlApi.returnCash(91, cashReturn, 'return-key');

    expect(postMock).toHaveBeenNthCalledWith(1, '/cash-control/orders/71/cash-handover', handover, {
      headers: { 'Idempotency-Key': 'order-key' },
      skipAuthRedirect: true,
    });
    expect(postMock).toHaveBeenNthCalledWith(2, '/cash-control/events/91/cash-return', cashReturn, {
      headers: { 'Idempotency-Key': 'return-key' },
      skipAuthRedirect: true,
    });
  });
});

describe('cashControlApi Task 4 closing commands', () => {
  it('posts baseline and count-session commands to their exact routes', async () => {
    const baseline = {
      purchaseCustodianOperatorId: 7,
      pettyCustodianOperatorId: 8,
      reason: '切替開始',
      pin: '1234',
    };
    const attempt = { countState: 'COUNT_CONFIRMED' as const, denominations };

    await cashControlApi.startBaseline(baseline, 'baseline-key');
    await cashControlApi.startCount(
      'PETTY_CASH',
      { countState: 'COUNT_STARTED' },
      'start-key',
    );
    await cashControlApi.submitCountAttempt('session-1', attempt, 'attempt-key');
    await cashControlApi.cancelCount('session-1', { reason: '入力をやり直す' }, 'cancel-count-key');

    expect(postMock).toHaveBeenNthCalledWith(
      1,
      '/cash-control/cutover/baseline-start',
      baseline,
      { headers: { 'Idempotency-Key': 'baseline-key' }, skipAuthRedirect: true },
    );
    expect(postMock).toHaveBeenNthCalledWith(
      2,
      '/cash-control/accounts/PETTY_CASH/count-sessions',
      { countState: 'COUNT_STARTED' },
      { headers: { 'Idempotency-Key': 'start-key' } },
    );
    expect(postMock).toHaveBeenNthCalledWith(
      3,
      '/cash-control/count-sessions/session-1/attempts',
      attempt,
      { headers: { 'Idempotency-Key': 'attempt-key' } },
    );
    expect(postMock).toHaveBeenNthCalledWith(
      4,
      '/cash-control/count-sessions/session-1/cancel',
      { reason: '入力をやり直す' },
      { headers: { 'Idempotency-Key': 'cancel-count-key' } },
    );
  });

  it('posts ADMIN adjudication, variance, SAFE finalize and reopen with PIN-safe handling', async () => {
    const adjudicate = { selectedAttemptId: 12, reason: '二件一致を採用', pin: '1234' };
    const settlement = {
      settlementDenominations: denominations,
      finalDenominations: denominations,
      fundsProviderOperatorId: 7,
      reason: '不足補足',
      pin: '1234',
    };
    const finalize = {
      envelopes: [{ envelopeId: 3, sealNo: 'S-003' }],
      nextReviewAt: '2026-09-30T09:00:00+09:00',
      reason: '月次確認',
      pin: '1234',
    };

    await cashControlApi.adjudicate('session-1', adjudicate, 'adjudicate-key');
    await cashControlApi.settleVariance('session-1', settlement, 'settlement-key');
    await cashControlApi.finalizeSafe('session-1', finalize, 'finalize-key');
    await cashControlApi.reopen(44, { reason: '再確認', pin: '1234' }, 'reopen-key');

    const pinConfig = (key: string) => ({
      headers: { 'Idempotency-Key': key },
      skipAuthRedirect: true,
    });
    expect(postMock).toHaveBeenNthCalledWith(
      1,
      '/cash-control/count-sessions/session-1/adjudicate',
      adjudicate,
      pinConfig('adjudicate-key'),
    );
    expect(postMock).toHaveBeenNthCalledWith(
      2,
      '/cash-control/count-sessions/session-1/variance-settlement',
      settlement,
      pinConfig('settlement-key'),
    );
    expect(postMock).toHaveBeenNthCalledWith(
      3,
      '/cash-control/count-sessions/session-1/safe-finalize',
      finalize,
      pinConfig('finalize-key'),
    );
    expect(postMock).toHaveBeenNthCalledWith(
      4,
      '/cash-control/close-versions/44/reopen',
      { reason: '再確認', pin: '1234' },
      pinConfig('reopen-key'),
    );
  });
});
