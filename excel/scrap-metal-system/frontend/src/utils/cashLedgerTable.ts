import type { CashExpenseAmend, CashReconcile } from '../types/cashDaily';

/**
 * 現金日結 v3 ③「今日の出納帳 — 差額さがし」の行の組み立て・検索・絞り込み・並べ替え・あやしい行の目印（大王 2026-10-16 草稿 v3）。
 * 🔴 食い違いの分類（漏記・金額不符・作廃なのに記入・直した行・別日）は<b>サーバ</b>の突合が決める。ここは渡された分類を行へ写し、
 * 差額と金額を比べた「目印」だけを足す（目印は帳簿にも差額にも効かない）。合計・差額は絞り込みに関係なく全件で計算する（呼び出し側）。
 */

export type LedgerHint = 'top' | 'double' | 'checkSlip' | 'reversed';
// 逐単の「確認済み」の印と「未確認」チップは v4（大王 2026-10-20）で画面から外した。列 checked_at/checked_by と後端は残してある
export type LedgerChip = 'all' | 'sus' | 'miss' | 'cash';
export type LedgerSortKey = 'time' | 'slipNo' | 'customer' | 'operator' | 'pay' | 'slipAmount' | 'stamp' | 'net' | 'tag';
export interface LedgerSort { key: LedgerSortKey | null; dir: 1 | -1 }

export interface LedgerTableRow {
  key: string;
  /** ledger＝出納帳の行／missing＝印刷済み・出納帳に未記入の伝票／outside＝日結に入らない行（販売・経費。灰色で見せるだけ） */
  kind: 'ledger' | 'missing' | 'outside';
  /** outside の中身（販売か経費か）。それ以外は null */
  outside: 'SALE' | 'EXPENSE' | null;
  ledgerId: number | null;
  slipId: number | null;
  slipNo: number | null;
  /** HH:MM（記入の時刻、未記入は印刷の時刻）。分からなければ '' */
  time: string;
  customer: string;
  kana: string;
  items: string;
  operator: string;
  paymentMethod: string;
  cash: boolean;
  /** 伝票合計 */
  slipAmount: number;
  stamp: number;
  /** 実際の現金（記入額 − 印紙） */
  net: number;
  version: number;
  /** サーバの分類（伝票の金額 ≠ 記入額のときの伝票額） */
  mismatchSlipAmount: number | null;
  extra: boolean;
  edited: boolean;
  crossDay: boolean;
  hints: LedgerHint[];
  /** 手書き経費の id（outside=EXPENSE のときだけ）。金額を直す・取り消すの対象 */
  expenseId: number | null;
  /** 経費が現金支払済み（三口座の現金事実）＝直せない。経費以外は false */
  locked: boolean;
  /** 経費の金額修正の履歴（古い順）。経費以外は空 */
  expenseHistory: CashExpenseAmend[];
}

const hhmm = (iso: string | null | undefined) => (iso && iso.length >= 16 ? iso.slice(11, 16) : '');

/** 突合の結果を 1 本の表の行にする。差額 {@code difference}（④ − あるはず）が null なら目印を付けない */
export function buildLedgerRows(rec: CashReconcile, difference: number | null): LedgerTableRow[] {
  const mismatch = new Map(rec.mismatch.map(r => [r.ledgerId ?? -1, r.slipAmount] as const));
  const extra = new Set(rec.extra.map(r => r.ledgerId ?? -1));
  const crossLedger = new Set(rec.crossDay.map(r => r.ledgerId ?? -1));
  const missingIds = new Set(rec.missing.map(r => r.slipId));
  const rows: LedgerTableRow[] = [];
  for (const s of rec.slipRows) {
    if (!missingIds.has(s.slipId)) continue;
    const stamp = s.stampDeduction ?? 0;
    const cash = (s.paymentMethod ?? 'CASH') === 'CASH';
    rows.push({
      key: `m${s.slipId}`, kind: 'missing', ledgerId: null, slipId: s.slipId, slipNo: s.slipNo,
      time: hhmm(s.printedAt), customer: s.customerName ?? '', kana: s.customerKana ?? '', items: s.items ?? '', operator: '',
      paymentMethod: s.paymentMethod ?? 'CASH', cash, slipAmount: s.slipAmount, stamp,
      net: s.paidAmount ?? (cash ? s.slipAmount - stamp : 0), version: 0, outside: null,
      mismatchSlipAmount: null, extra: false, edited: false, crossDay: false, hints: [], expenseId: null, locked: false, expenseHistory: [],
    });
  }
  for (const l of rec.ledgerRows) {
    const stamp = l.stampDeduction ?? 0;
    rows.push({
      key: `l${l.ledgerId}`, kind: 'ledger', ledgerId: l.ledgerId, slipId: l.slipId ?? null, slipNo: l.slipNo ?? null,
      time: hhmm(l.confirmedAt), customer: l.customerName ?? '', kana: l.customerKana ?? '', items: l.items ?? '', operator: l.operatorName ?? '',
      paymentMethod: l.paymentMethod, cash: l.paymentMethod === 'CASH', slipAmount: l.slipAmount ?? l.amount, stamp,
      net: l.amount - stamp, version: l.version, outside: null,
      mismatchSlipAmount: mismatch.get(l.ledgerId) ?? null, extra: extra.has(l.ledgerId), edited: l.edited, crossDay: crossLedger.has(l.ledgerId), hints: [],
      expenseId: null, locked: false, expenseHistory: [],
    });
  }
  for (const o of rec.outsideRows ?? []) {
    // cash=false: 差額・目印・「現金だけ」に入れない（日結は仕入の現金支払だけ）
    rows.push({
      key: o.kind === 'SALE' ? `s${o.ledgerId}` : `e${o.expenseId}`, kind: 'outside', outside: o.kind,
      ledgerId: null, slipId: o.slipId ?? null, slipNo: o.slipNo ?? null,
      time: hhmm(o.at), customer: o.customerName ?? '', kana: o.customerKana ?? '', items: o.items ?? '', operator: o.operatorName ?? '',
      paymentMethod: o.paymentMethod, cash: false, slipAmount: o.amount, stamp: 0, net: o.amount, version: 0,
      mismatchSlipAmount: null, extra: false, edited: false, crossDay: false, hints: [],
      expenseId: o.kind === 'EXPENSE' ? o.expenseId ?? null : null, locked: o.kind === 'EXPENSE' && o.locked === true, expenseHistory: o.kind === 'EXPENSE' ? o.history ?? [] : [],
    });
  }
  if (difference !== null && difference !== 0) {
    const ad = Math.abs(difference);
    for (const r of rows) {
      if (!r.cash) continue;
      if (r.kind === 'missing') {
        // 記入漏れ＝③ に入っていない支払い ⇒ あるはずが多すぎる（差額が負）
        if (difference < 0 && r.net === ad) r.hints.push('top');
        continue;
      }
      if (r.net === ad) r.hints.push(difference > 0 ? 'double' : 'checkSlip');
      if (r.net * 2 === ad) r.hints.push('reversed');
    }
  }
  return rows;
}

/** 検索の正規化: 全角半角・大小・カタカナ→ひらがな・空白や中点などを揃える */
export function normalizeForSearch(s: string | null | undefined): string {
  return (s ?? '').normalize('NFKC').toLowerCase()
    .replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s・\-ー（）()]/g, '');
}

/**
 * 「未記入」に数える行: 印刷済み・出納帳に未記入の<b>現金</b>の伝票だけ。③ の磁貼の「未記入 N 件」（utils/cashDailyTiles の countCashMissing）と
 * 出納帳の表の「未記入」チップは<b>この 1 本</b>を使う —— 数えた行と、押して飛んだ先に並ぶ行を食い違わせない（#1020 査読）。
 * 後払い（PAY_LATER）は支払うときに出納帳へ入るのが正常で、月結・振込も現金の日結に入らない。表の「すべて」には注記つきで残る
 */
export const isCashMissingRow = (r: Pick<LedgerTableRow, 'kind' | 'cash'>) => r.kind === 'missing' && r.cash;

export const isSuspicious = (r: LedgerTableRow) =>
  r.kind === 'missing' || r.mismatchSlipAmount !== null || r.extra || r.hints.length > 0;

/** 1 つの検索欄: 「13:」は時刻の頭／数字だけは伝票番号の一部か金額の完全一致／それ以外はお客様・品目・担当・フリガナのあいまい一致 */
export function matchesQuery(r: LedgerTableRow, query: string): boolean {
  const raw = query.normalize('NFKC').trim();   // 全角の「１３：」も時刻・数字として読む
  if (raw === '') return true;
  if (/^\d{1,2}:\d{0,2}$/.test(raw)) {
    const q = raw.replace(/^(\d):/, '0$1:');
    return r.time.startsWith(q);
  }
  const digits = raw.replace(/[¥￥,，\s円]/g, '');
  if (/^\d+$/.test(digits)) {
    return (r.slipNo !== null && String(r.slipNo).includes(digits))
      || String(r.slipAmount) === digits || String(r.net) === digits;
  }
  const q = normalizeForSearch(raw);
  if (q === '') return true;
  return [r.customer, r.kana, r.items, r.operator].some(s => normalizeForSearch(s).includes(q));
}

export function matchesChip(r: LedgerTableRow, chip: LedgerChip): boolean {
  switch (chip) {
    case 'all': return true;
    case 'sus': return isSuspicious(r);
    case 'miss': return isCashMissingRow(r);
    case 'cash': return r.cash;
  }
}

/** 金額の範囲（実際の現金で見る）。空欄は制限なし */
export function inAmountRange(r: LedgerTableRow, min: string, max: string): boolean {
  const lo = min.trim() === '' ? -Infinity : Number(min);
  const hi = max.trim() === '' ? Infinity : Number(max);
  return r.net >= lo && r.net <= hi;
}

/** 見出しを押したときの次の並べ替え: 昇順 → 降順 → 元（時刻順） */
export function nextSort(cur: LedgerSort, key: LedgerSortKey): LedgerSort {
  if (cur.key !== key) return { key, dir: 1 };
  if (cur.dir === 1) return { key, dir: -1 };
  return { key: null, dir: 1 };
}

const sortValue = (r: LedgerTableRow, key: LedgerSortKey): string | number => {
  switch (key) {
    case 'time': return r.time;
    case 'slipNo': return r.slipNo ?? Number.MAX_SAFE_INTEGER;
    case 'customer': return r.kana || r.customer;
    case 'operator': return r.operator;
    case 'pay': return r.paymentMethod;
    case 'slipAmount': return r.slipAmount;
    case 'stamp': return r.stamp;
    case 'net': return r.net;
    case 'tag': return isSuspicious(r) ? 0 : 1;
  }
};

const cmp = (a: string | number, b: string | number) => (a < b ? -1 : a > b ? 1 : 0);

/** 未記入の行はいつも一番上。それ以外は指定の列（無ければ時刻順） */
export function sortLedgerRows(rows: readonly LedgerTableRow[], sort: LedgerSort): LedgerTableRow[] {
  return [...rows].sort((a, b) => {
    if (a.kind !== b.kind) return a.kind === 'missing' ? -1 : 1;
    if (sort.key === null) return cmp(a.time, b.time) || cmp(a.key, b.key);
    return cmp(sortValue(a, sort.key), sortValue(b, sort.key)) * sort.dir || cmp(a.time, b.time) || cmp(a.key, b.key);
  });
}

export interface LedgerFilter { query: string; min: string; max: string; chip: LedgerChip }

/** 絞り込みなし（検索・金額が空・チップは「すべて」）。外から chip だけ掛けるとき（磁貼から飛んだとき）の土台 */
export const LEDGER_NO_FILTER: LedgerFilter = { query: '', min: '', max: '', chip: 'all' };

export function filterLedgerRows(rows: readonly LedgerTableRow[], f: LedgerFilter): LedgerTableRow[] {
  return rows.filter(r => matchesQuery(r, f.query) && inAmountRange(r, f.min, f.max) && matchesChip(r, f.chip));
}

export const isFiltered = (f: LedgerFilter) => f.query.trim() !== '' || f.min.trim() !== '' || f.max.trim() !== '' || f.chip !== 'all';
