import client from './client';

export interface CompetitorPriceDTO {
  id: number;
  competitorCode: string;
  competitorName: string;
  productName: string;
  mappedProductName: string | null;
  price: number;
  previousPrice: number | null;
  priceChange: number | null;
  priceDate: string;
  ourPrice: number | null;
  priceDiff: number | null;
  /**
   * 対応する自社品目の ID。名前からの引き当て（記号の全角半角を吸収）は後端に一本だけ置き、
   * 前端はこの ID をそのまま更新先に使う。対応が無い行では null。
   */
  ourProductId: number | null;

  /** 取得元の所在都道府県。画面のバッジに出す */
  prefecture: string | null;

  /** INCLUSIVE / EXCLUSIVE。画面のバッジに出す */
  taxBasis: string | null;

  /** EXACT / LOWER_BOUND / RANGE */
  priceForm: string | null;

  /** 相手が自称する更新日（ISO 日付文字列）。こちらの取得日 priceDate とは別物、混同しない */
  sourceUpdatedAt: string | null;

  /** 税込へ換算後の価格。画面の比較はこれだけを見る */
  normalizedPrice: number | null;

  /** 6 つのゲートを全部通ったか */
  comparable: boolean;

  /**
   * 通らなかったゲート（REGION / MAPPING / FRESHNESS / PRICE_FORM / TAX_BASIS / UNIT）。
   * 画面の C 区で「なぜ比較できないか」を行ごとに書くために要る。
   */
  failedGates: string[];
}

export const competitorPriceApi = {
  getLatestAll: () =>
    client.get<CompetitorPriceDTO[]>('/competitor-prices/latest'),

  getLatestByCompetitor: (code: string) =>
    client.get<CompetitorPriceDTO[]>(`/competitor-prices/latest/${code}`),

  fetchAll: () =>
    client.post<Record<string, CompetitorPriceDTO[]>>('/competitor-prices/fetch'),

  fetchShinei: () =>
    client.post<CompetitorPriceDTO[]>('/competitor-prices/fetch/shinei'),

  fetchOhata: () =>
    client.post<CompetitorPriceDTO[]>('/competitor-prices/fetch/ohata'),

  fetchSunbeam: () =>
    client.post<CompetitorPriceDTO[]>('/competitor-prices/fetch/sunbeam'),
};

/** 競合先の「比較する／しない」（大王 2026-12-03）。オフ＝取得しない・画面と日報に出さない */
export interface CompetitorSetting {
  code: string;
  name: string;
  enabled: boolean;
  sortOrder: number;
  updatedAt: string | null;
  updatedBy: string | null;
}

export const competitorSettingApi = {
  list: () => client.get<CompetitorSetting[]>('/competitor-settings'),
  /** ADMIN だけ（後端で 403） */
  setEnabled: (code: string, enabled: boolean) =>
    client.put<CompetitorSetting>(`/competitor-settings/${code}`, { enabled }),
};
