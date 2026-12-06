import type { PriceHistory } from '../types';
import type { TranslationKey } from '../i18n';

export const PRODUCT_CHANGE_TYPES = ['MANUAL', 'BATCH', 'IMPORT', 'RENAME', 'CATEGORY', 'RELATION', 'SALE_PRICE', 'DEACTIVATE', 'ACTIVATE', 'MERGE', 'UNMERGE'] as const;
export type ProductChangeType = typeof PRODUCT_CHANGE_TYPES[number];

export function productChangeLabelKey(type: string | null | undefined): TranslationKey {
  return PRODUCT_CHANGE_TYPES.includes(type as ProductChangeType)
    ? `ui.productHistory.${type as ProductChangeType}`
    : 'ui.productHistory.unknown';
}

/**
 * Metadata audit rows hold equal price snapshots; they are not price changes.
 * SALE_PRICE (売値の変更) also copies the buy price into old/new, so only its reason is shown —
 * and not the "単価の変更なし" note either, which reads as if nothing changed.
 */
export function productChangePresentation(history: PriceHistory) {
  // DEACTIVATE／ACTIVATE（選択肢から外す／戻す・裁定 201 第 2 期 ⑥）も old=new の単価で書かれる監査行
  const metadata = history.changeType === 'RENAME' || history.changeType === 'CATEGORY'
    || history.changeType === 'SALE_PRICE' || history.changeType === 'DEACTIVATE' || history.changeType === 'ACTIVATE'
    // MERGE／UNMERGE（商品の統合と元に戻す・2026-11-16）も old=new の監査行。中身は理由の文に書く
    || history.changeType === 'MERGE' || history.changeType === 'UNMERGE';
  const pricesAvailable = Number.isFinite(history.oldPrice) && Number.isFinite(history.newPrice);
  const difference = pricesAvailable ? history.newPrice - history.oldPrice : null;
  return {
    metadata,
    noPriceChangeNote: metadata && history.changeType !== 'SALE_PRICE' && difference === 0,
    pricesAvailable,
    difference,
    // Percentage change from zero or a disposal fee is misleading; show the signed yen difference only.
    percentage: pricesAvailable && history.oldPrice > 0
      ? ((history.newPrice - history.oldPrice) / history.oldPrice * 100).toFixed(1)
      : null,
    dustChanged: history.oldDustRate != null && history.newDustRate != null
      && history.oldDustRate !== history.newDustRate,
  };
}
