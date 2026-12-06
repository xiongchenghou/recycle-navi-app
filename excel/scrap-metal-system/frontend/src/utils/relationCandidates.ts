import type { Product } from '../types';
import { matchProduct, matchScore } from './productSearch';

/**
 * 「関連価格（基準商品）」の候補を並べる。開単頁の品名検索（{@link matchProduct}／{@link matchScore}）と<b>同じ規則</b>で絞り、
 * 検索語・品名の両方を NFKC で全半角にそろえた一致も足す（「ＳＵＳ」と「SUS」を同じに扱う。共有の matchProduct は触らない）。
 *
 * <p>並び: 検索語があれば<b>一致の強さ</b>（matchScore）が先、同点は同分類 → 最近使った順。
 * 検索語が空なら 同分類 → 最近使った順 → 元の順（後端の並び）。自分自身は候補に出さない。</p>
 */
export interface RankOptions {
  selfId: number;
  selfCategory: string;
  /** 新しい順の商品 id（localStorage 由来）。無ければ空 */
  recentIds: readonly number[];
  query: string;
}

const nfkc = (s: string) => s.normalize('NFKC');

export function matchesRelationQuery(name: string, query: string): boolean {
  if (!query.trim()) return true;
  return matchProduct(name, query) || matchProduct(nfkc(name), nfkc(query));
}

function scoreOf(name: string, query: string): number {
  return Math.max(matchScore(name, query), matchScore(nfkc(name), nfkc(query)));
}

export function rankRelationCandidates(products: readonly Product[], opts: RankOptions): Product[] {
  const { selfId, selfCategory, recentIds, query } = opts;
  const recentRank = new Map(recentIds.map((id, i) => [id, i]));
  const q = query.trim();
  const base = products
    .map((p, index) => ({ p, index }))
    .filter(({ p }) => p.id !== selfId && matchesRelationQuery(p.name, q));
  const same = (p: Product) => (p.category === selfCategory ? 0 : 1);
  const recent = (p: Product) => recentRank.get(p.id) ?? Number.MAX_SAFE_INTEGER;
  return base
    .map(item => ({ ...item, score: q ? scoreOf(item.p.name, q) : 0 }))
    .sort((a, b) =>
      (b.score - a.score)
      || (same(a.p) - same(b.p))
      || (recent(a.p) - recent(b.p))
      || (a.index - b.index))
    .map(({ p }) => p);
}

const RECENT_KEY = 'product-relation-recent-v1';
const RECENT_MAX = 8;

/** 最近選んだ基準商品の id（新しい順）。localStorage が使えない環境でも落ちない */
export function readRecentRelationIds(): number[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]');
    return Array.isArray(raw) ? raw.filter((x): x is number => Number.isInteger(x)).slice(0, RECENT_MAX) : [];
  } catch {
    return [];
  }
}

export function rememberRelationId(id: number): number[] {
  const next = [id, ...readRecentRelationIds().filter(x => x !== id)].slice(0, RECENT_MAX);
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(next)); } catch { /* 保存できなくても選択は有効 */ }
  return next;
}
