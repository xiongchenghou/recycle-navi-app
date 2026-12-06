import client from './client';

/**
 * 後日払い（PAY_LATER）の未払い一覧と「支払う」。
 * 契約は後端 {@code PayLaterController} / {@code PayLaterRowDTO} が正本（ここは写すだけ）。
 */
export interface PayLaterRow {
  payableId: number;
  slipId: number;
  slipNo: number;
  customerName?: string | null;
  slipType?: string | null;
  /** 伝票の日（yyyy-MM-dd） */
  slipDate?: string | null;
  /** お支払予定日（yyyy-MM-dd） */
  dueDate?: string | null;
  amount: number;
  /** UNPAID / PAID / CANCELLED */
  status: string;
  /** 伝票の状態（SAVED なら未印刷＝まだ払えない） */
  slipStatus?: string | null;
  paidAt?: string | null;
  paidBy?: string | null;
}

export interface PayLaterSummaryResponse {
  dueToday: number;
  overdue: number;
}

export const payLaterApi = {
  list: (state: 'open' | 'paid' = 'open') => client.get<PayLaterRow[]>('/pay-later', { params: { state } }),
  summary: () => client.get<PayLaterSummaryResponse>('/pay-later/summary'),
  bySlipNo: (slipNo: number) => client.get<PayLaterRow>(`/pay-later/slip/${slipNo}`),
  pay: (slipId: number) => client.post<PayLaterRow>(`/pay-later/${slipId}/pay`),
};
