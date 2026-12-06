/**
 * 取引履歴の検索バー・統計条の判断（純関数）。画面は並べるだけ。
 * - 一覧・集計・0 件の確認が同じ条件で問い合わせる 1 か所（buildHistoryConditions）
 * - 押した数字と出てくる一覧の件数を揃える対照（buildStatItems）
 * - いま効いている条件を全部見せる札（historyConditionChips）
 * - 再読込や共有で条件が戻る URL（encodeHistoryUrl / decodeHistoryUrl）
 */
import type { TranslationKey } from '../i18n/types';
import { queryTokens, type HistoryPeriod, type QueryTokenKind } from './historySearchQuery';

export interface HistoryConditionState {
  searchQuery: string;
  customerName: string;
  plateNo: string;
  slipNoFrom: number | null;
  slipNoTo: number | null;
  phone: string;
  /** 箱から読み取った金額（下限＝上限） */
  amountMin: number | null;
  amountMax: number | null;
  /** 箱から読み取った Excel の仮番（完全一致） */
  provisionalNo: string;
  timeRange: HistoryPeriod;
  dateFrom: string;
  dateTo: string;
  operatorName: string;
  status: string;
  slipType: string;
  paymentMethod: string;
  /** 本人確認の態（THIS_SLIP / REUSED / ON_FILE / NONE / CORP_QUICK / EXCEL / UNKNOWN） */
  idEvidence: string[];
  /** 「金額に数える伝票」だけ。統計の仕入・売鉄・支払の数字と同じ口径 */
  counted: boolean;
  itemName: string;
  /** ＋条件の金額の幅（箱の金額とは別に持つ。箱に語を打っても消えない） */
  filterAmountMin: number | null;
  filterAmountMax: number | null;
  /** テストの伝票も出す。既定は除く（集計と同じ・大王 2026-09-27） */
  includeTest: boolean;
}

/** 条件なしの形（日付は呼ぶ側が入れる） */
export function emptyHistoryConditions(): HistoryConditionState {
  return {
    searchQuery: '', customerName: '', plateNo: '', slipNoFrom: null, slipNoTo: null, phone: '', amountMin: null, amountMax: null,
    provisionalNo: '', timeRange: 'today', dateFrom: '', dateTo: '',
    operatorName: '', status: '', slipType: '', paymentMethod: '', idEvidence: [], counted: false, itemName: '',
    filterAmountMin: null, filterAmountMax: null, includeTest: false,
  };
}

/** 問い合わせの条件（日付・頁・並びは含まない） */
export interface HistoryConditions {
  customerName?: string;
  plateNo?: string;
  slipNoFrom?: number;
  slipNoTo?: number;
  phone?: string;
  amountMin?: number;
  amountMax?: number;
  provisionalNo?: string;
  operator?: string;
  status?: string;
  slipType?: string;
  paymentMethod?: string;
  idEvidence?: string;
  counted?: boolean;
  itemName?: string;
  excludeTest?: boolean;
}

export function buildHistoryConditions(s: HistoryConditionState): HistoryConditions {
  const c: HistoryConditions = {};
  if (s.customerName) c.customerName = s.customerName;
  if (s.plateNo) c.plateNo = s.plateNo;
  if (s.slipNoFrom !== null) c.slipNoFrom = s.slipNoFrom;
  if (s.slipNoTo !== null) c.slipNoTo = s.slipNoTo;
  if (s.phone) c.phone = s.phone;
  if (s.provisionalNo) c.provisionalNo = s.provisionalNo;
  const boxAmount = s.amountMin !== null || s.amountMax !== null;
  const amountMin = boxAmount ? s.amountMin : s.filterAmountMin;
  const amountMax = boxAmount ? s.amountMax : s.filterAmountMax;
  if (amountMin !== null) c.amountMin = amountMin;
  if (amountMax !== null) c.amountMax = amountMax;
  // 入力者は完全一致。部分一致だと押した数字と一覧の件数がずれる
  if (s.operatorName) c.operator = s.operatorName;
  if (s.status) c.status = s.status;
  if (s.slipType) c.slipType = s.slipType;
  if (s.paymentMethod) c.paymentMethod = s.paymentMethod;
  if (s.idEvidence.length) c.idEvidence = s.idEvidence.join(',');
  if (s.counted) c.counted = true;
  if (s.itemName.trim()) c.itemName = s.itemName.trim();
  // 伝票番号・仮番を名指ししたときはテストの伝票でも見つける
  if (!s.includeTest && s.slipNoFrom === null && !s.provisionalNo) c.excludeTest = true;
  return c;
}

/** 絞り込み（＋条件・統計条）を外した形。箱の語・期間・テストの伝票は残す */
export const NARROWING_CLEARED = {
  operatorName: '', status: '', slipType: '', paymentMethod: '', idEvidence: [] as string[], counted: false,
  itemName: '', filterAmountMin: null, filterAmountMax: null,
} satisfies Partial<HistoryConditionState>;

/**
 * 統計条へ渡す条件。一覧がテストの伝票を含むときは集計も含める（数字と一覧の母数を揃える）。
 * 明示しないと後端は集計の既定どおり除く（大王 2026-09-27 草稿 G Q1・d6e451d10。一覧には付けない）。
 * 既定の画面は一覧も除くので変わらず、含めるのは「テストも出す」と伝票番号の名指しのときだけ
 * （「一覧を全部めくった合計＝集計」a9c6b01f2 を保つ）。
 */
export function summaryConditions(c: HistoryConditions): HistoryConditions {
  return { ...c, excludeTest: c.excludeTest === true };
}

// ========== 札 ==========

export type ChipClear =
  | { kind: 'query'; queryKind: QueryTokenKind }
  | { kind: 'patch'; patch: Partial<HistoryConditionState> }
  | { kind: 'period' };

export interface HistoryChip {
  key: string;
  label: string;
  value: string;
  clear: ChipClear;
}

const yen = (n: number) => `¥${n.toLocaleString('en-US')}`;

const QUERY_CHIP_LABELS: Record<QueryTokenKind, TranslationKey> = {
  name: 'history.bar.chip.name',
  plate: 'history.bar.chip.plate',
  slip: 'history.bar.chip.slip',
  phone: 'history.bar.chip.phone',
  amount: 'history.bar.chip.amount',
  provisional: 'history.bar.chip.provisional',
};

export const HISTORY_STATUS_LABELS: Record<string, TranslationKey> = {
  COMPLETED: 'history.statusFilter.completed',
  SAVED: 'history.status.saved',
  PRINTED: 'history.status.printed',
  LEDGER_CONFIRMED: 'history.status.ledger',
  SALE_UNCONFIRMED: 'history.status.saleUnaccounted',
  VOID: 'history.status.voided',
};

const STAT_STATUS_LABELS: Record<string, TranslationKey> = {
  SAVED: 'history.bar.stat.saved',
  PRINTED: 'history.bar.stat.printed',
  LEDGER_CONFIRMED: 'history.bar.stat.ledger',
  VOID: 'history.bar.stat.void',
};

export const HISTORY_ID_EVIDENCE_LABELS: Record<string, TranslationKey> = {
  THIS_SLIP: 'history.idEvidence.chip.thisSlip',
  REUSED: 'history.idEvidence.tag.reused',
  ON_FILE: 'history.idEvidence.tag.onFile',
  NONE: 'history.idEvidence.box.none',
  CORP_QUICK: 'history.idEvidence.box.corpQuick',
  UNKNOWN: 'history.idEvidence.chip.unknown',
};

export function historyConditionChips(
  s: HistoryConditionState,
  t: (key: TranslationKey) => string,
  paymentLabel: (method: string) => string = (m) => m,
): HistoryChip[] {
  const chips: HistoryChip[] = [];
  const kinds: QueryTokenKind[] = ['name', 'plate', 'slip', 'phone', 'amount', 'provisional'];
  const tokens = queryTokens(s.searchQuery);
  for (const kind of kinds) {
    if (!tokens.some((tk) => tk.kind === kind)) continue;
    const value = kind === 'name' ? tokens.filter((tk) => tk.kind === 'name').map((tk) => tk.raw).join(' ')
      : kind === 'plate' ? s.plateNo
        : kind === 'slip' ? String(s.slipNoFrom ?? '')
          : kind === 'phone' ? s.phone
            : kind === 'provisional' ? s.provisionalNo
              : yen(s.amountMin ?? 0);
    chips.push({ key: kind, label: t(QUERY_CHIP_LABELS[kind]), value, clear: { kind: 'query', queryKind: kind } });
  }
  if (s.timeRange === 'custom') {
    chips.push({ key: 'period', label: t('history.bar.chip.period'), value: `${s.dateFrom} 〜 ${s.dateTo}`, clear: { kind: 'period' } });
  }
  if (s.slipType) {
    chips.push({ key: 'type', label: t('history.bar.chip.type'), value: t(`history.typeFilter.${s.slipType}` as TranslationKey), clear: { kind: 'patch', patch: { slipType: '' } } });
  }
  if (s.status) {
    chips.push({ key: 'status', label: t('history.bar.chip.status'), value: t(HISTORY_STATUS_LABELS[s.status] ?? ('history.statusFilter.all' as TranslationKey)), clear: { kind: 'patch', patch: { status: '' } } });
  }
  if (s.paymentMethod) {
    chips.push({ key: 'pay', label: t('history.bar.chip.pay'), value: paymentLabel(s.paymentMethod), clear: { kind: 'patch', patch: { paymentMethod: '' } } });
  }
  if (s.idEvidence.length) {
    chips.push({ key: 'id', label: t('history.bar.chip.id'), value: s.idEvidence.map((v) => t(HISTORY_ID_EVIDENCE_LABELS[v] ?? ('history.idEvidence.chip.unknown' as TranslationKey))).join('・'), clear: { kind: 'patch', patch: { idEvidence: [] } } });
  }
  if (s.operatorName) {
    chips.push({ key: 'op', label: t('history.bar.chip.operator'), value: s.operatorName, clear: { kind: 'patch', patch: { operatorName: '' } } });
  }
  if (s.itemName.trim()) {
    chips.push({ key: 'item', label: t('history.bar.chip.item'), value: s.itemName.trim(), clear: { kind: 'patch', patch: { itemName: '' } } });
  }
  if (s.filterAmountMin !== null || s.filterAmountMax !== null) {
    const value = `${s.filterAmountMin !== null ? yen(s.filterAmountMin) : ''}〜${s.filterAmountMax !== null ? yen(s.filterAmountMax) : ''}`;
    chips.push({ key: 'filterAmount', label: t('history.bar.chip.amount'), value, clear: { kind: 'patch', patch: { filterAmountMin: null, filterAmountMax: null } } });
  }
  if (s.counted) {
    chips.push({ key: 'counted', label: t('history.bar.chip.scope'), value: t('history.bar.chip.counted'), clear: { kind: 'patch', patch: { counted: false } } });
  }
  if (s.includeTest) {
    chips.push({ key: 'test', label: t('history.bar.chip.test'), value: t('history.bar.chip.testShown'), clear: { kind: 'patch', patch: { includeTest: false } } });
  }
  return chips;
}

/** ＋条件の釦の丸数字。統計条で押せる物（区分・状態・支払・本人確認なし）は札で見えるので数えない */
export function moreConditionCount(s: HistoryConditionState): number {
  let n = 0;
  if (s.operatorName) n++;
  if (s.itemName.trim()) n++;
  if (s.filterAmountMin !== null || s.filterAmountMax !== null) n++;
  if (s.idEvidence.length && !(s.idEvidence.length === 1 && s.idEvidence[0] === 'NONE')) n++;
  if (s.includeTest) n++;
  return n;
}

// ========== 統計条 ==========

export interface SlipSearchSummary {
  total: number;
  voidCount: number;
  testCount: number;
  purchase: { count: number; amount: number; savedCount: number; savedAmount: number; netKg: number; netHon: number };
  sale: { count: number; amount: number; unconfirmedCount: number; netKg: number; netHon: number };
  status: Record<string, number>;
  payment: Record<string, { count: number; amount: number }>;
  idEvidence: Record<string, number>;
  noReception: number;
  copperUnpresented: number;
  firstVisitCount: number;
  missingDetailSlips: number;
  otherUnitRows: number;
  operators: { name: string; count: number }[];
  candidatesTruncated: boolean;
}

export interface HistoryStatItem {
  key: string;
  group: 'type' | 'status' | 'pay' | 'id' | 'operator';
  /** 文言の鍵（入力者は name をそのまま出す） */
  labelKey?: TranslationKey;
  name?: string;
  count: number;
  amount?: number;
  on: boolean;
  disabled: boolean;
  /** 押したときに条件へ重ねるもの（押してあれば外す） */
  patch: Partial<HistoryConditionState>;
}

/**
 * 集計は今の条件で数えているので、数字を押して条件を重ねれば一覧の件数は数字と一致する。
 * 仕入・売鉄・支払・本人確認の数字は「金額に数える伝票」なので、押すと counted も付ける。
 */
export function buildStatItems(summary: SlipSearchSummary, s: HistoryConditionState): HistoryStatItem[] {
  const typeOn = (v: string) => s.slipType === v && s.counted;
  const payOn = (v: string) => s.paymentMethod === v && s.counted;
  const idNoneOn = s.counted && s.idEvidence.length === 1 && s.idEvidence[0] === 'NONE';
  /** その 1 つを外した後も「金額に数える」口径の絞りが残るか */
  const countedAfter = (without: 'type' | 'pay') => (
    (without !== 'type' && !!s.slipType && s.counted && s.slipType !== 'SUSPECT')
    || (without !== 'pay' && !!s.paymentMethod && s.counted)
    || idNoneOn
  );
  const item = (it: Omit<HistoryStatItem, 'disabled'>): HistoryStatItem => ({ ...it, disabled: it.count === 0 && !it.on });

  const items: HistoryStatItem[] = [
    item({
      key: 'purchase', group: 'type', labelKey: 'history.type.purchase',
      count: summary.purchase.count, amount: summary.purchase.amount, on: typeOn('PURCHASE'),
      patch: typeOn('PURCHASE') ? { slipType: '', counted: countedAfter('type') } : { slipType: 'PURCHASE', counted: true },
    }),
    item({
      key: 'sale', group: 'type', labelKey: 'history.type.sale',
      count: summary.sale.count, amount: summary.sale.amount, on: typeOn('SALE'),
      patch: typeOn('SALE') ? { slipType: '', counted: countedAfter('type') } : { slipType: 'SALE', counted: true },
    }),
  ];
  for (const v of ['SAVED', 'PRINTED', 'LEDGER_CONFIRMED', 'VOID']) {
    items.push(item({
      key: `status:${v}`, group: 'status', labelKey: STAT_STATUS_LABELS[v],
      count: summary.status[v] ?? 0, on: s.status === v,
      patch: s.status === v ? { status: '' } : { status: v },
    }));
  }
  for (const v of ['CASH', 'MONTHLY']) {
    items.push(item({
      key: `pay:${v}`, group: 'pay', labelKey: v === 'CASH' ? 'history.bar.stat.cash' : 'history.bar.stat.monthly',
      count: summary.payment[v]?.count ?? 0, on: payOn(v),
      patch: payOn(v) ? { paymentMethod: '', counted: countedAfter('pay') } : { paymentMethod: v, counted: true },
    }));
  }
  items.push(item({
    key: 'id:NONE', group: 'id', labelKey: 'history.bar.stat.noId',
    count: summary.idEvidence.NONE ?? 0, on: idNoneOn,
    // 本人確認は仕入だけの話なので、押すと仕入へ絞る。外すときはその「仕入」も一緒に外す（残すと次に押す数字と一覧が合わなくなる）
    patch: idNoneOn
      ? { idEvidence: [], slipType: '', counted: !!s.paymentMethod }
      : { idEvidence: ['NONE'], slipType: 'PURCHASE', counted: true },
  }));
  for (const op of summary.operators) {
    if (!op.name || op.name === 'null') continue;
    items.push(item({
      key: `op:${op.name}`, group: 'operator', name: op.name, count: op.count, on: s.operatorName === op.name,
      patch: s.operatorName === op.name ? { operatorName: '' } : { operatorName: op.name },
    }));
  }
  return items;
}

// ========== 塗り ==========

/** 1 字ずつ畳む（全半角・カタカナ→ひらがな・大文字→小文字）。空白は無かったことにする */
function foldChars(text: string): { chars: string; origin: number[]; ends: number[] } {
  let chars = '';
  const origin: number[] = [];
  const ends: number[] = [];
  let index = 0;
  for (const ch of text) {
    const folded = ch.normalize('NFKC').replace(/\s/g, '').toLowerCase()
      .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
    for (let i = 0; i < folded.length; i++) {
      origin.push(index);
      ends.push(index + ch.length);
    }
    chars += folded;
    index += ch.length;
  }
  return { chars, origin, ends };
}

/** text のどこを塗るか（[始, 終) の組）。語ごとに探し、重なる・隣り合う物は 1 つにする */
export function highlightRanges(text: string, terms: string[]): [number, number][] {
  if (!text) return [];
  const { chars, origin, ends } = foldChars(text);
  const found: [number, number][] = [];
  for (const term of terms) {
    const needle = foldChars(term).chars;
    if (!needle) continue;
    let at = chars.indexOf(needle);
    while (at !== -1) {
      found.push([origin[at], ends[at + needle.length - 1]]);
      at = chars.indexOf(needle, at + needle.length);
    }
  }
  found.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [start, end] of found) {
    const last = merged[merged.length - 1];
    // 間が空白だけなら続きとして塗る（「山田 太郎」を 2 語で探したとき）
    if (last && (start <= last[1] || !text.slice(last[1], start).trim())) {
      last[1] = Math.max(last[1], end);
    } else {
      merged.push([start, end]);
    }
  }
  return merged;
}

// ========== URL ==========

export const HISTORY_URL_KEYS = ['q', 'period', 'from', 'to', 'type', 'status', 'pay', 'id', 'op', 'item', 'amin', 'amax', 'cnt', 'test'] as const;

const PERIODS: readonly HistoryPeriod[] = ['all', 'today', 'yesterday', 'week', 'month', 'lastMonth', 'custom'];

export function encodeHistoryUrl(s: HistoryConditionState): Record<string, string> {
  const out: Record<string, string> = {};
  if (s.searchQuery.trim()) out.q = s.searchQuery;
  // 語があれば「今日」も書く。期間の無い ?q= は全期間の古いリンクとして読むので
  if (s.timeRange !== 'today' || out.q) out.period = s.timeRange;
  if (s.timeRange === 'custom') {
    out.from = s.dateFrom;
    out.to = s.dateTo;
  }
  if (s.slipType) out.type = s.slipType;
  if (s.status) out.status = s.status;
  if (s.paymentMethod) out.pay = s.paymentMethod;
  if (s.idEvidence.length) out.id = s.idEvidence.join(',');
  if (s.operatorName) out.op = s.operatorName;
  if (s.itemName.trim()) out.item = s.itemName.trim();
  if (s.filterAmountMin !== null) out.amin = String(s.filterAmountMin);
  if (s.filterAmountMax !== null) out.amax = String(s.filterAmountMax);
  if (s.counted) out.cnt = '1';
  if (s.includeTest) out.test = '1';
  return out;
}

const ISO_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/** URL に条件が 1 つも無ければ null（画面の今の条件を消さない）。壊れた値は捨てる */
export function decodeHistoryUrl(params: URLSearchParams): Partial<HistoryConditionState> | null {
  const out: Partial<HistoryConditionState> = {};
  const q = params.get('q');
  if (q) out.searchQuery = q;

  const period = params.get('period') as HistoryPeriod | null;
  if (period && PERIODS.includes(period)) {
    if (period === 'custom') {
      const from = params.get('from') ?? '';
      const to = params.get('to') ?? '';
      if (ISO_DATE.test(from) && ISO_DATE.test(to)) {
        out.timeRange = 'custom';
        out.dateFrom = from;
        out.dateTo = to;
      }
    } else {
      out.timeRange = period;
    }
  } else if (q && !period) {
    out.timeRange = 'all'; // 税理士報告などの既存の ?q= は過去の伝票を指す
  }

  const text = (key: string, field: 'slipType' | 'status' | 'paymentMethod' | 'operatorName' | 'itemName') => {
    const v = params.get(key);
    if (v) out[field] = v;
  };
  text('type', 'slipType');
  text('status', 'status');
  text('pay', 'paymentMethod');
  text('op', 'operatorName');
  text('item', 'itemName');
  const id = params.get('id');
  if (id) out.idEvidence = id.split(',').filter(Boolean);
  const num = (key: string, field: 'filterAmountMin' | 'filterAmountMax') => {
    const v = params.get(key);
    if (v && /^\d+$/.test(v)) out[field] = Number(v);
  };
  num('amin', 'filterAmountMin');
  num('amax', 'filterAmountMax');
  if (params.get('cnt') === '1') out.counted = true;
  if (params.get('test') === '1') out.includeTest = true;
  return Object.keys(out).length ? out : null;
}
