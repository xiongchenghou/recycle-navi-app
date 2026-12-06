import type { Product } from '../types';

/**
 * 外場の「出所の品目」は ID（int64 を十進文字列で受ける）しか持たない。内場の人が読めるよう、
 * 既存の `GET /products` の品名へ引き当てる。**引き当てられなければ ID のまま**出す（推測しない）。
 * ⚠️ ID は 19 桁まで来うるので数値へ変換せず、必ず文字列のまま比べる。
 */
export type ProductNameIndex = ReadonlyMap<string, string>;
export type ProductLabelStatus = 'loading' | 'ready' | 'failed';
export type ProductLabel =
  | { kind: 'name'; id: string; name: string }
  | { kind: 'id'; id: string; reason: 'loading' | 'failed' | 'unknown' | 'unassigned' };

export function buildProductNameIndex(products: readonly Pick<Product, 'id' | 'name'>[]): ProductNameIndex {
  const index = new Map<string, string>();
  for (const p of products) {
    const name = typeof p.name === 'string' ? p.name.trim() : '';
    if (name !== '' && Number.isSafeInteger(p.id)) index.set(String(p.id), name);
  }
  return index;
}

export function resolveProductLabel(
  productId: string | null,
  index: ProductNameIndex | null,
  status: ProductLabelStatus,
): ProductLabel {
  // 品名未入力（10-26 晚 裁定 141）: 外場が重量だけ送った。ID は無い
  if (productId === null) return { kind: 'id', id: '', reason: 'unassigned' };
  if (status === 'loading') return { kind: 'id', id: productId, reason: 'loading' };
  if (status === 'failed' || index === null) return { kind: 'id', id: productId, reason: 'failed' };
  const name = index.get(productId);
  return name === undefined ? { kind: 'id', id: productId, reason: 'unknown' } : { kind: 'name', id: productId, name };
}
