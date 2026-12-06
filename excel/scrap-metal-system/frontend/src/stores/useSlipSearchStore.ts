import { create } from 'zustand';
import { parseHistoryQuery, rangeForPeriod, type HistoryPeriod } from '../utils/historySearchQuery';
import { emptyHistoryConditions, type HistoryConditionState } from '../utils/historySearchBar';

export type TimeRange = HistoryPeriod;

interface SlipSearchState {
  searchQuery: string;
  customerName: string;
  plateNo: string;
  operatorName: string;
  status: string;
  slipType: string;
  /** 支払方法フィルタ（CASH/MONTHLY/TRANSFER、'' = 全部） */
  paymentMethod: string;
  slipNoFrom: number | null;
  slipNoTo: number | null;
  /** 検索ボックスから読み取った電話（数字だけ 10〜11 桁）。無ければ空 */
  phone: string;
  /** 検索ボックスから読み取った金額（¥12,000 等）。下限＝上限 */
  amountMin: number | null;
  amountMax: number | null;
  /** 検索ボックスから読み取った Excel の仮番（完全一致）。無ければ空 */
  provisionalNo: string;
  /** 本人確認の態で絞る（統計条の「本人確認なし」・＋条件） */
  idEvidence: string[];
  /** 「金額に数える伝票」だけ（統計条の数字と同じ口径） */
  counted: boolean;
  /** ＋条件の品目 */
  itemName: string;
  /** ＋条件の金額の幅。箱の金額とは別に持つ */
  filterAmountMin: number | null;
  filterAmountMax: number | null;
  /** テストの伝票も出す（既定は除く） */
  includeTest: boolean;
  timeRange: TimeRange;
  dateFrom: string;
  dateTo: string;
  page: number;
  size: number;
  /**
   * 並び替え。**サーバへ渡す**（ページングがサーバ側なので、並び替えもサーバ側でないと
   * 「切片の並び替え」になり、全期間の最大額が出ない）。
   * 受け付ける値は後端 `SlipService.applySlipSortOrder` のホワイトリストのみ。
   */
  sortKey: string;
  sortDir: 'asc' | 'desc';

  setSearchQuery: (v: string) => void;
  setCustomerName: (v: string) => void;
  setPlateNo: (v: string) => void;
  setOperatorName: (v: string) => void;
  setStatus: (v: string) => void;
  setSlipType: (v: string) => void;
  setPaymentMethod: (v: string) => void;
  setTimeRange: (v: TimeRange) => void;
  setDateFrom: (v: string) => void;
  setDateTo: (v: string) => void;
  /** 「指定」の 2 日付を一度に決める */
  setCustomRange: (from: string, to: string) => void;
  /** 統計条・＋条件・札の × から条件を重ねる */
  setConditions: (patch: Partial<HistoryConditionState>) => void;
  /** URL から来た条件で丸ごと置き換える（書いていない条件は残さない） */
  replaceConditions: (patch: Partial<HistoryConditionState>) => void;
  /** 開いたまま日をまたいでも「今日」「今週」が昨日のままにならないよう引き直す */
  refreshPeriod: () => void;
  setPage: (v: number) => void;
  setSize: (v: number) => void;
  setSort: (key: string, dir: 'asc' | 'desc') => void;
  resetAll: () => void;
  showTodayCompleted: () => void;
  hasActiveFilters: () => boolean;
}

export function localDateStr(d: Date = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const initialState = () => ({
  ...emptyHistoryConditions(),
  dateFrom: localDateStr(),
  dateTo: localDateStr(),
  page: 1,
  size: 20,
  // 従来の既定と同じ（後端のフォールバックとも一致）
  sortKey: 'transactionDate',
  sortDir: 'desc' as 'asc' | 'desc',
});

export const useSlipSearchStore = create<SlipSearchState>((set, get) => ({
  ...initialState(),

  setSearchQuery: (v) => {
    const parsed = parseHistoryQuery(v);
    // 箱に金額を打ったら＋条件の幅は退く（金額の条件は 1 つ）
    const boxAmount = parsed.amountMin !== null ? { filterAmountMin: null, filterAmountMax: null } : {};
    set({ searchQuery: v, ...parsed, ...boxAmount, page: 1 });
  },
  setCustomerName: (v) => set({ customerName: v, page: 1 }),
  setPlateNo: (v) => set({ plateNo: v, page: 1 }),
  setOperatorName: (v) => set({ operatorName: v, page: 1 }),
  setStatus: (v) => set({ status: v, page: 1 }),
  setSlipType: (v) => set({ slipType: v, page: 1 }),
  setPaymentMethod: (v) => set({ paymentMethod: v, page: 1 }),
  setTimeRange: (v) => {
    // 「指定」は今の日付のまま（消すと日付なしで後端へ行き 400 になり、「該当なし」に見えていた）
    if (v === 'custom') {
      set({ timeRange: v, page: 1 });
      return;
    }
    set({ timeRange: v, ...rangeForPeriod(v, new Date()), page: 1 });
  },
  setDateFrom: (v) => set({ dateFrom: v, timeRange: 'custom', page: 1 }),
  setDateTo: (v) => set({ dateTo: v, timeRange: 'custom', page: 1 }),
  setCustomRange: (from, to) => set({ timeRange: 'custom', dateFrom: from, dateTo: to, page: 1 }),
  setConditions: (patch) => set({ ...patch, page: 1 }),
  replaceConditions: (patch) => {
    const { size, sortKey, sortDir, timeRange } = get();
    const period = patch.timeRange ?? timeRange;
    const q = patch.searchQuery ?? '';
    set({
      ...emptyHistoryConditions(),
      ...(period === 'custom' ? {} : rangeForPeriod(period, new Date())),
      ...patch,
      timeRange: period,
      searchQuery: q,
      ...parseHistoryQuery(q),
      size, sortKey, sortDir, page: 1,
    });
  },
  refreshPeriod: () => {
    const { timeRange, dateFrom, dateTo } = get();
    if (timeRange === 'custom') return;
    const next = rangeForPeriod(timeRange, new Date());
    if (next.dateFrom !== dateFrom || next.dateTo !== dateTo) set({ ...next, page: 1 });
  },
  setPage: (v) => set({ page: v }),
  setSize: (v) => set({ size: v, page: 1 }),
  // 並び順を変えたら 1 ページ目へ。900 ページ目のまま並びだけ変えると
  // 「別の並びの 900 ページ目」に飛ぶ（絞り込み系の setter と同じ扱い）
  setSort: (key, dir) => set({ sortKey: key, sortDir: dir, page: 1 }),
  resetAll: () => set(initialState()),
  // 今日の印刷済伝票へ一押しで。探している語は残し、ほかの絞りと頁は持ち越さない（大王 2026-11-04 草稿）
  showTodayCompleted: () => {
    const { size, sortKey, sortDir, searchQuery } = get();
    set({
      ...initialState(), size, sortKey, sortDir, status: 'COMPLETED',
      searchQuery, ...parseHistoryQuery(searchQuery),
    });
  },
  hasActiveFilters: () => {
    const s = get();
    return !!(s.searchQuery || s.operatorName || s.status || s.slipType || s.paymentMethod || s.idEvidence.length
      || s.counted || s.itemName.trim() || s.filterAmountMin !== null || s.filterAmountMax !== null || s.includeTest
      || s.timeRange !== 'today');
  },
}));
