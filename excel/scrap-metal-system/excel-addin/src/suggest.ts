/**
 * 品名を打つと候補を出す。面板から預かった品目一覧だけを引く（入力中にネットへ出ない）。
 * 検索の口径は Web の開単と同じ `frontend/src/utils/productSearch.ts`（別名 @search・複製しない）:
 * 漢字・ひらがな・カタカナ・ローマ字・拼音・頭文字。加えて表示順番号（sortOrder）の完全一致をいちばん上に。
 */
import { rankProductMatches } from '@search';

export interface Product {
  id: number;
  name: string;
  unitPrice: number;
  /** 販売の単価（無ければ前回売値 → 空） */
  salePrice?: number | null;
  dustRate: number;
  sortOrder?: number | null;
  /** 分類（商品選択の塊）。無ければ「その他」 */
  category?: string | null;
}

export function normalize(s: string): string {
  return s
    .normalize('NFKC')
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(/\s+/g, '')
    .toLowerCase();
}

export function suggest(products: Product[], query: string, limit = 8): Product[] {
  const q = normalize(query);
  if (!q) return [];
  const byNo = products.filter((p) => p.sortOrder != null && String(p.sortOrder) === q);
  // 品名の全角英数（Ｈ鉄）も半角で引けるよう、照合だけ NFKC にした名前で
  const keyed = products.map((p) => ({ id: p.id, name: p.name.normalize('NFKC'), p }));
  const hits = rankProductMatches(keyed, query.normalize('NFKC'), undefined, { limit: limit + byNo.length }).map((k) => k.p);
  return [...byNo, ...hits.filter((p) => !byNo.includes(p))].slice(0, limit);
}
