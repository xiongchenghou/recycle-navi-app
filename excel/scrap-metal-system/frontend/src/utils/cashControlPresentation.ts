import type { CashAccountCode, CashAllowedAction, CashNextTask } from '../types/cashControl';
import type { TranslateParams, TranslationKey } from '../i18n';

/** 画面文言の解決子。React の外なので hook は使えず、呼び出し側の t を受け取る（slipTypeGuard と同じ作法） */
export type CashPresentationT = (key: TranslationKey, params?: TranslateParams) => string;

type AccountPresentation = {
  name: string;
  meaning: string;
  physicalBox: string | null;
};

const ACCOUNT_PRESENTATION: Record<CashAccountCode, { nameKey: TranslationKey; meaningKey: TranslationKey; boxKey: TranslationKey | null }> = {
  SAFE_RESERVE: {
    nameKey: 'cash.account.safeReserve.name',
    meaningKey: 'cash.account.safeReserve.meaning',
    boxKey: null,
  },
  PURCHASE_DRAWER: {
    nameKey: 'cash.account.purchaseDrawer.name',
    meaningKey: 'cash.account.purchaseDrawer.meaning',
    boxKey: 'cash.account.physicalBoxA',
  },
  PETTY_CASH: {
    nameKey: 'cash.account.pettyCash.name',
    meaningKey: 'cash.account.pettyCash.meaning',
    boxKey: 'cash.account.physicalBoxB',
  },
};

const UNKNOWN_ACCOUNT = {
  nameKey: 'cash.account.unknown.name' as TranslationKey,
  meaningKey: 'cash.account.unknown.meaning' as TranslationKey,
  boxKey: null as TranslationKey | null,
};

const NEXT_TASK_KEYS: Record<CashNextTask, TranslationKey> = {
  UNINITIALIZED: 'cash.task.uninitialized',
  BASELINE_COUNT_REQUIRED: 'cash.task.baselineCountRequired',
  CUSTODY_PENDING: 'cash.task.custodyPending',
  CASH_HANDOVER_OUTSTANDING: 'cash.task.cashHandoverOutstanding',
  READY: 'cash.task.ready',
  START_COUNT: 'cash.task.startCount',
  SUBMIT_COUNT: 'cash.task.submitCount',
  RECOUNT_SECOND: 'cash.task.recountSecond',
  RECOUNT_THIRD: 'cash.task.recountThird',
  ADMIN_ADJUDICATION_REQUIRED: 'cash.task.adminAdjudicationRequired',
  VARIANCE_SETTLEMENT_REQUIRED: 'cash.task.varianceSettlementRequired',
  SAFE_ADMIN_APPROVAL_REQUIRED: 'cash.task.safeAdminApprovalRequired',
  CLOSED: 'cash.task.closed',
  NO_CLOSE_REQUIRED: 'cash.task.noCloseRequired',
  REOPENED: 'cash.task.reopened',
  BLOCKED: 'cash.task.blocked',
};

const ALLOWED_ACTION_KEYS: Record<CashAllowedAction, TranslationKey> = {
  START_BASELINE: 'cash.action.startBaseline',
  RECORD_EXTERNAL_CASH_IN: 'cash.action.recordExternalCashIn',
  RECORD_EXTERNAL_CASH_OUT: 'cash.action.recordExternalCashOut',
  TRANSFER_FROM_SAFE: 'cash.action.transferFromSafe',
  RECORD_PAYABLE_CASH: 'cash.action.recordPayableCash',
  RECORD_PETTY_EXPENSE: 'cash.action.recordPettyExpense',
  HANDOVER_ORDER_CASH: 'cash.action.handoverOrderCash',
  RETURN_CASH_PAYOUT: 'cash.action.returnCashPayout',
  INITIATE_CUSTODY: 'cash.action.initiateCustody',
  CONFIRM_CUSTODY: 'cash.action.confirmCustody',
  CANCEL_CUSTODY: 'cash.action.cancelCustody',
  EMERGENCY_CUSTODY_TAKEOVER: 'cash.action.emergencyCustodyTakeover',
  START_COUNT: 'cash.action.startCount',
  SUBMIT_COUNT: 'cash.action.submitCount',
  VIEW_COUNT_ADJUDICATION: 'cash.action.viewCountAdjudication',
  ADJUDICATE_COUNT: 'cash.action.adjudicateCount',
  CANCEL_COUNT: 'cash.action.cancelCount',
  SETTLE_VARIANCE: 'cash.action.settleVariance',
  APPROVE_SAFE_CLOSE: 'cash.action.approveSafeClose',
  SETTLE_SAFE_SPOT_COUNT: 'cash.action.settleSafeSpotCount',
  REOPEN_CLOSE: 'cash.action.reopenClose',
  VIEW_EVENT: 'cash.action.viewEvent',
  VIEW_ENVELOPE: 'cash.action.viewEnvelope',
};

const READINESS_KEYS: Record<string, TranslationKey> = {
  UNINITIALIZED: 'cash.readiness.uninitialized',
  READY: 'cash.readiness.ready',
  BLOCKED: 'cash.readiness.blocked',
  COUNTING: 'cash.readiness.counting',
  CLOSED: 'cash.readiness.closed',
};

const PERIOD_STATE_KEYS: Record<string, TranslationKey> = {
  BASELINE_REQUIRED: 'cash.period.baselineRequired',
  OPEN: 'cash.period.open',
  COUNTING: 'cash.period.counting',
  VARIANCE_PENDING: 'cash.period.variancePending',
  REOPENED: 'cash.period.reopened',
  BASELINE_CLOSED: 'cash.period.baselineClosed',
  CLOSED_OK: 'cash.period.closedOk',
  CLOSED_VARIANCE_SETTLED: 'cash.period.closedVarianceSettled',
  CLOSED_WITH_OPEN_VARIANCE: 'cash.period.closedWithOpenVariance',
};

const CASH_EVENT_KEYS: Record<string, TranslationKey> = {
  TRANSFER: 'cash.event.transfer',
  CASH_TRANSFER: 'cash.event.transfer',
  INTERNAL_TRANSFER: 'cash.event.transfer',
  BANK_TO_SAFE_IN: 'cash.event.bankToSafeIn',
  SAFE_EXTERNAL_OUT: 'cash.event.safeExternalOut',
  CASH_ORDER_PAID_OUT: 'cash.event.cashOrderPaidOut',
  CASH_ORDER_RETURN_IN: 'cash.event.cashOrderReturnIn',
  PETTY_EXPENSE_PAID_OUT: 'cash.event.pettyExpensePaidOut',
  PETTY_EXPENSE_RETURN_IN: 'cash.event.pettyExpenseReturnIn',
  PAYABLE_CASH_PAID_OUT: 'cash.event.payableCashPaidOut',
  PAYABLE_CASH_RETURN_IN: 'cash.event.payableCashReturnIn',
  VARIANCE_PROVIDER_REFUND_OUT: 'cash.event.varianceProviderRefundOut',
  SEALED_RELEASE_TO_SAFE_IN: 'cash.event.sealedReleaseToSafeIn',
  COUNT_CONFIRMED: 'cash.event.countConfirmed',
  MANUAL_COUNT_ADJUDICATION: 'cash.event.manualCountAdjudication',
};

export function cashAccountPresentation(accountCode: CashAccountCode, t: CashPresentationT): AccountPresentation {
  const p = ACCOUNT_PRESENTATION[accountCode] ?? UNKNOWN_ACCOUNT;
  return {
    name: t(p.nameKey),
    meaning: t(p.meaningKey),
    physicalBox: p.boxKey ? t(p.boxKey) : null,
  };
}

export function cashNextTaskLabel(nextTask: CashNextTask, t: CashPresentationT): string {
  const key = NEXT_TASK_KEYS[nextTask];
  return key ? t(key) : t('cash.task.unknown');
}

export function cashAllowedActionLabel(action: CashAllowedAction, t: CashPresentationT): string | null {
  const key = ALLOWED_ACTION_KEYS[action];
  return key ? t(key) : null;
}

export function cashReadinessLabel(readiness: string, t: CashPresentationT): string {
  const key = READINESS_KEYS[readiness];
  return key ? t(key) : t('cash.readiness.unknown');
}

export function cashPeriodStateLabel(state: string, t: CashPresentationT): string {
  const key = PERIOD_STATE_KEYS[state];
  return key ? t(key) : t('cash.period.unknown');
}

export function cashSeverityLabel(severity: string, t: CashPresentationT): string {
  if (severity === 'CRITICAL') return t('cash.severity.critical');
  if (severity === 'ERROR') return t('cash.severity.error');
  if (severity === 'WARNING') return t('cash.severity.warning');
  if (severity === 'INFO') return t('cash.severity.info');
  return t('cash.severity.default');
}

export function cashEventTypeLabel(eventType: string, t: CashPresentationT): string {
  const key = CASH_EVENT_KEYS[eventType];
  return key ? t(key) : t('cash.event.default');
}

export function cashOrderStatusLabel(status: string, t: CashPresentationT): string {
  if (status === 'PRINTED') return t('cash.order.printed');
  if (status === 'CASH_DELIVERED') return t('cash.order.delivered');
  if (status === 'VOIDED') return t('cash.order.voided');
  return t('cash.order.unknown');
}

/**
 * 金額の書式は言語で変えない — ¥ 表記と桁区切りは全言語共通（ledger 系の既定作法と同じ）。
 * `amount == null`（点検中などで額を伏せている状態）の表示だけは今まで日本語の
 * 「非表示」だったが、25 箇所の呼び出し元すべてに t を持ち回らせるほどの値打ちが
 * 無い低頻度の縁側なので、対象外として日本語のまま残す（意図的）。
 */
export function formatCashYen(amount: number | null | undefined): string {
  if (amount == null) return '非表示';
  const absolute = Math.abs(amount).toLocaleString('ja-JP');
  return amount < 0 ? `-¥${absolute}` : `¥${absolute}`;
}

/** 日付の書式は言語で変えない — 年月日の並びは共通（他画面の既定作法と同じ） */
export function formatCashBusinessDate(value: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return value;
  return `${match[1]}年${Number(match[2])}月${Number(match[3])}日`;
}
