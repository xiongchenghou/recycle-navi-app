import type { CompetitorPriceDTO } from '../api/competitorPrices';
import type { ProductRow } from './competitorZones';

/**
 * 比価表（大王 2026-12-03 草稿 v1「照草稿做」）の 1 行で「差」を何と比べるか。
 *
 * <p>判断の根拠（{@code driver}・6 ゲート全通過）があればそれ。無ければ<b>下限表示だけで落ちた見積もり</b>
 * （failedGates が PRICE_FORM だけ）を代わりに使う —— 新栄通商は全品「下限」表示なので、これをしないと
 * 唯一の比較相手の列が全部灰色になる（草稿で大王が点頭：下限価で差を出し、小さな「下限」札を付ける）。
 * 地域・鮮度・単位など他のゲートで落ちたものは使わない（比べても意味が無い）。</p>
 *
 * <p>日報（±8% の通知）は従来どおり 6 ゲート全通過だけを数える —— ここは画面の表示だけ。</p>
 */
export interface Reference {
  quote: CompetitorPriceDTO;
  /** 下限表示の値で比べている（札を出す） */
  lowerBound: boolean;
}

export function referenceQuote(row: ProductRow): Reference | null {
  if (row.driver) return { quote: row.driver, lowerBound: row.driver.priceForm === 'LOWER_BOUND' };
  let best: CompetitorPriceDTO | null = null;
  for (const cell of Object.values(row.cells)) {
    if (!cell) continue;
    for (const q of [cell.quote, ...cell.extra]) {
      const gates = q.failedGates ?? [];
      if (q.normalizedPrice == null) continue;
      if (gates.length === 0 || gates.some((g) => g !== 'PRICE_FORM')) continue;
      if (!best || q.normalizedPrice > (best.normalizedPrice ?? -Infinity)) best = q;
    }
  }
  return best ? { quote: best, lowerBound: true } : null;
}

/** 日報と同じ 8%。これ以上は差の棒を太くし、「差 8% 以上」の札に入れる */
export const BIG_DIFF_PERCENT = 8;
/** これ未満は「ほぼ同じ」（灰色） */
export const EVEN_PERCENT = 1;

export type Tone = 'competitor_higher' | 'we_higher' | 'even';

export interface Diff {
  /** 競合 − 自社（円） */
  yen: number;
  /** 競合 − 自社 を自社で割った % */
  percent: number;
  tone: Tone;
  big: boolean;
}

export function diffOf(ourPrice: number | null, refPrice: number | null): Diff | null {
  if (ourPrice == null || ourPrice <= 0 || refPrice == null) return null;
  const yen = refPrice - ourPrice;
  const percent = (yen / ourPrice) * 100;
  const abs = Math.abs(percent);
  const tone: Tone = abs < EVEN_PERCENT ? 'even' : yen > 0 ? 'competitor_higher' : 'we_higher';
  return { yen, percent, tone, big: abs >= BIG_DIFF_PERCENT };
}

export type CompareFilter = 'all' | 'competitor_higher' | 'we_higher' | 'big';

export function matchesFilter(diff: Diff | null, filter: CompareFilter): boolean {
  if (filter === 'all') return true;
  if (!diff) return false;
  if (filter === 'big') return diff.big;
  return diff.tone === filter;
}

/**
 * 分類ごとに並べる。分類の順は商品管理と同じ（displayOrder）、分類の中は自社品目の並び（商品一覧の順）。
 * 分類が分からない品目は最後の「その他」へ。
 */
export function groupByCategory<T extends { productName: string; ourProductId: number | null }>(
  rows: T[],
  categoryOf: (ourProductId: number | null) => string | null,
  categoryOrder: readonly string[],
  productOrder: (ourProductId: number | null) => number,
  otherLabel: string,
): { category: string; rows: T[] }[] {
  const map = new Map<string, T[]>();
  for (const row of rows) {
    const cat = categoryOf(row.ourProductId) ?? otherLabel;
    const list = map.get(cat);
    if (list) list.push(row);
    else map.set(cat, [row]);
  }
  const rank = (c: string) => {
    if (c === otherLabel) return Number.MAX_SAFE_INTEGER;
    const i = categoryOrder.indexOf(c);
    return i < 0 ? Number.MAX_SAFE_INTEGER - 1 : i;
  };
  return [...map.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, 'ja'))
    .map(([category, list]) => ({
      category,
      rows: [...list].sort((a, b) => productOrder(a.ourProductId) - productOrder(b.ourProductId)
        || a.productName.localeCompare(b.productName, 'ja')),
    }));
}
