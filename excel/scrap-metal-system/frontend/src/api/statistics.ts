import client from './client';
import type { Dashboard, DashboardV2, QuantityBreakdown, UnitAverage, ExcludedAmounts } from '../types';
import type { Operator } from '../types';

export type { UnitAverage, ExcludedAmounts } from '../types';

/** GET /stats/home（後端 HomeSummaryService.Summary）。欄が取れなければその欄だけ null —— 0 と偽らない */
export interface HomeSummary {
  asOf: string;
  day: {
    date: string;
    /** 8 時前は昨日の終日 */
    yesterday: boolean;
    fullDay: boolean;
    purchaseCount: number;
    purchaseAmount: number;
    /** 単位が kg の明細だけ（タイヤの本は除く）。取れなければ null */
    purchaseWeight: number | null;
    saleCount: number;
    saleAmount: number;
    /** 先週同曜（同じ時刻まで／終日）の買取金額。取れなければ null */
    comparePurchaseAmount: number | null;
    compareDate: string;
  } | null;
  month: {
    monthStart: string;
    dayOfMonth: number;
    daysInMonth: number;
    purchaseAmount: number;
    lastMonthPurchaseAmount: number | null;
    /** 月の仕入目標（未設定なら null・裁定 118） */
    target: number | null;
  } | null;
  staleSaved: { purchase: number; sale: number; before: string } | null;
  /** today=false は昨日の日結。closed=false なら difference は null。activity＝その日に伝票があった */
  cashClose: { date: string; today: boolean; closed: boolean; difference: number | null; activity: boolean } | null;
}

export interface UnitMargin {
  unit: string;
  purchaseQuantity?: number | null;
  purchaseAmountWithQuantity?: number | null;
  purchaseAvgPrice?: number | null;
  saleQuantity?: number | null;
  saleAmountWithQuantity?: number | null;
  saleAvgPrice?: number | null;
  margin?: number | null;
}

/** 顧客貢献度ランキング1行（PURCHASE のみ・VOID除外） */
export interface CustomerContribution {
  customerId?: number | null;
  quantityBreakdown?: QuantityBreakdown;
  unitAverages?: UnitAverage[];
  excludedAmounts?: ExcludedAmounts;
  customerName: string;
  plateNo: string;
  slipCount: number;
  totalAmount: number;
  totalWeight: number;
  /** 重量0の場合 null */
  avgUnitPrice: number | null;
  sharePercent: number;
}

/** 品目マージン分析1行（仕入=PURCHASE / 販売=SALE、product_name 結合） */
export interface ProductMargin {
  purchaseQuantityBreakdown?: QuantityBreakdown;
  saleQuantityBreakdown?: QuantityBreakdown;
  unitMargins?: UnitMargin[];
  purchaseExcludedAmounts?: ExcludedAmounts;
  saleExcludedAmounts?: ExcludedAmounts;
  productName: string;
  purchaseWeight: number | null;
  purchaseAmount: number | null;
  purchaseAvgPrice: number | null;
  saleWeight: number | null;
  saleAmount: number | null;
  saleAvgPrice: number | null;
  /** 片側欠損時 null */
  margin: number | null;
}

/** 銅価×銅類仕入の日次連動ポイント */
export interface CopperCorrelationPoint {
  quantityBreakdown?: QuantityBreakdown;
  excludedAmounts?: ExcludedAmounts;
  date: string;
  copperPrice: number | null;
  purchaseWeight: number;
  purchaseAmount: number;
}

export type PurchasePeriodUnit = 'MONTH' | 'QUARTER' | 'YEAR';

/** 現金日結の「月／四半期／年」まとめ（GET /stats/purchase-period・仕入だけ・ADMIN）。金額は伝票の税込合計 */
export interface PurchasePeriodSummary {
  unit: PurchasePeriodUnit;
  from: string;
  /** 集計の最終日（今日を含む期間なら今日） */
  to: string;
  periodEnd: string;
  totalAmount: number;
  slipCount: number;
  avgAmountPerSlip: number;
  kgWeight: number;
  /** 現金 → 月結 → 振込 → 後払い（必ず 4 つ）→ その他。足すと totalAmount */
  payments: { method: string; slipCount: number; amount: number }[];
  customerCount: number;
  newCustomerCount: number;
  existingCustomerCount: number;
  comparison: { from: string; to: string; totalAmount: number; slipCount: number; avgAmountPerSlip: number };
  buckets: { start: string; slipCount: number; amount: number; cashAmount: number; future: boolean }[];
  topProducts: PurchasePeriodProduct[];
  otherProducts?: PurchasePeriodProduct | null;
  productCount: number;
  productsTotal: number;
  topCustomers: { customerId?: number | null; name?: string | null; slipCount: number; amount: number; newCustomer: boolean }[];
  /** 合計に入らない未印刷の仕入伝票（今日の分は外す）。古いサーバーは返さないので任意 */
  unprintedSlipCount?: number;
  unprintedAmount?: number;
  /** 古い順・最大 200 枚（枚数と金額は全部） */
  unprintedSlips?: PurchasePeriodUnprintedSlip[];
}

export interface PurchasePeriodUnprintedSlip {
  id: number;
  slipNo?: number | null;
  date?: string | null;
  amount: number;
  plateNo?: string | null;
  paymentMethod?: string | null;
}

export interface PurchasePeriodProduct {
  name?: string | null;
  amount: number;
  kgWeight: number;
  otherQuantity?: number;
  otherUnit?: string | null;
  /** その他の行だけ: 含まれる品目の数 */
  count?: number | null;
}

export const statsApi = {
  getPurchasePeriod: (unit: PurchasePeriodUnit, anchor?: string) =>
    client.get<PurchasePeriodSummary>('/stats/purchase-period', { params: { unit, ...(anchor ? { anchor } : {}) } }),
  getDashboard: () => client.get<Dashboard>('/stats/dashboard'),
  /** ホーム上段（今日・今月・保存のまま・日結）。期間に依らない（首页改版 D 草稿 DWEqpf2Bcgwf6Q75UatJiv） */
  getHome: () => client.get<HomeSummary>('/stats/home'),
  getDashboardV2: (from?: string, to?: string) =>
    client.get<DashboardV2>('/stats/dashboard-v2', {
      params: { ...(from ? { from } : {}), ...(to ? { to } : {}) },
    }),
  getDailyStats: (date: string) => client.get('/stats/daily', { params: { date } }),
  getMonthlyStats: (year: number, month: number) =>
    client.get('/stats/monthly', { params: { year, month } }),
  getCustomerContribution: (dateFrom: string, dateTo: string, limit = 20) =>
    client.get<CustomerContribution[]>('/stats/customer-contribution', {
      params: { dateFrom, dateTo, limit },
    }),
  getProductMargin: (dateFrom: string, dateTo: string) =>
    client.get<ProductMargin[]>('/stats/product-margin', { params: { dateFrom, dateTo } }),
  getCopperCorrelation: (dateFrom: string, dateTo: string) =>
    client.get<CopperCorrelationPoint[]>('/stats/copper-correlation', {
      params: { dateFrom, dateTo },
    }),
};

export const operatorApi = {
  getAll: () => client.get<Operator[]>('/operators'),
};
