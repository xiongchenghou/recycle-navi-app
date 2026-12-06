/**
 * Task 2/3/4 cash-control HTTP contract.
 *
 * These types intentionally mirror the server vocabulary.  They are data
 * shapes only: financial totals, task order and permissions must never be
 * recomputed from them in the browser.
 */

export type CashAccountCode = 'SAFE_RESERVE' | 'PURCHASE_DRAWER' | 'PETTY_CASH';

export type CashDenominations = {
  yen10000: number;
  yen5000: number;
  yen1000: number;
  yen500: number;
  yen100: number;
  yen50: number;
  yen10: number;
  yen5: number;
  yen1: number;
};

export type CashAllowedAction =
  | 'START_BASELINE'
  | 'RECORD_EXTERNAL_CASH_IN'
  | 'RECORD_EXTERNAL_CASH_OUT'
  | 'TRANSFER_FROM_SAFE'
  | 'RECORD_PAYABLE_CASH'
  | 'RECORD_PETTY_EXPENSE'
  | 'HANDOVER_ORDER_CASH'
  | 'RETURN_CASH_PAYOUT'
  | 'INITIATE_CUSTODY'
  | 'CONFIRM_CUSTODY'
  | 'CANCEL_CUSTODY'
  | 'EMERGENCY_CUSTODY_TAKEOVER'
  | 'START_COUNT'
  | 'SUBMIT_COUNT'
  | 'VIEW_COUNT_ADJUDICATION'
  | 'ADJUDICATE_COUNT'
  | 'CANCEL_COUNT'
  | 'SETTLE_VARIANCE'
  | 'APPROVE_SAFE_CLOSE'
  | 'SETTLE_SAFE_SPOT_COUNT'
  | 'REOPEN_CLOSE'
  | 'VIEW_EVENT'
  | 'VIEW_ENVELOPE';

export type CashNextTask =
  | 'UNINITIALIZED'
  | 'BASELINE_COUNT_REQUIRED'
  | 'CUSTODY_PENDING'
  | 'CASH_HANDOVER_OUTSTANDING'
  | 'READY'
  | 'START_COUNT'
  | 'SUBMIT_COUNT'
  | 'RECOUNT_SECOND'
  | 'RECOUNT_THIRD'
  | 'ADMIN_ADJUDICATION_REQUIRED'
  | 'VARIANCE_SETTLEMENT_REQUIRED'
  | 'SAFE_ADMIN_APPROVAL_REQUIRED'
  | 'CLOSED'
  | 'NO_CLOSE_REQUIRED'
  | 'REOPENED'
  | 'BLOCKED';

export type CashTaskUrgency = 'BLOCKING' | 'ACTION_REQUIRED' | 'INFORMATIONAL';

export type CashPrimaryTaskTarget = {
  kind: 'WORKSPACE' | 'ACCOUNT' | 'CUSTODY_HANDOVER' | 'CASH_ORDER' | 'COUNT_SESSION';
  accountCode?: CashAccountCode;
  handoverId?: string;
  slipId?: number;
  slipVersion?: number;
  countSessionId?: string;
};

export type CashPrimaryTask = {
  type: CashNextTask;
  label: string;
  explanation: string;
  target: CashPrimaryTaskTarget;
  urgency: CashTaskUrgency;
  primaryAction?: CashAllowedAction;
  blockingReason?: string;
};

export type CashOperatorView = {
  operatorId: number;
  loginCode: string;
  name: string;
};

export type CashPeriodView = {
  periodId: number;
  periodStart: string;
  periodEnd: string;
  state: string;
  activeCloseVersionId?: number;
  closeRevision?: number;
  closeState?: string;
  closedAt?: string;
};

export type CashPendingCustody = {
  handoverId: string;
  outgoing: CashOperatorView;
  incoming: CashOperatorView;
  initiatedAt: string;
};

export type CashActiveCountSession = {
  sessionId: string;
  attemptCount: number;
  nextTask: CashNextTask;
  allowedActions: CashAllowedAction[];
};

export type CashVarianceCaseSummary = {
  varianceCaseId: number;
  kind: string;
  state: string;
};

export type CashCloseSummary = {
  closeVersionId: number;
  revision: number;
  state: string;
  closedAt: string;
};

export type CashAccountTask = {
  accountCode: CashAccountCode;
  readiness: string;
  currentPeriod?: CashPeriodView;
  currentCustodian?: CashOperatorView;
  pendingCustody?: CashPendingCustody;
  nextTask: CashNextTask;
  allowedActions: CashAllowedAction[];
  availableBalance?: number;
  restrictedBalance?: number | null;
  controlledTotal?: number;
  activeCountSession?: CashActiveCountSession;
  variance?: CashVarianceCaseSummary;
  activeClose?: CashCloseSummary;
};

export type OutstandingCashOrder = {
  slipId: number;
  slipVersion: number;
  slipNo: string;
  transactionDate: string;
  customerId?: number;
  customerName?: string;
  fullPlate?: string;
  paymentMethod: string;
  status: string;
  amount: number | null;
  cashPayoutEventId?: number;
  allowedActions: CashAllowedAction[];
};

export type CashBusinessContext = {
  mode: 'TWO_WALLET' | 'CASH_CONTROL';
  serverBusinessDate: string;
  allowedActions: ('RECORD_PETTY_EXPENSE' | 'RECORD_PAYABLE_CASH' | 'CORRECT_PETTY_EXPENSE' | 'DELETE_PETTY_EXPENSE')[];
  pinRequired: true;
};

export type CashWorkspace = {
  serverBusinessDate: string;
  operationalHorizon?: string;
  primaryTask: CashPrimaryTask;
  globalAllowedActions: CashAllowedAction[];
  accounts: CashAccountTask[];
  outstandingCashOrders: OutstandingCashOrder[];
  outstandingCashOrderCount: number;
  outstandingCashOrdersTruncated: boolean;
  companyControlledCashTotal?: number;
  controlledTotalRedacted: boolean;
  canManageFunds: boolean;
};

export type CashManagerAnomaly = {
  code: string;
  severity: string;
  accountCode?: CashAccountCode;
  detectedAt: string;
};

export type CashManagerEnvelope = {
  envelopeId: number;
  varianceCaseId: number;
  sealNo: string;
  amount: number | null;
  currentState: string;
  sealedBy: CashOperatorView;
  receivedBy?: CashOperatorView;
  sealedAt: string;
};

export type CashManagerEvent = {
  eventId: number;
  eventType: string;
  accountCode?: CashAccountCode;
  signedAmount?: number;
  occurredAt: string;
};

export type CashManagerOverview = {
  workspace: CashWorkspace;
  anomalies: CashManagerAnomaly[];
  envelopes: CashManagerEnvelope[];
  recentEvents: CashManagerEvent[];
  varianceQueue: CashVarianceCaseSummary[];
  varianceQueueTruncated: boolean;
};

export type CashPostingView = {
  accountCode: CashAccountCode;
  accountSeq: number;
  signedAmount: number;
  affectsOperatingExpected: boolean;
};

export type CashApprovalView = {
  approvalId: number;
  actionType: string;
  decision: string;
  approver: CashOperatorView;
  reason?: string;
  decidedAt: string;
};

export type CashEventDetail = {
  eventId: number;
  eventType: string;
  businessDate: string;
  occurredAt: string;
  amount: number;
  sourceType: string;
  sourceId: string;
  reason?: string;
  actor: CashOperatorView;
  transferId?: string;
  varianceCaseId?: number;
  envelopeId?: number;
  reversalOfEventId?: number;
  transfer?: {
    transferId: string;
    fromAccount: CashAccountCode;
    toAccount: CashAccountCode;
    amount: number;
    businessDate: string;
    occurredAt: string;
  };
  variance?: {
    varianceCaseId: number;
    accountCode: CashAccountCode;
    kind: string;
    originalExpected: number;
    initialActual: number;
    originalVariance: number;
    currentState: string;
    causeCode?: string;
    nextReviewAt?: string;
  };
  envelope?: {
    envelopeId: number;
    sealNo: string;
    amount: number;
    currentState: string;
    sealedAt: string;
    transitionedAt?: string;
  };
  postings: CashPostingView[];
  denominations: Record<string, number>;
  approvals: CashApprovalView[];
  cashReturn?: {
    payoutEventId: number;
    accountCode: CashAccountCode;
    confirmationAmount: number;
    returnEventId?: number;
    allowedActions: CashAllowedAction[];
    blockingReason?: string;
  };
};

export type TransferRequest = {
  toAccount: Exclude<CashAccountCode, 'SAFE_RESERVE'>;
  denominations: CashDenominations;
  pin: string;
  reason: string;
};

export type ExternalCashRequest = {
  direction: 'IN' | 'OUT';
  source: string;
  externalReference: string;
  denominations: CashDenominations;
  pin: string;
  reason: string;
};

export type CustodyInitiateRequest = { incomingOperatorId: number; reason?: string };
export type PinActionRequest = { pin: string };
export type ReasonActionRequest = { reason: string };
export type EmergencyTakeoverRequest = { pin: string; reason: string };

export type OrderCashHandoverRequest = {
  slipVersion: number;
  confirmationAmount: number;
  handoverState: 'CASH_DELIVERED';
  pin: string;
};

export type CashReturnRequest = {
  confirmationAmount: number;
  reason: string;
  pin: string;
};

export type BaselineStartRequest = {
  purchaseCustodianOperatorId: number;
  pettyCustodianOperatorId: number;
  reason: string;
  pin: string;
};

export type StartCountRequest = { countState: 'COUNT_STARTED' };
export type CountAttemptRequest = {
  countState: 'COUNT_CONFIRMED';
  denominations: CashDenominations;
};
export type AdjudicateRequest = { selectedAttemptId: number; reason: string; pin: string };
export type CancelCountRequest = { reason: string };

type VarianceSettlementRequestBase = {
  settlementDenominations: CashDenominations;
  finalDenominations: CashDenominations;
  reason: string;
  pin: string;
};

export type VarianceSettlementRequest = VarianceSettlementRequestBase & (
  | {
    fundsProviderOperatorId: number;
    fundsProviderName?: never;
    sealNo?: never;
  }
  | {
    fundsProviderOperatorId?: never;
    fundsProviderName: string;
    sealNo?: never;
  }
  | {
    fundsProviderOperatorId?: never;
    fundsProviderName?: never;
    sealNo: string;
  }
);

export type SafeFinalizeRequest = {
  envelopes: Array<{ envelopeId: number; sealNo: string }>;
  nextReviewAt?: string;
  reason: string;
  pin: string;
};

/** 月中の実査の確定（V72）。封印袋の照合も次回レビュー日も要らない —— 締めないから */
export type SpotCountSettleRequest = { reason: string; pin: string };

export type ReopenRequest = { reason: string; pin: string };

export type CashTransferResult = {
  transferId: string;
  eventId: number;
  fromAccount: CashAccountCode;
  toAccount: CashAccountCode;
  amount: number;
  businessDate: string;
  occurredAt: string;
  denominations: Record<string, number>;
};

export type ExternalCashResult = {
  eventId: number;
  eventType: string;
  source: string;
  externalReference: string;
  amount: number;
  businessDate: string;
  occurredAt: string;
  denominations: Record<string, number>;
};

export type CustodyResult = {
  handoverId: string;
  accountCode: CashAccountCode;
  state: string;
  outgoing: CashOperatorView;
  incoming: CashOperatorView;
  currentCustodian?: CashOperatorView;
  initiatedAt: string;
  actedAt?: string;
  reason?: string;
};

export type BusinessMovementResult = {
  eventId: number;
  eventType: string;
  accountCode: CashAccountCode;
  amount: number;
  businessDate: string;
  occurredAt: string;
  sourceType: string;
  sourceId: string;
};

export type BlindAttemptResult = {
  sessionId: string;
  attemptNoAccepted: number;
  nextTask: CashNextTask;
  allowedActions: CashAllowedAction[];
};

export type CountTerminalResult = {
  sessionId: string;
  closeVersionId?: number;
  nextTask: CashNextTask;
  allowedActions: CashAllowedAction[];
  expectedTotal?: number;
  actualTotal?: number;
  variance?: number;
};

export type AdjudicationView = {
  sessionId: string;
  attempts: Array<{ attemptId: number; attemptNo: number; denominations: CashDenominations; total: number }>;
  allowedActions: CashAllowedAction[];
};

export type VarianceSettlementContext = {
  sessionId: string;
  accountCode: Exclude<CashAccountCode, 'SAFE_RESERVE'>;
  varianceKind: 'SHORTAGE' | 'OVERAGE';
  expectedTotal: number;
  actualTotal: number;
  absoluteVariance: number;
  acceptedDenominations: CashDenominations;
  currentCustodian?: CashOperatorView;
  allowedActions: CashAllowedAction[];
  blockingReason?: string;
};

export type SafeEnvelopeContext = {
  envelopeId: number;
  sealNo: string;
  amount: number;
};

export type SafeFinalizeContext = {
  sessionId: string;
  accountCode: 'SAFE_RESERVE';
  closeMode: 'BASELINE' | 'NO_VARIANCE' | 'OPEN_VARIANCE';
  nextReviewRequired: boolean;
  eligibleEnvelopes: SafeEnvelopeContext[];
  allowedActions: CashAllowedAction[];
  blockingReason?: string;
};

export type BaselineResult = {
  operationalHorizon: string;
  nextTask: CashNextTask;
  allowedActions: CashAllowedAction[];
};

export type VarianceSettlementResult = {
  sessionId: string;
  closeVersionId: number;
  varianceCaseId: number;
  nextTask: CashNextTask;
};

export type SafeFinalizeResult = {
  sessionId: string;
  closeVersionId: number;
  closeState: string;
  nextTask: CashNextTask;
};

export type SpotCountResult = {
  sessionId: string;
  spotCountId: number;
  /** 差異ゼロなら帳簿を動かすイベントは作らない */
  adjustmentEventId?: number;
  expectedTotal: number;
  countedTotal: number;
  variance: number;
  nextTask: CashNextTask;
};

export type ReopenResult = {
  closeVersionId: number;
  accountCode: CashAccountCode;
  nextTask: CashNextTask;
  allowedActions: CashAllowedAction[];
};
