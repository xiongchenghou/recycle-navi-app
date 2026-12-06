import { slipApi } from '../api/slips';
import { useSlipSearchStore } from '../stores/useSlipSearchStore';
import { buildHistoryConditions, NARROWING_CLEARED, type HistoryConditions, type HistoryConditionState } from './historySearchBar';
import { ALL_PERIOD_FROM, amountSearchQuery, parseHistoryQuery, removeQueryKind } from './historySearchQuery';

/**
 * 今の条件。一覧・集計・0 件の確認が同じ物を使う 1 か所。
 * 打った直後の debounce から呼ばれるので、描画時の値ではなく store の今の値を読む。
 */
export function currentSearchTerms(): HistoryConditions {
  return buildHistoryConditions(useSlipSearchStore.getState());
}

export type ZeroResultHint =
  | { state: 'idle' }
  | { state: 'checking' }
  /** 確認そのものに失敗した（何も言わない。出口が出ないだけで検索は止めない） */
  | { state: 'unavailable' }
  | {
    state: 'ready';
    /** 全期間なら N 件 */
    allPeriod: number | null;
    /** 絞り込み（＋条件・統計条で足した物）を外すと N 件 */
    withoutFilters: number | null;
    /** テストの伝票も出すと N 件 */
    withTest: number | null;
    /** 名前ではなく品目として探すと N 件 */
    asItem: { term: string; count: number } | null;
    /** 伝票番号ではなく金額として探すと N 件 */
    asAmount: { value: number; count: number } | null;
    /** その名前のお客様は登録されている */
    customerKnown: boolean;
  };

/** 箱の語を置き換えた後の状態（押したときに store が取る形と同じ） */
function withQuery(state: HistoryConditionState, query: string): HistoryConditionState {
  return { ...state, searchQuery: query, ...parseHistoryQuery(query) };
}

/**
 * 0 件のときの出口を調べる。選んだ期間も条件もここでは変えない（押すまで広げない・大王 2026-11-04）。
 * ボタンの数字は押した先の一覧の件数と同じ条件で数える（押した後の状態から条件を作る）。
 */
export async function loadZeroResultHint(
  state: HistoryConditionState,
  range: { dateFrom: string; dateTo: string },
  isAllPeriod: boolean,
  today: string,
): Promise<ZeroResultHint> {
  const count = async (c: HistoryConditions, dates = range) => {
    const res = await slipApi.searchPaged({ ...c, ...dates, page: 1, size: 1 });
    return res.data.total;
  };
  const positive = (n: number) => (n > 0 ? n : null);
  try {
    const conditions = buildHistoryConditions(state);
    const withoutNarrowing = buildHistoryConditions({ ...state, ...NARROWING_CLEARED });
    const hasFilter = JSON.stringify(withoutNarrowing) !== JSON.stringify(conditions);
    const { customerName } = conditions;
    const slipNo = conditions.slipNoFrom;
    const [allPeriod, withoutFilters, withTest, item, amount] = await Promise.all([
      isAllPeriod ? null : count(conditions, { dateFrom: ALL_PERIOD_FROM, dateTo: today }),
      hasFilter ? count(withoutNarrowing) : null,
      conditions.excludeTest ? count(buildHistoryConditions({ ...state, includeTest: true })) : null,
      customerName && !conditions.itemName
        ? count(buildHistoryConditions({ ...withQuery(state, removeQueryKind(state.searchQuery, 'name')), itemName: customerName }))
        : null,
      slipNo !== undefined
        ? count(buildHistoryConditions(withQuery(state, amountSearchQuery(state.searchQuery, slipNo))))
        : null,
    ]);
    const nothing = !allPeriod;
    const customerKnown = nothing && !!customerName && (await slipApi.customerKnown(customerName)).data.known;
    return {
      state: 'ready',
      allPeriod: positive(allPeriod ?? 0),
      withoutFilters: positive(withoutFilters ?? 0),
      withTest: positive(withTest ?? 0),
      asItem: customerName && item ? { term: customerName, count: item } : null,
      asAmount: slipNo !== undefined && amount ? { value: slipNo, count: amount } : null,
      customerKnown,
    };
  } catch {
    return { state: 'unavailable' };
  }
}
