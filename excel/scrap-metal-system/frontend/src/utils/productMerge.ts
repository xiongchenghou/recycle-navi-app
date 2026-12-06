/**
 * 商品の統合（並入）の判断（大王 2026-11-16・草稿 NB7L2YDeM9utF8ShHiA9ve）。
 * 画面に条件を埋めないために、ここへ出して vitest で固定する。
 */
import type { ProductMergeRecord } from '../api/products';
import type { DeleteEligibility } from './productBoard';

export interface MergeCandidateSource {
  id: number;
  name: string;
  category?: string | null;
}

export interface MergeCandidateProduct extends MergeCandidateSource {
  isActive?: boolean;
}

/** 比べるための形: 全角半角・大小・空白・括弧の違いを消す */
export function normalizeForMerge(name: string): string {
  return name.normalize('NFKC').toLowerCase().replace(/[\s()（）［］[\]【】「」・,，.．\-ー－_]/g, '');
}

function bigrams(s: string): string[] {
  if (s.length < 2) return s ? [s] : [];
  const out: string[] = [];
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2));
  return out;
}

/** 0〜1。名前の近さ（Dice 係数＋先頭の一致＋含む） */
export function nameSimilarity(a: string, b: string): number {
  const x = normalizeForMerge(a);
  const y = normalizeForMerge(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const bx = bigrams(x);
  const by = bigrams(y);
  const pool = [...by];
  let hit = 0;
  for (const g of bx) {
    const i = pool.indexOf(g);
    if (i >= 0) { hit++; pool.splice(i, 1); }
  }
  const dice = (2 * hit) / (bx.length + by.length);
  let prefix = 0;
  while (prefix < Math.min(x.length, y.length) && x[prefix] === y[prefix]) prefix++;
  const prefixScore = prefix / Math.max(x.length, y.length);
  const contains = x.includes(y) || y.includes(x) ? 0.25 : 0;
  return Math.min(0.99, dice * 0.6 + prefixScore * 0.3 + contains);
}

/**
 * 統合先の候補。自分・停止中（後端が断る）を除き、名前の近い順。同じ分類なら少し前へ。
 * query があれば、正規化した品名に含むものだけ。
 */
export function rankMergeCandidates<T extends MergeCandidateProduct>(
  source: MergeCandidateSource,
  products: readonly T[],
  query = '',
): T[] {
  const q = normalizeForMerge(query);
  return products
    .filter(p => p.id !== source.id && p.isActive !== false)
    .filter(p => !q || normalizeForMerge(p.name).includes(q))
    .map(p => ({
      p,
      score: nameSimilarity(source.name, p.name)
        + (source.category && p.category === source.category ? 0.15 : 0),
    }))
    .sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name, 'ja'))
    .map(r => r.p);
}

/** 削除・統合の釦の下の 1 行（固定の高さの枠に出す）。統合できるのは管理者だけ */
export type ProductActionReason =
  | { key: 'productBoard.delNoMerge'; slips: number }
  | { key: 'productBoard.delAdmin' }
  | { key: 'productBoard.delUnknown' }
  | null;

export function productActionReason(deletable: DeleteEligibility, isAdmin: boolean): ProductActionReason {
  if (deletable.ok) return null;
  if (deletable.reason === 'unknown') return { key: 'productBoard.delUnknown' };
  if (!isAdmin) return { key: 'productBoard.delAdmin' };
  if (deletable.reason === 'used') return { key: 'productBoard.delNoMerge', slips: deletable.slips };
  return { key: 'productBoard.delAdmin' };
}

/**
 * 変更記録の 1 行に何を付けるか。MERGE 行だけが統合の記録と history_id で結び付く。
 * 戻した後は「元に戻し済み」を出し、釦は出さない（2 回目は後端も断る）。
 */
export type MergeRowAction =
  | { kind: 'restore'; merge: ProductMergeRecord }
  | { kind: 'restored'; merge: ProductMergeRecord }
  | null;

export function mergeRowAction(
  row: { id: number; changeType?: string | null },
  merges: readonly ProductMergeRecord[] | null,
  isAdmin: boolean,
): MergeRowAction {
  if (row.changeType !== 'MERGE' || !merges) return null;
  const merge = merges.find(m => m.historyId === row.id);
  if (!merge) return null;
  if (merge.restoredAt) return { kind: 'restored', merge };
  return isAdmin ? { kind: 'restore', merge } : null;
}
