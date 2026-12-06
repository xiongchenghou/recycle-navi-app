import client from './client';
import type {
  AdjudicateRequest,
  AdjudicationView,
  BaselineResult,
  BaselineStartRequest,
  BlindAttemptResult,
  BusinessMovementResult,
  CancelCountRequest,
  CashAccountCode,
  CashBusinessContext,
  CashActiveCountSession,
  CashEventDetail,
  CashManagerOverview,
  CashReturnRequest,
  CashTransferResult,
  CashWorkspace,
  CountAttemptRequest,
  CountTerminalResult,
  CustodyInitiateRequest,
  CustodyResult,
  EmergencyTakeoverRequest,
  ExternalCashRequest,
  ExternalCashResult,
  OrderCashHandoverRequest,
  PinActionRequest,
  ReasonActionRequest,
  ReopenRequest,
  ReopenResult,
  SafeFinalizeRequest,
  SafeFinalizeContext,
  SafeFinalizeResult,
  SpotCountResult,
  SpotCountSettleRequest,
  StartCountRequest,
  TransferRequest,
  VarianceSettlementRequest,
  VarianceSettlementContext,
  VarianceSettlementResult,
} from '../types/cashControl';

const commandConfig = (idempotencyKey: string, containsPin = false) => ({
  headers: { 'Idempotency-Key': idempotencyKey },
  ...(containsPin ? { skipAuthRedirect: true } : {}),
});

type CountCommandResult = CashActiveCountSession | BlindAttemptResult | CountTerminalResult;

/**
 * Typed access to the append-only cash-control boundary.
 *
 * There is intentionally no legacy fallback here.  A missing endpoint is a
 * deployment compatibility error, not permission to write through `/cash`.
 */
export const cashControlApi = {
  getBusinessContext: () => client.get<CashBusinessContext>('/cash-control/business-context'),
  getWorkspace: () => client.get<CashWorkspace>('/cash-control/workspace'),

  getManagerOverview: () =>
    client.get<CashManagerOverview>('/cash-control/manager/overview'),

  getEvent: (eventId: number) =>
    client.get<CashEventDetail>(`/cash-control/events/${eventId}`),

  transfer: (data: TransferRequest, idempotencyKey: string) =>
    client.post<CashTransferResult>(
      '/cash-control/transfers',
      data,
      commandConfig(idempotencyKey, true),
    ),

  externalCash: (data: ExternalCashRequest, idempotencyKey: string) =>
    client.post<ExternalCashResult>(
      '/cash-control/safe/external-cash',
      data,
      commandConfig(idempotencyKey, true),
    ),

  initiateCustody: (
    accountCode: Exclude<CashAccountCode, 'SAFE_RESERVE'>,
    data: CustodyInitiateRequest,
    idempotencyKey: string,
  ) => client.post<CustodyResult>(
    `/cash-control/accounts/${accountCode}/custody-handovers`,
    data,
    commandConfig(idempotencyKey),
  ),

  confirmCustody: (handoverId: string, data: PinActionRequest, idempotencyKey: string) =>
    client.post<CustodyResult>(
      `/cash-control/custody-handovers/${handoverId}/confirm`,
      data,
      commandConfig(idempotencyKey, true),
    ),

  cancelCustody: (handoverId: string, data: ReasonActionRequest, idempotencyKey: string) =>
    client.post<CustodyResult>(
      `/cash-control/custody-handovers/${handoverId}/cancel`,
      data,
      commandConfig(idempotencyKey),
    ),

  emergencyTakeover: (
    handoverId: string,
    data: EmergencyTakeoverRequest,
    idempotencyKey: string,
  ) => client.post<CustodyResult>(
    `/cash-control/custody-handovers/${handoverId}/emergency-takeover`,
    data,
    commandConfig(idempotencyKey, true),
  ),

  handoverOrderCash: (
    slipId: number,
    data: OrderCashHandoverRequest,
    idempotencyKey: string,
  ) => client.post<BusinessMovementResult>(
    `/cash-control/orders/${slipId}/cash-handover`,
    data,
    commandConfig(idempotencyKey, true),
  ),

  returnCash: (payoutEventId: number, data: CashReturnRequest, idempotencyKey: string) =>
    client.post<BusinessMovementResult>(
      `/cash-control/events/${payoutEventId}/cash-return`,
      data,
      commandConfig(idempotencyKey, true),
    ),

  startBaseline: (data: BaselineStartRequest, idempotencyKey: string) =>
    client.post<BaselineResult>(
      '/cash-control/cutover/baseline-start',
      data,
      commandConfig(idempotencyKey, true),
    ),

  startCount: (
    accountCode: CashAccountCode,
    data: StartCountRequest,
    idempotencyKey: string,
  ) => client.post<CashActiveCountSession>(
    `/cash-control/accounts/${accountCode}/count-sessions`,
    data,
    commandConfig(idempotencyKey),
  ),

  submitCountAttempt: (
    sessionId: string,
    data: CountAttemptRequest,
    idempotencyKey: string,
  ) => client.post<CountCommandResult>(
    `/cash-control/count-sessions/${sessionId}/attempts`,
    data,
    commandConfig(idempotencyKey),
  ),

  getAdjudication: (sessionId: string) =>
    client.get<AdjudicationView>(
      `/cash-control/count-sessions/${sessionId}/adjudication`,
    ),

  getVarianceSettlementContext: (sessionId: string) =>
    client.get<VarianceSettlementContext>(
      `/cash-control/count-sessions/${sessionId}/variance-settlement-context`,
    ),

  getSafeFinalizeContext: (sessionId: string) =>
    client.get<SafeFinalizeContext>(
      `/cash-control/count-sessions/${sessionId}/safe-finalize-context`,
    ),

  adjudicate: (sessionId: string, data: AdjudicateRequest, idempotencyKey: string) =>
    client.post<CountCommandResult>(
      `/cash-control/count-sessions/${sessionId}/adjudicate`,
      data,
      commandConfig(idempotencyKey, true),
    ),

  cancelCount: (sessionId: string, data: CancelCountRequest, idempotencyKey: string) =>
    client.post<CountCommandResult>(
      `/cash-control/count-sessions/${sessionId}/cancel`,
      data,
      commandConfig(idempotencyKey),
    ),

  settleVariance: (
    sessionId: string,
    data: VarianceSettlementRequest,
    idempotencyKey: string,
  ) => client.post<VarianceSettlementResult>(
    `/cash-control/count-sessions/${sessionId}/variance-settlement`,
    data,
    commandConfig(idempotencyKey, true),
  ),

  finalizeSafe: (sessionId: string, data: SafeFinalizeRequest, idempotencyKey: string) =>
    client.post<SafeFinalizeResult>(
      `/cash-control/count-sessions/${sessionId}/safe-finalize`,
      data,
      commandConfig(idempotencyKey, true),
    ),

  settleSafeSpotCount: (
    sessionId: string,
    data: SpotCountSettleRequest,
    idempotencyKey: string,
  ) => client.post<SpotCountResult>(
    `/cash-control/count-sessions/${sessionId}/safe-spot-count`,
    data,
    commandConfig(idempotencyKey, true),
  ),

  reopen: (closeId: number, data: ReopenRequest, idempotencyKey: string) =>
    client.post<ReopenResult>(
      `/cash-control/close-versions/${closeId}/reopen`,
      data,
      commandConfig(idempotencyKey, true),
    ),
};
