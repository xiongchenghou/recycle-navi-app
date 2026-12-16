/**
 * 本人確認書を探す画面の<b>合計</b>（何回・何 kg・いくら・いつからいつまで。大王 2026-12-17「照这版做」）。
 *
 * <p>全体・品目別・月別の数字は後端 `HonninTotalsService` が 1 回で出した物をそのまま並べる（画面・印刷・Excel が同じ数字）。
 * ここで足すのは「勾を入れた伝票の小計」だけで、足す元は同じ応答の {@link TotalsSlip}。</p>
 * <p>🔴 単位をまたいで足さない（タイヤの「本」を kg に混ぜない）。</p>
 */
import { isSelectable, SEARCH_EXCLUDED_ORDER, type SearchExcluded, type SearchReason, type SearchRow } from './honninSearch';

export interface UnitQty { unit: string; qty: number }

/** 品目別・月別の 1 行。label が無ければ記録が無い */
export interface TotalsGroup { label?: string | null; slips: number; qty: UnitQty[]; amount: number }

export interface TotalsSlip { slipId: number; qty: UnitQty[]; amount: number }

export interface HonninTotals {
  count: number;
  qty: UnitQty[];
  amount: number;
  from?: string | null;
  to?: string | null;
  products: TotalsGroup[];
  months: TotalsGroup[];
  /** 品目の金額の合計が伝票の金額と違う伝票（品目の無い伝票を含む）の数と、その差 */
  restSlips: number;
  restAmount: number;
  slips: TotalsSlip[];
}

/** `1,234.5`。kg は小数 1 位から 2 位、個数は要るときだけ小数 */
export function qtyNumber({ unit, qty }: UnitQty): string {
  return qty.toLocaleString('en-US', { minimumFractionDigits: unit === 'kg' ? 1 : 0, maximumFractionDigits: 2 });
}

/** `1,234.5 kg ＋ 4 本`。1 つも無ければ `0 kg` */
export function qtyText(qty: readonly UnitQty[]): string {
  return qty.length === 0 ? '0 kg' : qty.map(q => `${qtyNumber(q)} ${q.unit}`).join(' ＋ ');
}

/** `2026/10/01 〜 2026/11/05`。1 日だけならその日。日付の記録が無ければ空 */
export function periodText(t: Pick<HonninTotals, 'from' | 'to'>): string {
  const day = (d?: string | null) => (d ?? '').replace(/-/g, '/');
  return !t.from || t.from === t.to ? day(t.from) : `${day(t.from)} 〜 ${day(t.to)}`;
}

/** 勾を入れた伝票の小計（出せる伝票だけ。画面の「選択 N 件」と同じ数え方） */
export function selectedTotal(t: HonninTotals, rows: readonly SearchRow[], selected: ReadonlySet<number>): { qty: UnitQty[]; amount: number } {
  const ids = new Set(rows.filter(r => isSelectable(r) && selected.has(r.slipId)).map(r => r.slipId));
  const sum = new Map<string, number>();
  let amount = 0;
  for (const s of t.slips) {
    if (!ids.has(s.slipId)) continue;
    amount += s.amount;
    // 0.1 + 0.2 の端数を残さない（重量は小数 2 位まで）
    for (const q of s.qty) sum.set(q.unit, Math.round(((sum.get(q.unit) ?? 0) + q.qty) * 100) / 100);
  }
  const qty = [...sum].map(([unit, n]) => ({ unit, qty: n })).sort((a, b) => Number(b.unit === 'kg') - Number(a.unit === 'kg'));
  return { qty, amount };
}

const KIND: Record<SearchReason, keyof SearchExcluded> = {
  VOID: 'voided', UNPRINTED: 'unprinted', SALE: 'sale', DELETED: 'deleted', TEST: 'test',
};

/** 見えている行のうち、合計に入れない伝票を理由ごとに数える */
export function excludedOf(rows: readonly SearchRow[]): SearchExcluded {
  const e = Object.fromEntries(SEARCH_EXCLUDED_ORDER.map(k => [k, 0])) as unknown as SearchExcluded;
  for (const r of rows) if (r.reason) e[KIND[r.reason]] += 1;
  return e;
}
