import client from './client';

/**
 * 価格に敏感な客の引き留め（裁定 306〔仮番〕第①便）。後端 `RetentionController`（`/retention/*`・ADMIN/OPERATOR）の写し。
 * 金額は後端の BigDecimal（JSON では数値）。日付は `YYYY-MM-DD`、時刻は JST の `YYYY-MM-DDTHH:mm:ss`。
 * Jackson の non_null で null の項目は来ないことがあるので、null になり得る物は全部任意にしてある。
 */

/** 重点品目 1 つの今日の価格差。gap = 相手 − 当社（正なら当社が安い） */
export interface RetentionProductGap {
  productId: number;
  productName: string;
  ourPrice: number;
  competitorPrice: number;
  /** OFFICIAL（官網）／REPORTED（客の話） */
  competitorSource?: string | null;
  competitorDay?: string | null;
  gap: number;
  overThreshold: boolean;
}

export interface RetentionProductMaxGap {
  productName: string;
  maxGap: number;
}

export interface RetentionAbsentCustomer {
  customerId: number;
  name: string;
  phone?: string | null;
  watched: boolean;
  candidate: boolean;
  lastVisit: string;
  medianGapDays?: number | null;
  daysAbsent: number;
  absenceRatio?: number | null;
  visits: number;
  keyVisits: number;
  keyAmount?: number | null;
  totalAmount?: number | null;
  topProducts?: string[] | null;
  gapsSinceLast?: RetentionProductMaxGap[] | null;
  lastContactAt?: string | null;
  lastContactResult?: string | null;
}

export interface RetentionReturnedCustomer {
  customerId: number;
  name: string;
  phone?: string | null;
  watched: boolean;
  flaggedOn: string;
  returnedOn: string;
  medianGapDays?: number | null;
  totalAmount?: number | null;
  topProducts?: string[] | null;
  lastContactAt?: string | null;
  lastContactResult?: string | null;
}

export interface RetentionOverview {
  today: string;
  since: string;
  competitorCode: string;
  alertThreshold: number;
  officialFetchedToday: boolean;
  gaps?: RetentionProductGap[] | null;
  noPriceProducts?: string[] | null;
  absent?: RetentionAbsentCustomer[] | null;
  returned?: RetentionReturnedCustomer[] | null;
  candidateCount: number;
  watchedCount: number;
}

export interface RetentionCustomerStatus {
  customerId: number;
  watched: boolean;
  origin?: string | null;
  competitorLabel?: string | null;
  focusProductIds?: number[] | null;
  note?: string | null;
  markedAt?: string | null;
  markedBy?: string | null;
  gaps?: RetentionProductGap[] | null;
}

/**
 * 開単の提示 1 行（第②便・`GET /retention/customers/{id}/order-hint`）。札の無い客は watched=false だけ。
 * gaps は今日の官網価がまだ無ければ前の官網価で比べた差（competitorDay が today より前）。
 */
export interface RetentionOrderHint {
  customerId: number;
  watched: boolean;
  today: string;
  competitorCode: string;
  officialFetchedToday?: boolean;
  focusProductIds?: number[] | null;
  /** 直近 90 日に売った重点品目の品名（額の大きい順） */
  soldProducts?: string[] | null;
  gaps?: RetentionProductGap[] | null;
}

export type ReviewDecision = 'YES' | 'NO' | 'LATER';

export interface RetentionReview {
  id: number;
  customerId: number;
  decision: ReviewDecision;
  snoozeUntil?: string | null;
  decidedBy?: string | null;
  decidedAt?: string | null;
}

export interface RetentionCustomerQuote {
  id: number;
  competitorCode: string;
  productId: number;
  productName?: string | null;
  pricePerKg: number;
  quotedOn: string;
  ourPrice?: number | null;
  gap?: number | null;
  recordedBy?: string | null;
  recordedAt?: string | null;
  note?: string | null;
}

export type ContactChannel = 'PHONE' | 'LINE' | 'SMS' | 'IN_PERSON' | 'OTHER';
export type ContactResult = 'REACHED' | 'NO_ANSWER' | 'WILL_COME' | 'DECLINED' | 'OTHER';

export interface RetentionContact {
  id: number;
  customerId: number;
  contactedAt: string;
  channel: ContactChannel | string;
  result: ContactResult | string;
  note?: string | null;
  recordedBy?: string | null;
  recordedAt?: string | null;
}

export interface RetentionMonthStats {
  month: string;
  watchedNow: number;
  entered: number;
  returned: number;
  pending: number;
  enteredWatched: number;
  returnedWatched: number;
  pendingWatched: number;
  contacts: number;
  contactedCustomers: number;
}

export interface WatchRequest {
  competitorLabel?: string | null;
  focusProductIds?: number[] | null;
  note?: string | null;
}

export interface QuoteRequest {
  competitorCode?: string | null;
  productId: number;
  pricePerKg: number;
  quotedOn?: string | null;
  customerId?: number | null;
  note?: string | null;
}

export interface ContactRequest {
  channel: ContactChannel;
  result: ContactResult;
  contactedAt?: string | null;
  note?: string | null;
}

export const retentionApi = {
  overview: () => client.get<RetentionOverview>('/retention/overview'),
  customer: (customerId: number) => client.get<RetentionCustomerStatus>(`/retention/customers/${customerId}`),
  orderHint: (customerId: number, signal?: AbortSignal) =>
    client.get<RetentionOrderHint>(`/retention/customers/${customerId}/order-hint`, { signal }),
  mark: (customerId: number, body: WatchRequest) =>
    client.put(`/retention/customers/${customerId}/watch`, body),
  unmark: (customerId: number) => client.delete(`/retention/customers/${customerId}/watch`),
  review: (customerId: number, decision: ReviewDecision) =>
    client.post<RetentionReview>(`/retention/customers/${customerId}/review`, { decision }),
  undoReview: (customerId: number, reviewId: number) =>
    client.post(`/retention/customers/${customerId}/review/${reviewId}/undo`),
  quotesOf: (customerId: number) => client.get<RetentionCustomerQuote[]>(`/retention/customers/${customerId}/quotes`),
  addQuote: (body: QuoteRequest) => client.post('/retention/quotes', body),
  voidQuote: (id: number) => client.post(`/retention/quotes/${id}/void`),
  contactsOf: (customerId: number) => client.get<RetentionContact[]>(`/retention/customers/${customerId}/contacts`),
  addContact: (customerId: number, body: ContactRequest) =>
    client.post<RetentionContact>(`/retention/customers/${customerId}/contacts`, body),
  stats: (month?: string) => client.get<RetentionMonthStats>('/retention/stats', { params: month ? { month } : undefined }),
};
