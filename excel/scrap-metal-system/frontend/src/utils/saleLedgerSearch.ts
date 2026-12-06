/**
 * 売鉄記録の検索（第 3 便 F）。査帳のとき手に持っているのは「金額」か「伝票番号」なので、
 * 1 本の欄に打った字を 4 通りに読む: 金額／伝票番号／車番／品名。
 *
 * 読み方は 1 か所（ここ）。後端の検索口は候補の組を広めに返し、画面に出す・出さない・黄色にする所は
 * このファイルの判断で決める（2 か所に同じ判断を書かない）。
 */
import { toHalfWidthNum } from './toHalfWidth';
import { computeSlipTotals, fromSlipItems, type SlipGroup } from './saleInspection';

export interface LedgerSearch {
  /** 打った字（前後の空白を除いたもの） */
  raw: string;
  /** 金額として読んだ範囲（税込・円・両端を含む）。金額として読めなければ null */
  amount: { lo: number; hi: number } | null;
  /** 伝票番号として読んだ数。読めなければ null */
  slipNo: number | null;
  /** 車番として読んだ数字（1〜4 桁・頭の 0 は落とす）。読めなければ null */
  plate: string | null;
  /** 品名として探す字（小文字・全角英数は半角へ）。数字だけ・金額・番号のときは null */
  text: string | null;
}

/** 金額の上限（これより大きい数は金額としても番号としても読まない） */
const MAX_NUMBER = 9_999_999_999;
/** 伝票番号の上限（後端の列は integer）。これを超える数は番号として送らない —— 送ると後端が 400 を返し、画面が「読み込み失敗」と言ってしまう */
const MAX_SLIP_NO = 2_147_483_647;

const norm = (s: string) => toHalfWidthNum(s.normalize('NFKC')).trim();

/**
 * 検索欄の字を読む。空なら null。
 * - 「No.100512」「№100512」「#100512」→ 伝票番号だけ
 * - 「¥539,759」「539,759」「539759円」→ 金額だけ（1 円も違わない）
 * - 「53万」「53.5万円」→ 金額の範囲（53万＝530,000〜539,999・53.5万＝535,000〜535,999）
 * - 数字だけ → 2 通りに読んで両方探す: 1〜4 桁「5678」＝車番＋金額／5 桁以上「100512」＝伝票番号＋金額
 *   （伝票番号は 5 桁から・車番は 4 桁まで。4 桁以下の番号を探すときは「No.512」と打つ）
 * - それ以外 → 品名
 */
export function parseLedgerSearch(input: string | null | undefined): LedgerSearch | null {
  const raw = norm(input ?? '');
  if (raw === '') return null;
  const none: LedgerSearch = { raw, amount: null, slipNo: null, plate: null, text: null };
  const compact = raw.replace(/\s+/g, '');

  const no = /^(?:no\.?|#)(\d{1,10})$/i.exec(compact);
  // 番号として在り得ない大きさ（integer の外）は、番号では探さない（字として探して「0 件」と言う・失敗とは言わない）
  if (no) return Number(no[1]) <= MAX_SLIP_NO ? { ...none, slipNo: Number(no[1]) } : { ...none, text: raw.toLowerCase() };

  const man = /^[¥\\]?(\d{1,6})(?:\.(\d{1,4}))?万円?$/.exec(compact);
  if (man) {
    const frac = man[2] ?? '';
    const unit = 10 ** (4 - frac.length);
    const lo = Number(man[1]) * 10000 + (frac === '' ? 0 : Number(frac) * unit);
    return { ...none, amount: { lo, hi: lo + unit - 1 } };
  }

  const marked = /^[¥\\]?(\d{1,3}(?:,\d{3})+|\d+)円?$/.exec(compact);
  if (marked) {
    const value = Number(marked[1].replace(/,/g, ''));
    if (value > MAX_NUMBER) return { ...none, text: raw.toLowerCase() };
    const amount = { lo: value, hi: value };
    // 記号・桁区切り・「円」が付いていれば金額としてだけ読む。数字だけなら番号・車番としても読む
    if (!/^\d+$/.test(compact)) return { ...none, amount };
    // 車番 0 は「番号なし」の伝票なので車番としては探さない
    if (compact.length <= 4) return { ...none, amount, plate: value > 0 ? String(value) : null };
    // 番号の上限を超える数は金額としてだけ探す
    return { ...none, amount, slipNo: value <= MAX_SLIP_NO ? value : null };
  }

  return { ...none, text: raw.toLowerCase() };
}

/** 検索に当たった所（画面で黄色にする・理由を言う） */
export type LedgerSearchHit =
  | { kind: 'total'; amount: number }
  | { kind: 'slipTotal'; slipNo: number | null; amount: number }
  | { kind: 'payment'; paymentId: number; amount: number; date: string | null }
  | { kind: 'statement'; amount: number }
  | { kind: 'slipNo'; slipNo: number }
  | { kind: 'plate'; plate: string }
  | { kind: 'product'; name: string };

export interface SearchableSlip {
  slipNo: number | null;
  /** その伝票の税込の合計（画面と同じ計算） */
  total: number | null;
  /** 保存されている税込の合計（旧い伝票は画面の計算と数円違うことがある。後端はこちらで探す） */
  saved?: number | null;
  plateNo: string | null;
  productNames: readonly string[];
}
export interface SearchableRow {
  /** 組（日 × 買主）の税込の合計 */
  total: number;
  slips: readonly SearchableSlip[];
  /** 入金 1 回の総額（組の伝票へ充てた入金） */
  payments: readonly { paymentId: number; amount: number; date?: string | null }[];
  /** 仕切書の合計（紙の数字を打ったもの）。打っていなければ null */
  statement?: number | null;
}

const inRange = (v: number | null | undefined, a: { lo: number; hi: number }) => v != null && Number.isFinite(Number(v)) && Number(v) >= a.lo && Number(v) <= a.hi;
const plateDigits = (p: string | null | undefined) => {
  const d = norm(p ?? '').replace(/\D/g, '');
  return d === '' ? '' : String(Number(d));
};
const textOf = (s: string) => norm(s).toLowerCase();

/**
 * 組が検索に当たった所を全部返す（当たらなければ空）。
 * 金額は 4 つを見る: 組の合計・1 枚の伝票の合計・入金 1 回の額（通帳の額は手数料で合計と違うことがある）・仕切書の合計（紙の数字）。
 * 伝票が 1 枚の組は「組の合計」と「伝票の合計」が同じ数なので、組の合計だけを返す。
 * 画面の計算では当たらず、保存されている合計で当たる伝票（旧い伝票）は、その保存の額で返す（後端が見つけた物を黙って落とさない）。
 */
export function ledgerSearchHits(row: SearchableRow, q: LedgerSearch): LedgerSearchHit[] {
  const hits: LedgerSearchHit[] = [];
  if (q.amount) {
    const a = q.amount;
    const savedSum = row.slips.every(s => s.saved != null) ? row.slips.reduce((sum, s) => sum + Number(s.saved), 0) : null;
    if (inRange(row.total, a)) hits.push({ kind: 'total', amount: row.total });
    else if (inRange(savedSum, a)) hits.push({ kind: 'total', amount: Number(savedSum) });
    if (row.slips.length > 1) for (const s of row.slips) {
      if (inRange(s.total, a)) hits.push({ kind: 'slipTotal', slipNo: s.slipNo, amount: Number(s.total) });
      else if (inRange(s.saved, a)) hits.push({ kind: 'slipTotal', slipNo: s.slipNo, amount: Number(s.saved) });
    }
    const seen = new Set<number>();
    for (const p of row.payments) {
      if (seen.has(p.paymentId) || !inRange(p.amount, a)) continue;
      seen.add(p.paymentId);
      hits.push({ kind: 'payment', paymentId: p.paymentId, amount: Number(p.amount), date: p.date ?? null });
    }
    if (inRange(row.statement, a)) hits.push({ kind: 'statement', amount: Number(row.statement) });
  }
  if (q.slipNo != null) for (const s of row.slips) if (s.slipNo === q.slipNo) hits.push({ kind: 'slipNo', slipNo: q.slipNo });
  if (q.plate != null) {
    const plates = new Set(row.slips.map(s => plateDigits(s.plateNo)).filter(p => p !== '' && p !== '0'));
    if (plates.has(q.plate)) hits.push({ kind: 'plate', plate: q.plate });
  }
  if (q.text != null) {
    const seen = new Set<string>();
    for (const s of row.slips) for (const name of s.productNames) {
      const key = textOf(name);
      if (key === '' || seen.has(key) || !key.includes(q.text)) continue;
      seen.add(key);
      hits.push({ kind: 'product', name: name.trim() });
    }
  }
  return hits;
}

/** 探す範囲（画面で選んでいる買主・品目）。探す字ではないので、これだけでは検索にならない */
export interface LedgerSearchScope { customerId: number | null; productName: string | null }

/**
 * 後端の検索口へ渡す形（読めた物だけを載せる）。
 * 範囲（買主・品目）も一緒に渡す —— 後端は当たった組を上限（200 組）で切るので、切った後に前端で絞ると
 * 選んだ買主の組が「新しい 200 組」の外に在るとき永久に出てこない。絞るのは切る前＝後端。
 */
export function ledgerSearchParams(q: LedgerSearch, scope?: LedgerSearchScope | null): {
  amountLo?: number; amountHi?: number; slipNo?: number; plate?: string; text?: string; customerId?: number; productName?: string;
} {
  return {
    ...(q.amount ? { amountLo: q.amount.lo, amountHi: q.amount.hi } : {}),
    ...(q.slipNo != null ? { slipNo: q.slipNo } : {}),
    ...(q.plate != null ? { plate: q.plate } : {}),
    ...(q.text != null ? { text: q.text } : {}),
    ...(scope?.customerId != null ? { customerId: scope.customerId } : {}),
    ...(scope?.productName ? { productName: scope.productName } : {}),
  };
}

/**
 * 同じ読みなら同じ鍵（打ち方が違っても読みが同じなら読み直さない: 「539,759」と「¥539759」）。
 * 範囲を渡すと「どの範囲で探した答えか」まで含む鍵になる（買主を替えたら、前の範囲の件数を今の件数として見せない）。
 */
export function ledgerSearchKey(q: LedgerSearch | null, scope?: LedgerSearchScope | null): string {
  return q == null ? '' : JSON.stringify(ledgerSearchParams(q, scope));
}

/** 後端が返した組（日 × 買主）を、検索に当てる形へ。合計は画面と同じ計算（今の明細）で出す */
export function searchableOf(g: SlipGroup, statement: number | null): SearchableRow {
  const payments = new Map<number, { paymentId: number; amount: number; date: string | null }>();
  let total = 0;
  const slips: SearchableSlip[] = g.slips.map(s => {
    const lines = fromSlipItems(s.items);
    const slipTotal = computeSlipTotals(lines, s.taxRate).total;
    total += slipTotal;
    for (const p of s.receivable?.payments ?? []) if (!payments.has(p.paymentId)) payments.set(p.paymentId, { paymentId: p.paymentId, amount: Number(p.amount), date: p.paymentDate ?? null });
    return { slipNo: s.slipNo, total: slipTotal, saved: s.totalAmount == null ? null : Number(s.totalAmount), plateNo: s.plateNo, productNames: lines.map(l => l.name) };
  });
  return { total, slips, payments: [...payments.values()], statement };
}

/**
 * 当たった所を、一覧の 1 行でどう見せるか。
 * - 行に出ている値（合計・車番・品名）はその場で黄色にする
 * - 行に出ていない値（1 枚の伝票の合計・入金の額・仕切書の合計・伝票番号・画面と違う保存の合計）は notes へ。
 *   画面は買主の席の右の定位置に短く書き、title に全文を書く（行は足さない・111）
 */
export interface LedgerHitView {
  /** 合計の席を黄色にする額（今の合計がこの額のときだけ黄色。直して額が変わったら外れる） */
  total: number | null;
  /** 黄色にする車番（数字だけ・頭の 0 なし） */
  plate: string | null;
  /** 黄色にする品名（当たった最初の品名） */
  product: string | null;
  notes: LedgerSearchHit[];
}
export function ledgerHitView(hits: readonly LedgerSearchHit[], shownTotal: number): LedgerHitView {
  const view: LedgerHitView = { total: null, plate: null, product: null, notes: [] };
  for (const h of hits) {
    if (h.kind === 'total' && h.amount === shownTotal) view.total = h.amount;
    else if (h.kind === 'plate') view.plate = h.plate;
    else if (h.kind === 'product') { if (view.product == null) view.product = h.name; }
    else view.notes.push(h);
  }
  return view;
}
/** 車番の字が、探している車番（数字だけ・頭の 0 なし）と同じか */
export const samePlate = (shown: string, plate: string | null) => plate != null && plateDigits(shown) === plate;
