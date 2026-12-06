import client from './client';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';
import type {
  Payable,
  PayableStatus,
  PayableSummary,
  PayablePayment,
  CreatePayablePaymentRequest,
  CreatePayablePaymentResponse,
  BankReconciliationRow,
  CreateBankReconciliationRequest,
} from '../types';

export const payableApi = {
  /** 買掛金一覧（status / customerId / 期日範囲でフィルタ可） */
  getPayables: (params?: {
    status?: PayableStatus;
    customerId?: number;
    dueFrom?: string;
    dueTo?: string;
  }) => client.get<Payable[]>('/payables', { params }),

  /** サマリー（未払 / 一部支払 / 期日超過 / 本日期日 / 前払残高） */
  getSummary: () => client.get<PayableSummary>('/payables/summary'),

  /** 支払履歴 */
  getPayments: (params?: { customerId?: number; from?: string; to?: string }) =>
    client.get<PayablePayment[]>('/payables/payments', { params }),

  /** 支払登録（allocations 省略 → 古い順自動充当、余りは前払へ） */
  createPayment: (data: CreatePayablePaymentRequest, idempotencyKey?: string) =>
    client.post<CreatePayablePaymentResponse>('/payables/payments', data, {
      ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
      ...(data.method === 'CASH' ? { skipAuthRedirect: true } : {}),
    }),

  /** 同じ客の前回の振込先（BOARD #42）。無ければ 204（data は空） */
  getLastTransferAccount: (customerId: number) =>
    client.get<PayablePayment | ''>(`/payables/customers/${customerId}/last-transfer-account`),

  /** 支払取消（ADMIN 限定） */
  voidPayment: (id: number) => client.post(`/payables/payments/${id}/void`),

  /** 支払明細書PDF（取引先 × 支払期日の1枚。相手へ渡す紙） */
  getStatementPdf: (customerId: number, dueDate: string) =>
    client.get<Blob>('/payables/statement/pdf', {
      params: { customerId, dueDate },
      responseType: 'blob',
      timeout: LONG_API_TIMEOUT_MS,
    }),

  /** 振込支払と銀行明細の照合チェックリスト（最新の照合結果つき） */
  getBankReconciliation: (params?: { from?: string; to?: string }) =>
    client.get<BankReconciliationRow[]>('/payables/bank-reconciliation', { params }),

  /** 元支払を更新せず、照合結果を追加式監査として記録 */
  reconcileBankPayment: (paymentId: number, data: CreateBankReconciliationRequest) =>
    client.post<BankReconciliationRow>(`/payables/payments/${paymentId}/bank-reconciliations`, data),
};
