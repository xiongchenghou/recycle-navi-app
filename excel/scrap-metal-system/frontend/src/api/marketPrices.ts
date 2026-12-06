import client from './client';
import type { MarketPrice, MetalType } from '../types';

export interface PriceAlert {
  id: number;
  metalType: string;
  oldPrice: number;
  newPrice: number;
  changeAmount: number;
  changePercent: number;
  alertDate: string;
  isRead: boolean;
  createdAt: string;
  /** 対象品目（V24 で追加。それ以前の行は欠落） */
  productName?: string | null;
  /** 出どころ＝競合店名など（V24 で追加。それ以前の行は欠落） */
  sourceName?: string | null;
}

export interface PriceAlertConfig {
  id: number;
  metalType: string;
  thresholdType: 'AMOUNT' | 'PERCENT';
  thresholdValue: number;
  isEnabled: boolean;
}

export const marketPriceApi = {
  getLatestAll: () => client.get<MarketPrice[]>('/market-prices/latest'),
  getLatest: (metalType: MetalType) =>
    client.get<MarketPrice>(`/market-prices/latest/${metalType}`),
  getHistory: (metalType: MetalType, days = 30) =>
    client.get<MarketPrice[]>(`/market-prices/history/${metalType}`, { params: { days } }),
  save: (data: Partial<MarketPrice>) =>
    client.post<MarketPrice>('/market-prices', data),
  saveBatch: (data: Partial<MarketPrice>[]) =>
    client.post<MarketPrice[]>('/market-prices/batch', data),

  // Copper scraper
  fetchCopper: () => client.post<MarketPrice>('/market-prices/fetch-copper'),

  // Alerts
  getUnreadAlerts: () => client.get<PriceAlert[]>('/market-prices/alerts/unread'),
  markAlertsRead: () => client.post('/market-prices/alerts/mark-read'),

  // Alert configs
  getAlertConfigs: () => client.get<PriceAlertConfig[]>('/market-prices/alert-configs'),
  updateAlertConfig: (metalType: string, config: Partial<PriceAlertConfig>) =>
    client.put<PriceAlertConfig>(`/market-prices/alert-configs/${metalType}`, config),
};
