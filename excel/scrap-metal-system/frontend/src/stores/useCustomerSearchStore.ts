import { create } from 'zustand';
import { hasDataStatusFilter, type DataStatusFilter } from '../utils/customerDataStatus';

export type TimeRange = 'all' | 'today' | 'week' | 'month' | 'custom';

/** 取引区分ビュー（F8-B2）: '' = すべて / 'PURCHASE' = 仕入先 / 'SALE' = 売り先 */
export type PartnerView = '' | 'PURCHASE' | 'SALE';

interface CustomerSearchState {
  plateNo: string;
  customerName: string;
  region: string;
  plateClass: string;
  plateKana: string;
  timeRange: TimeRange;
  dateFrom: string;
  dateTo: string;
  page: number;
  size: number;
  partnerView: PartnerView;
  /**
   * 「見分けがつかない客」だけを出す。同じ車号に他の人が居て、かつ手がかり
   * （地名・分類番号・特徴メモ）が 1 つも無い客。空いた時間にまとめて埋めるための母集団。
   */
  hardToTell: boolean;
  /** 全期間の住所未入力。直近365日のダッシュボード件数とは範囲を分ける。 */
  addressMissing: boolean;
  addressMissingRecent: boolean;
  /** 月結の支払条件が明示保存された顧客だけを表示する。 */
  monthlyPaymentOnly: boolean;
  /** 資料の状態 4 項（証件画像・氏名・住所・電話）の有／欠。叠加（大王 2026-10-22） */
  dataStatus: DataStatusFilter;

  setDataStatus: (v: DataStatusFilter) => void;
  setPlateNo: (v: string) => void;
  setPartnerView: (v: PartnerView) => void;
  setHardToTell: (v: boolean) => void;
  setAddressMissing: (v: boolean) => void;
  setAddressMissingRecent: (v: boolean) => void;
  setMonthlyPaymentOnly: (v: boolean) => void;
  openAddressMissing: (recent?: boolean) => void;
  setCustomerName: (v: string) => void;
  setRegion: (v: string) => void;
  setPlateClass: (v: string) => void;
  setPlateKana: (v: string) => void;
  setTimeRange: (v: TimeRange) => void;
  setDateFrom: (v: string) => void;
  setDateTo: (v: string) => void;
  setPage: (v: number) => void;
  setSize: (v: number) => void;
  resetAll: () => void;
  hasActiveFilters: () => boolean;
}

const initialState = {
  plateNo: '',
  customerName: '',
  region: '',
  plateClass: '',
  plateKana: '',
  timeRange: 'all' as TimeRange,
  dateFrom: '',
  dateTo: '',
  page: 1,
  size: 20,
  partnerView: '' as PartnerView,
  hardToTell: false,
  addressMissing: false,
  addressMissingRecent: false,
  monthlyPaymentOnly: false,
  dataStatus: {} as DataStatusFilter,
};

export const useCustomerSearchStore = create<CustomerSearchState>((set, get) => ({
  ...initialState,

  setDataStatus: (v) => set({ dataStatus: v, page: 1 }),
  setPlateNo: (v) => set({ plateNo: v, page: 1 }),
  setPartnerView: (v) => set({ partnerView: v, page: 1 }),
  setHardToTell: (v) => set({ hardToTell: v, page: 1 }),
  setAddressMissing: (v) => set({ addressMissing: v, addressMissingRecent: false, page: 1 }),
  setAddressMissingRecent: (v) => set({ addressMissing: true, addressMissingRecent: v, page: 1 }),
  setMonthlyPaymentOnly: (v) => set({ monthlyPaymentOnly: v, page: 1 }),
  openAddressMissing: (recent = false) => set({ ...initialState, addressMissing: true, addressMissingRecent: recent }),
  setCustomerName: (v) => set({ customerName: v, page: 1 }),
  setRegion: (v) => set({ region: v, page: 1 }),
  setPlateClass: (v) => set({ plateClass: v, page: 1 }),
  setPlateKana: (v) => set({ plateKana: v, page: 1 }),
  setTimeRange: (v) => {
    const now = new Date();
    let dateFrom = '';
    let dateTo = '';

    if (v === 'today') {
      dateFrom = toLocalStart(now);
      dateTo = toLocalEnd(now);
    } else if (v === 'week') {
      const weekStart = new Date(now);
      weekStart.setDate(now.getDate() - now.getDay());
      dateFrom = toLocalStart(weekStart);
      dateTo = toLocalEnd(now);
    } else if (v === 'month') {
      const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
      dateFrom = toLocalStart(monthStart);
      dateTo = toLocalEnd(now);
    }

    set({ timeRange: v, dateFrom, dateTo, page: 1 });
  },
  setDateFrom: (v) => set({ dateFrom: v, timeRange: 'custom', page: 1 }),
  setDateTo: (v) => set({ dateTo: v, timeRange: 'custom', page: 1 }),
  setPage: (v) => set({ page: v }),
  setSize: (v) => set({ size: v, page: 1 }),
  resetAll: () => set(initialState),
  hasActiveFilters: () => {
    const s = get();
    return !!(s.plateNo || s.customerName || s.region || s.plateClass || s.plateKana
      || s.timeRange !== 'all' || s.partnerView || s.hardToTell
      || s.addressMissing || s.monthlyPaymentOnly || hasDataStatusFilter(s.dataStatus));
  },
}));

function localDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function toLocalStart(d: Date): string {
  return `${localDateStr(d)}T00:00:00`;
}

function toLocalEnd(d: Date): string {
  return `${localDateStr(d)}T23:59:59`;
}
