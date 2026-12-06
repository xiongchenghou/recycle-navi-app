import client from './client';

/**
 * 顧客詳細の「価格のお知らせ（SMS）」（裁定 306〔仮番〕第③便）。店員ができるのは止める・次回 iPad でもう一度聞く・その取り消しだけ
 * （店員が代わりに ON にする口は後端に無い）。null の項目は応答から消える（Jackson non_null）ので全部 `?`。
 */
export interface PriceNotifyEvent {
  kind: 'ON' | 'OFF' | 'REASK' | 'REASK_CANCEL' | string;
  source: 'IPAD' | 'PC' | string;
  actor?: string;
  reason?: string;
  phoneMasked?: string;
  createdAt?: string;
}

export interface PriceNotifyConsent {
  customerId: number;
  status?: 'NONE' | 'ON' | 'OFF' | 'REASK' | string;
  phoneMasked?: string;
  textVersion?: string;
  consentedAt?: string;
  stoppedAt?: string;
  stoppedSource?: 'IPAD' | 'PC' | string;
  stoppedBy?: string;
  stopReason?: string;
  reaskBy?: string;
  reaskAt?: string;
  lastAskedAt?: string;
  events?: PriceNotifyEvent[];
}

const base = (customerId: number) => `/customers/${customerId}/price-notify`;

export const priceNotifyApi = {
  get: (customerId: number) => client.get<PriceNotifyConsent>(base(customerId)).then(r => r.data),
  stop: (customerId: number, reason: string | null) =>
    client.post<PriceNotifyConsent>(`${base(customerId)}/stop`, { reason }).then(r => r.data),
  reask: (customerId: number) => client.post<PriceNotifyConsent>(`${base(customerId)}/reask`).then(r => r.data),
  cancelReask: (customerId: number) => client.post<PriceNotifyConsent>(`${base(customerId)}/reask-cancel`).then(r => r.data),
};
