import { describe, expect, it } from 'vitest';
import {
  buildHistoryConditions,
  buildStatItems,
  decodeHistoryUrl,
  emptyHistoryConditions,
  encodeHistoryUrl,
  highlightRanges,
  historyConditionChips,
  moreConditionCount,
  type HistoryConditionState,
  type SlipSearchSummary,
} from './historySearchBar';
import { parseHistoryQuery } from './historySearchQuery';

const state = (patch: Partial<HistoryConditionState> = {}): HistoryConditionState => ({
  ...emptyHistoryConditions(),
  timeRange: 'today',
  dateFrom: '2026-11-04',
  dateTo: '2026-11-04',
  ...patch,
});

/** 検索ボックスの語を読んだ状態 */
const typed = (q: string, patch: Partial<HistoryConditionState> = {}) =>
  state({ searchQuery: q, ...parseHistoryQuery(q), ...patch });

const summary = (patch: Partial<SlipSearchSummary> = {}): SlipSearchSummary => ({
  total: 30, voidCount: 2, testCount: 0,
  purchase: { count: 20, amount: 500000, savedCount: 3, savedAmount: 9000, netKg: 100, netHon: 0 },
  sale: { count: 5, amount: 80000, unconfirmedCount: 1, netKg: 10, netHon: 0 },
  status: { SAVED: 3, PRINTED: 15, LEDGER_CONFIRMED: 10, VOID: 2 },
  payment: { CASH: { count: 18, amount: 400000 }, MONTHLY: { count: 7, amount: 180000 }, TRANSFER: { count: 0, amount: 0 }, PAY_LATER: { count: 0, amount: 0 } },
  idEvidence: { THIS_SLIP: 8, REUSED: 4, ON_FILE: 2, NONE: 6, CORP_QUICK: 0, EXCEL: 0, UNKNOWN: 0 },
  noReception: 0, copperUnpresented: 0, firstVisitCount: 0, missingDetailSlips: 0, otherUnitRows: 0,
  operators: [{ name: '受付 花子', count: 20 }, { name: '受付 次郎', count: 10 }],
  candidatesTruncated: false,
  ...patch,
});

describe('buildHistoryConditions — 一覧・集計・0 件の確認で同じ条件を使う 1 か所', () => {
  it('何も無ければテストの伝票を除くとだけ言う（集計の既定と一覧を揃える）', () => {
    expect(buildHistoryConditions(state())).toEqual({ excludeTest: true });
  });

  it('箱から読んだ語をそのまま渡す', () => {
    expect(buildHistoryConditions(typed('山田 太郎 8570'))).toEqual({
      customerName: '山田 太郎', plateNo: '8570', excludeTest: true,
    });
  });

  it('伝票番号を名指ししたらテストの伝票でも見つける', () => {
    expect(buildHistoryConditions(typed('100925'))).toEqual({ slipNoFrom: 100925, slipNoTo: 100925 });
  });

  it('Excel の仮番を名指ししたらその伝票を探す（テストの伝票でも見つける）', () => {
    expect(buildHistoryConditions(typed('仮-k7q2m9-001'))).toEqual({ provisionalNo: '仮-K7Q2M9-001' });
  });

  it('仮番の札が出て、× で仮番だけ外せる', () => {
    const chips = historyConditionChips(typed('仮-K7Q2M9-001 田中'), (k) => k);
    const pv = chips.find((c) => c.key === 'provisional');
    expect(pv).toMatchObject({ label: 'history.bar.chip.provisional', value: '仮-K7Q2M9-001',
      clear: { kind: 'query', queryKind: 'provisional' } });
  });

  it('「テストも出す」なら除かない', () => {
    expect(buildHistoryConditions(state({ includeTest: true }))).toEqual({});
  });

  it('入力者は完全一致で送る（押した数字と一覧の件数を揃える）', () => {
    expect(buildHistoryConditions(state({ operatorName: '受付 花子' }))).toEqual({ operator: '受付 花子', excludeTest: true });
  });

  it('＋条件の金額の幅と品目を送る', () => {
    expect(buildHistoryConditions(state({ filterAmountMin: 1000, filterAmountMax: 5000, itemName: '鉄くず' }))).toEqual({
      amountMin: 1000, amountMax: 5000, itemName: '鉄くず', excludeTest: true,
    });
  });

  it('箱の金額があれば幅より箱を使う', () => {
    expect(buildHistoryConditions(typed('¥12,000', { filterAmountMin: 1, filterAmountMax: 2 }))).toMatchObject({
      amountMin: 12000, amountMax: 12000,
    });
  });

  it('本人確認は複数でも 1 つの文字列で送る（Spring がコンマで分ける）', () => {
    expect(buildHistoryConditions(state({ idEvidence: ['THIS_SLIP', 'REUSED'] }))).toMatchObject({ idEvidence: 'THIS_SLIP,REUSED' });
  });

  it('区分・状態・支払・合計に入る分を送る', () => {
    expect(buildHistoryConditions(state({ slipType: 'PURCHASE', status: 'PRINTED', paymentMethod: 'CASH', counted: true }))).toEqual({
      slipType: 'PURCHASE', status: 'PRINTED', paymentMethod: 'CASH', counted: true, excludeTest: true,
    });
  });
});

describe('historyConditionChips — いま効いている条件を全部 1 行に見せる', () => {
  const t = (key: string) => key;
  const keys = (s: HistoryConditionState) => historyConditionChips(s, t).map(c => c.key);

  it('何も無ければ札は 0 枚（例文を出す）', () => {
    expect(keys(state())).toEqual([]);
  });

  it('箱の語は読み取った種類で札になる', () => {
    expect(keys(typed('山田 8570 100925 09012345678 ¥12,000'))).toEqual(['name', 'plate', 'slip', 'phone', 'amount']);
  });

  it('金額の札は読み取った額を出す', () => {
    const chip = historyConditionChips(typed('12,000円'), t)[0];
    expect(chip.value).toBe('¥12,000');
    expect(chip.clear).toEqual({ kind: 'query', queryKind: 'amount' });
  });

  it('名前の札は語をまとめて 1 枚（× で全部外す）', () => {
    const chip = historyConditionChips(typed('山田 太郎'), t);
    expect(chip).toHaveLength(1);
    expect(chip[0].value).toBe('山田 太郎');
  });

  it('期間の札は「指定」のときだけ（他は分段ボタンが語る）', () => {
    expect(keys(state({ timeRange: 'week' }))).toEqual([]);
    const c = historyConditionChips(state({ timeRange: 'custom', dateFrom: '2026-10-01', dateTo: '2026-10-31' }), t)[0];
    expect(c.key).toBe('period');
    expect(c.value).toBe('2026-10-01 〜 2026-10-31');
  });

  it('絞り込みはそれぞれ札になり、× の外し方を持つ', () => {
    const chips = historyConditionChips(state({
      slipType: 'SALE', status: 'VOID', paymentMethod: 'CASH', idEvidence: ['NONE'],
      operatorName: '受付 花子', itemName: '鉄くず', filterAmountMin: 100, counted: true, includeTest: true,
    }), t);
    expect(chips.map(c => c.key)).toEqual(['type', 'status', 'pay', 'id', 'op', 'item', 'filterAmount', 'counted', 'test']);
    expect(chips.find(c => c.key === 'filterAmount')?.value).toBe('¥100〜');
    expect(chips.find(c => c.key === 'id')?.clear).toEqual({ kind: 'patch', patch: { idEvidence: [] } });
    expect(chips.find(c => c.key === 'filterAmount')?.clear).toEqual({ kind: 'patch', patch: { filterAmountMin: null, filterAmountMax: null } });
  });
});

describe('moreConditionCount — ＋条件の釦の丸数字', () => {
  it('統計条で押せる物は数えず、＋条件にしか無い物だけ数える', () => {
    expect(moreConditionCount(state({ slipType: 'SALE', status: 'VOID', paymentMethod: 'CASH', idEvidence: ['NONE'] }))).toBe(0);
    expect(moreConditionCount(state({ operatorName: 'x', itemName: 'y', filterAmountMax: 1, idEvidence: ['REUSED'], includeTest: true }))).toBe(5);
  });
});

describe('buildStatItems — 押した数字＝出てくる一覧の件数', () => {
  const find = (items: ReturnType<typeof buildStatItems>, key: string) => {
    const it = items.find(i => i.key === key);
    if (!it) throw new Error(`no ${key}`);
    return it;
  };

  it('仕入は件数と金額を出し、押すと「合計に入る分」まで絞る（数字の口径が同じ）', () => {
    const it = find(buildStatItems(summary(), state()), 'purchase');
    expect(it).toMatchObject({ count: 20, amount: 500000, on: false, disabled: false });
    expect(it.patch).toEqual({ slipType: 'PURCHASE', counted: true });
  });

  it('もう一度押すと外れる。ほかに合計口径の絞りが無ければ「合計に入る分」も外す', () => {
    const it = find(buildStatItems(summary(), state({ slipType: 'PURCHASE', counted: true })), 'purchase');
    expect(it.on).toBe(true);
    expect(it.patch).toEqual({ slipType: '', counted: false });
  });

  it('現金を押したままなら仕入を外しても「合計に入る分」は残す', () => {
    const s = state({ slipType: 'PURCHASE', paymentMethod: 'CASH', counted: true });
    expect(find(buildStatItems(summary(), s), 'purchase').patch).toEqual({ slipType: '', counted: true });
    expect(find(buildStatItems(summary(), s), 'pay:CASH').patch).toEqual({ paymentMethod: '', counted: true });
  });

  it('状態の数字は「合計に入る分」を足さない（保存・作廃も数えているから）', () => {
    expect(find(buildStatItems(summary(), state()), 'status:SAVED').patch).toEqual({ status: 'SAVED' });
    expect(find(buildStatItems(summary(), state({ status: 'SAVED' })), 'status:SAVED')).toMatchObject({ on: true, patch: { status: '' } });
  });

  it('支払の数字は「合計に入る分」を一緒に付ける', () => {
    expect(find(buildStatItems(summary(), state()), 'pay:MONTHLY').patch).toEqual({ paymentMethod: 'MONTHLY', counted: true });
  });

  it('本人確認なしは仕入に絞る（販売は数えていない）', () => {
    const it = find(buildStatItems(summary(), state()), 'id:NONE');
    expect(it.count).toBe(6);
    expect(it.patch).toEqual({ idEvidence: ['NONE'], slipType: 'PURCHASE', counted: true });
  });

  it('本人確認なしを外すと、連れてきた仕入の絞りも一緒に外れて元へ戻る', () => {
    const s = state({ idEvidence: ['NONE'], slipType: 'PURCHASE', counted: true });
    const it = find(buildStatItems(summary(), s), 'id:NONE');
    expect(it.on).toBe(true);
    expect(it.patch).toEqual({ idEvidence: [], slipType: '', counted: false });
    // 支払の絞りが残るなら数える口径も残す
    const withPay = find(buildStatItems(summary(), { ...s, paymentMethod: 'CASH' }), 'id:NONE');
    expect(withPay.patch).toEqual({ idEvidence: [], slipType: '', counted: true });
  });

  it('0 件は押せない（押しても空の一覧になるだけ）。押してある物は 0 件でも外せる', () => {
    const empty = summary({ status: { SAVED: 0, PRINTED: 0, LEDGER_CONFIRMED: 0, VOID: 0 } });
    expect(find(buildStatItems(empty, state()), 'status:SAVED').disabled).toBe(true);
    expect(find(buildStatItems(empty, state({ status: 'SAVED' })), 'status:SAVED').disabled).toBe(false);
  });

  it('入力者の内訳は集計から（今のページではなく全部の結果）。名前の無い行は出さない', () => {
    const items = buildStatItems(summary({ operators: [{ name: '受付 花子', count: 20 }, { name: '', count: 3 }, { name: 'null', count: 1 }] }), state());
    expect(items.filter(i => i.group === 'operator').map(i => i.key)).toEqual(['op:受付 花子']);
    expect(find(items, 'op:受付 花子').patch).toEqual({ operatorName: '受付 花子' });
  });
});

describe('highlightRanges — 空白・全半角・かなを無視して塗る', () => {
  it('空白の位置が違っても名前全体を塗る', () => {
    expect(highlightRanges('山田 太郎', ['山田太郎'])).toEqual([[0, 5]]);
  });

  it('語ごとに塗り、隣り合えば 1 つにする', () => {
    expect(highlightRanges('山田 太郎', ['太郎', '山田'])).toEqual([[0, 5]]);
    expect(highlightRanges('山田商店 太郎', ['山田', '太郎'])).toEqual([[0, 2], [5, 7]]);
  });

  it('全角数字・カタカナも当たる', () => {
    expect(highlightRanges('8570', ['８５７０'])).toEqual([[0, 4]]);
    expect(highlightRanges('ヤマダ金属', ['やまだ'])).toEqual([[0, 3]]);
  });

  it('当たらなければ空', () => {
    expect(highlightRanges('山田', ['鈴木'])).toEqual([]);
    expect(highlightRanges('', ['鈴木'])).toEqual([]);
    expect(highlightRanges('山田', [' '])).toEqual([]);
  });
});

describe('URL の条件', () => {
  it('今日だけなら何も書かない', () => {
    expect(encodeHistoryUrl(state())).toEqual({});
  });

  it('全部の条件が行って帰ってくる', () => {
    const s = state({
      searchQuery: '山田 8570', timeRange: 'custom', dateFrom: '2026-10-01', dateTo: '2026-10-31',
      slipType: 'SALE', status: 'VOID', paymentMethod: 'CASH', idEvidence: ['THIS_SLIP', 'REUSED'], operatorName: '受付 花子',
      itemName: '鉄くず', filterAmountMin: 100, filterAmountMax: 200, counted: true, includeTest: true,
    });
    const url = new URLSearchParams(encodeHistoryUrl(s));
    expect(decodeHistoryUrl(url)).toEqual({
      searchQuery: '山田 8570', timeRange: 'custom', dateFrom: '2026-10-01', dateTo: '2026-10-31',
      slipType: 'SALE', status: 'VOID', paymentMethod: 'CASH', idEvidence: ['THIS_SLIP', 'REUSED'], operatorName: '受付 花子',
      itemName: '鉄くず', filterAmountMin: 100, filterAmountMax: 200, counted: true, includeTest: true,
    });
  });

  it('語があるときは「今日」も書く（無いと全期間の古いリンクと区別できない）', () => {
    expect(encodeHistoryUrl(typed('8570'))).toEqual({ q: '8570', period: 'today' });
  });

  it('期間の無い ?q= は全期間（税理士報告などの既存のリンク）', () => {
    expect(decodeHistoryUrl(new URLSearchParams('q=100925'))).toEqual({ searchQuery: '100925', timeRange: 'all' });
  });

  it('条件の無い URL は null（画面の今の条件を消さない）', () => {
    expect(decodeHistoryUrl(new URLSearchParams(''))).toBeNull();
    expect(decodeHistoryUrl(new URLSearchParams('queue=open'))).toBeNull();
  });

  it('壊れた値は捨てる', () => {
    expect(decodeHistoryUrl(new URLSearchParams('period=xxx&amin=abc&from=1104&to=2026-13-01&status=PRINTED'))).toEqual({ status: 'PRINTED' });
  });

  it('指定の日付が片方でも欠けたら指定にしない', () => {
    expect(decodeHistoryUrl(new URLSearchParams('period=custom&from=2026-10-01&status=PRINTED'))).toEqual({ status: 'PRINTED' });
  });
});
