/**
 * 出納帳の統計区 → 表への連動絞込み。
 *
 * <p>統計区で顧客名や品目を押すと、下の明細表がその1件だけに絞られる
 * （大王の要望「点了客户名，下面表格只剩他的行」）。既存の検索
 * （{@link filterLedger}）とは別の層にする — 検索は自由文字列、
 * facet は統計区から発火する構造化された絞込みで、両方が同時に
 * 効く場面（絞ってから検索する）を想定して独立させた。</p>
 */

import type { CashLedgerEntry } from '../types';

export type LedgerFacet =
  | { kind: 'customer'; value: string }
  | { kind: 'item'; value: string; slipIds?: readonly number[] };

/**
 * `itemSummary`（後端が `String.join("、", 品名)` で作る文字列）を品目名の配列へ割る。
 *
 * <p>⚠️ 重複はそのまま残す（1伝票に同じ品目が2行あれば2つ）。品名自体に「、」が
 * 入りうる本番運用があるため、割れない名前は取りこぼす — その代わり、
 * <b>画面に出す品目名もこの関数から作る</b>ことで「押しても0行」が構造的に
 * 起きないようにする（出どころを1つに揃える）。</p>
 */
export function splitItemSummary(raw?: string | null): string[] {
  if (!raw) return [];
  return raw.split('、').map((s) => s.trim()).filter(Boolean);
}

/** 1行が facet に一致するか */
export function matchesLedgerFacet(
  e: Pick<CashLedgerEntry, 'customerName' | 'itemSummary' | 'slipId'>,
  f: LedgerFacet
): boolean {
  if (f.kind === 'customer') return (e.customerName || '') === f.value;
  // slipIds が来ていれば伝票IDの完全一致で判定する（品目名の文字列一致より正確 —
  // 「銅」が「銅線」に誤って一致することがない）。無ければ品目名トークンへ退避する。
  if (f.slipIds) return f.slipIds.includes(e.slipId);
  return splitItemSummary(e.itemSummary).includes(f.value);
}

/**
 * facet を適用する。**`f === null` のときは同一参照を返す**（呼び出し側の
 * `useMemo` がここで壊れないようにするための契約 — テストで固定している）。
 */
export function applyLedgerFacet<T extends Pick<CashLedgerEntry, 'customerName' | 'itemSummary' | 'slipId'>>(
  entries: readonly T[],
  f: LedgerFacet | null
): readonly T[] {
  if (!f) return entries;
  return entries.filter((e) => matchesLedgerFacet(e, f));
}

/** 同じ facet をもう一度渡されたら解除（トグル）、別の facet なら差し替え */
export function toggleLedgerFacet(cur: LedgerFacet | null, next: LedgerFacet): LedgerFacet | null {
  if (cur && ledgerFacetEquals(cur, next)) return null;
  return next;
}

export function ledgerFacetEquals(a: LedgerFacet | null, b: LedgerFacet | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.kind === b.kind && a.value === b.value;
}

export function ledgerFacetLabel(f: LedgerFacet): string {
  return f.kind === 'customer' ? `顧客: ${f.value}` : `品目: ${f.value}`;
}
