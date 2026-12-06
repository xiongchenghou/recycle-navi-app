import client from './client';

/**
 * 売掛金・入金の API（F8-C）。
 *
 * <p>F6 で削除された旧 `api/payments.ts` は `/accounts-receivable/*` を叩いていたが、
 * そんな Controller は存在せず一度も動いていなかった。実体は `/payments/*`。</p>
 */

export interface PaymentAllocation {
  id: number;
  shipmentId: number;
  shipmentNo: string | null;
  allocatedAmount: number;
  createdAt: string | null;
}

export interface Payment {
  id: number;
  customerId: number;
  /** 買主名（後端がマスタから引いて返す。無ければ前端の nameOf で兜底） */
  customerName: string | null;
  amount: number;
  paymentDate: string;
  paymentMethod: string;
  notes: string | null;
  operatorName: string | null;
  createdAt: string | null;
  allocatedTotal: number | null;
  unallocatedAmount: number | null;
  allocations: PaymentAllocation[];
  /** ACTIVE / VOIDED */
  status: string | null;
  voidedAt: string | null;
  voidedBy: string | null;
}

export interface RecordPaymentRequest {
  customerId: number;
  amount: number;
  paymentDate?: string;
  paymentMethod?: string;
  notes?: string;
  /** 既定(未指定/true) = 記録と同時に古い未収から FIFO で消し込む */
  autoAllocate?: boolean;
}

export interface ReceivableSummary {
  unpaidCount: number;
  unpaidAmount: number;
  partialCount: number;
  partialAmount: number;
  overdueCount: number;
  overdueAmount: number;
  dueTodayCount: number;
  dueTodayAmount: number;
  openTotal: number;
}

export interface CollectionLog {
  id: number;
  customerId: number;
  shipmentId: number | null;
  actionDate: string;
  method: string;
  content: string | null;
  response: string | null;
  nextAction: string | null;
  operatorName: string | null;
}

/**
 * 未収出荷の全量一覧の1行（GET /payments/receivable-shipments）。
 * サマリーと同一算法で後端が残額まで計算済み。
 * Jackson は non_null 設定なので null 項目は<b>欄ごと JSON から消える</b> —
 * 消費側は必ず `??` で受けること（金額3欄は後端が ZERO 兜底済み）。
 */
export interface ReceivableShipmentRow {
  shipmentId: number;
  shipmentNo: string;
  shipmentDate: string | null;
  customerId: number | null;
  customerName: string | null;
  totalInclTax: number;
  paidAmount: number;
  remaining: number;
  paymentDueDate: string | null;
  status: string;
  slipId: number | null;
  /** 派生元の伝票番号（slipId がある行のみ）。元伝票への導線用（F-15②） */
  slipNo?: number | null;
  invoiceId: number | null;
  source: string | null;
}

export const paymentApi = {
  /** 売掛金サマリー（未収/一部入金/期日超過/本日期日） */
  receivableSummary: () => client.get<ReceivableSummary>('/payments/receivable-summary'),

  /**
   * 未収出荷の<b>全量</b>一覧（買主別ワークベンチの母数）。
   * 旧 unpaidShipmentApi.search は「最近300件の出荷」窓で、古い欠款ほど先に
   * 画面から消える正確性バグ（B1）があった — こちらを使う。
   */
  receivableShipments: () => client.get<ReceivableShipmentRow[]>('/payments/receivable-shipments'),

  /** 入金履歴（取消済みも含む） */
  list: (from?: string, to?: string) =>
    client.get<Payment[]>('/payments', { params: { from, to } }),

  /**
   * 未充当入金の合計（LIMIT なしの専用集計）。一覧 GET /payments は直近 500 件で
   * 打ち切られるため、古い未充当が KPI から静かに消える — KPI はこちらを正とする
   * （2026-09-01 実測 F-15④）。
   */
  unallocatedSummary: () =>
    client.get<{ count: number; total: number }>('/payments/unallocated-summary'),

  /** 入金記録（既定で FIFO 自動消込まで） */
  record: (data: RecordPaymentRequest) => client.post<Payment>('/payments', data),

  /** 入金取消（消込をほどき、出荷と請求書を巻き戻す） */
  void: (id: number) => client.post<Payment>(`/payments/${id}/void`),

  /** 手動消込（どの出荷にいくら充てるかを明示） */
  allocate: (id: number, allocations: { shipmentId: number; amount: number }[]) =>
    client.post<Payment>(`/payments/${id}/allocate`, allocations),

  /** 記録済み入金の未充当分を FIFO で消し込む（未充当の後片付け用） */
  autoAllocate: (id: number) => client.post<Payment>(`/payments/${id}/auto-allocate`),

  /** 顧客の残高 */
  customerBalance: (customerId: number) =>
    client.get<Record<string, unknown>>(`/payments/customer/${customerId}/balance`),

  /** 期日超過の出荷（顧客指定なしなら全体） */
  overdue: (customerId: number) =>
    client.get<Record<string, unknown>[]>(`/payments/customer/${customerId}/overdue`),

  /** 督促履歴 */
  collectionLogs: (customerId: number) =>
    client.get<CollectionLog[]>(`/payments/customer/${customerId}/collection-logs`),

  /** 全顧客の最新督促記録（顧客につき1行。「要フォロー」判定用） */
  latestCollectionLogs: () => client.get<CollectionLog[]>('/payments/collection-logs/latest'),

  addCollectionLog: (data: Partial<CollectionLog>) =>
    client.post<CollectionLog>('/payments/collection-logs', data),
};
