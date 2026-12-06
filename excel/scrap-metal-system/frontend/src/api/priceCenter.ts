import client from './client';
import { LONG_API_TIMEOUT_MS, UPLOAD_API_TIMEOUT_MS } from './apiTimeouts';

export type PriceCenterSyncStatus = 'SYNCING' | 'CONFIRMED' | 'RETRYING';

export type PriceCenterMappingStatus =
  | 'READY'
  | 'MAPPING_VERSION_MISSING'
  | 'MAPPING_MISSING'
  | 'MAPPING_MULTIPLE'
  | 'MAPPING_NOT_SINGLE'
  | 'MAPPING_PRODUCT_MISSING'
  | 'MAPPING_PRODUCT_INACTIVE'
  | 'MAPPING_PRODUCT_IDENTITY_MISSING'
  | 'MAPPING_PRODUCT_DUPLICATE'
  | 'MAPPING_UNIT_UNKNOWN'
  | 'MAPPING_UNIT_MISMATCH'
  | 'MAPPING_UNEXPECTED_ITEM';

export interface PriceCenterInternalItem {
  productId: number;
  canonicalCode: string;
  name: string;
  price: number;
  active: boolean;
  websitePublicActive: boolean;
}

export interface PriceCenterMapping {
  mappingVersion: string | null;
  status: PriceCenterMappingStatus;
}

export interface PriceCenterWebsiteItem {
  websiteItemId: string;
  priceLow: number | null;
  priceHigh: number | null;
  active: boolean;
  orderRequestedActive: boolean;
  reasonCode: string;
  image: string | null;
  imageStatus: string;
  adminUrl: string;
  syncedAt: string;
}

export interface PriceCenterItem {
  publicItemId: string;
  slug: string;
  nameJa: string;
  displayMode: 'highest' | 'reference' | 'range' | 'quote';
  unit: string;
  sortOrder: number;
  internal: PriceCenterInternalItem | null;
  mapping: PriceCenterMapping;
  website: PriceCenterWebsiteItem | null;
}

export interface PriceCenterView {
  syncStatus: PriceCenterSyncStatus;
  lastErrorCode: string | null;
  lastErrorSummary: string | null;
  mappingReady: boolean;
  mappingVersion: string | null;
  mappingReason: PriceCenterMappingStatus;
  items: PriceCenterItem[];
}

export interface PriceCenterPatchRequest {
  price: number;
  websitePublicActive: boolean;
}

export interface PriceCenterPatchResult {
  productId: number;
  price: number;
  internalPriceSaved: boolean;
  websitePublicActive: boolean;
  requestedWebsitePublicActive: boolean;
  websiteFlagApplied: boolean;
  blockedReason: string | null;
  syncStatus: PriceCenterSyncStatus;
}

/** 商品级价格中心 v3：日常操作不再依赖固定 18 项映射。 */
export interface ProductPriceCenterWebsiteStatus {
  websiteItemId: string | null;
  priceLow: number | null;
  priceHigh: number | null;
  active: boolean | null;
  orderRequestedActive: boolean | null;
  reasonCode: string | null;
  image: string | null;
  imageStatus: string | null;
  adminUrl: string | null;
  syncedAt: string | null;
}

export interface ProductPriceCenterItem {
  productId: number;
  canonicalCode: string;
  name: string;
  price: number;
  unit: string;
  category: string;
  internalActive: boolean;
  rowVersion: number;
  websitePublicActive: boolean;
  displayNameJa: string | null;
  websiteCategory: string | null;
  websiteSortOrder: number;
  /** V67: 展示方式（reference/highest/range/quote）。ローリング配備中の旧 backend は undefined */
  displayMode?: PriceCenterDisplayMode;
  /** V67: range のときだけ両方入る。それ以外は null */
  priceLow?: number | null;
  priceHigh?: number | null;
  websiteItemId: string | null;
  websitePriceLow: number | null;
  websitePriceHigh: number | null;
  websiteActive: boolean | null;
  websiteOrderRequestedActive: boolean | null;
  websiteReasonCode: string | null;
  /** V67: 官网回执が投影した展示方式（回执キャッシュ） */
  websiteDisplayMode?: string | null;
  /** V67: 商品級の逐品検証結果。PENDING=未検証（旧 backend は undefined） */
  projectionState?: 'PENDING' | 'MATCHED' | 'MISMATCH' | null;
  mismatchCode?: string | null;
  image: string | null;
  imageStatus: string | null;
  adminUrl: string | null;
  syncedAt: string | null;
}

export type PriceCenterDisplayMode = 'reference' | 'highest' | 'range' | 'quote';

export type ProductPriceCenterCutoverResult = 'MATCHED' | 'ADDED' | 'REMOVED' | 'INVALID';

export interface ProductPriceCenterCutoverRow {
  publicItemId: string | null;
  legacyNameJa: string | null;
  productId: number | null;
  canonicalCode: string | null;
  productName: string | null;
  result: ProductPriceCenterCutoverResult;
  mappingReason: PriceCenterMappingStatus | null;
}

export interface ProductPriceCenterCutoverComparison {
  mappingVersion: string | null;
  mappingReady: boolean;
  readyForApproval: boolean;
  legacyCount: number;
  newPublicCount: number;
  matchedCount: number;
  addedCount: number;
  removedCount: number;
  invalidCount: number;
  rows: ProductPriceCenterCutoverRow[];
}

export interface ProductPriceCenterView {
  syncStatus: PriceCenterSyncStatus;
  lastErrorCode: string | null;
  lastErrorSummary: string | null;
  /** 旧 backend とのローリング配備中は未取得でも日常操作を継続できる。 */
  cutover?: ProductPriceCenterCutoverComparison;
  items: ProductPriceCenterItem[];
}

export interface ProductPriceCenterPatchRequest {
  price: number;
  websitePublicActive: boolean;
  displayNameJa?: string | null;
  websiteCategory?: string | null;
  websiteSortOrder?: number | null;
  /**
   * V67: 省略（undefined）は「展示方式と区間を現値のまま保持」。
   * 送るときは三つ一体 — range なら priceLow/priceHigh 必須、他モードは null。
   */
  displayMode?: PriceCenterDisplayMode;
  priceLow?: number | null;
  priceHigh?: number | null;
}

export interface ProductPriceCenterPatchResult {
  productId: number;
  price: number;
  websitePublicActive: boolean;
  displayNameJa: string | null;
  websiteCategory: string | null;
  websiteSortOrder: number | null;
  syncStatus: PriceCenterSyncStatus;
}

export interface ProductPriceCenterPatchCommand {
  productId: number;
  expectedRowVersion: number;
  patch: ProductPriceCenterPatchRequest;
}

export interface ProductPriceCenterBatchPatchRequest {
  items: ProductPriceCenterPatchCommand[];
}

export interface ProductPriceCenterConflict {
  productId: number;
  expectedRowVersion: number;
  currentRowVersion: number;
}

export interface ProductPriceCenterBatchPatchResult {
  saved: ProductPriceCenterPatchResult[];
  conflicts: ProductPriceCenterConflict[];
  syncStatus: PriceCenterSyncStatus;
}

export interface ProductPriceCenterImportRow {
  canonicalCode: string;
  name: string;
  unit: string;
  internalActive: boolean;
  price: number;
  websitePublicActive: boolean;
  rowVersion: number;
}

export interface ProductPriceCenterImportChange {
  productId: number;
  canonicalCode: string;
  name: string;
  oldPrice: number;
  newPrice: number;
  oldWebsitePublicActive: boolean;
  newWebsitePublicActive: boolean;
}

export interface ProductPriceCenterImportPreview {
  expectedItemCount: number;
  changes: ProductPriceCenterImportChange[];
  rows?: ProductPriceCenterImportRow[];
}

export interface ProductPriceCenterImportSaveResult {
  preview: ProductPriceCenterImportPreview;
  save: ProductPriceCenterBatchPatchResult;
}

export interface ProductPriceCenterHistoryEntry {
  changedAt: string;
  action: string;
  oldPrice: number | null;
  newPrice: number | null;
  oldWebsitePublicActive: boolean | null;
  newWebsitePublicActive: boolean | null;
  actorName: string;
  outcome: string;
}

export interface ProductPriceCenterGlobalHistoryEntry extends ProductPriceCenterHistoryEntry {
  source: 'PRICE_CENTER' | 'PRICE_RELATION';
  productId: number;
  canonicalCode: string | null;
  name: string | null;
}

export interface ProductPriceRelation {
  dependentProductId: number;
  baseProductId: number;
  fixedDelta: number;
  updatedByName: string;
  updatedAt: string | null;
}

export interface ProductPriceRelationRequest {
  dependentProductId: number;
  baseProductId: number;
  fixedDelta: number;
}

export interface PriceCenterSyncResult {
  syncStatus: PriceCenterSyncStatus;
  trigger: 'MANUAL' | 'SINGLE_ITEM_RETRY';
}

/** 批4: 商品の官网向け実物写真（slot=1 単枚）と官网への送達状態 */
export interface ProductWebsiteImage {
  mime: string;
  imageBase64: string;
  pushState: 'PENDING' | 'SENT' | 'FAILED';
  lastPushError: string | null;
  createdByName: string | null;
  createdAt: string | null;
}

export interface ProductWebsiteImageSaveResult {
  productId: number;
  sha256: string;
  pushState: string;
}

export const priceCenterApi = {
  getItems: () => client.get<PriceCenterView>('/price-center/items'),
  patchItem: (productId: number, body: PriceCenterPatchRequest) =>
    client.patch<PriceCenterPatchResult>(`/price-center/items/${productId}`, body),
  getProductItems: () => client.get<ProductPriceCenterView>('/price-center/products'),
  getProductHistory: (productId: number) =>
    client.get<ProductPriceCenterHistoryEntry[]>(`/price-center/products/${productId}/history`),
  getProductHistoryGlobal: (params?: { source?: 'PRICE_CENTER' | 'PRICE_RELATION'; actorName?: string }) =>
    client.get<ProductPriceCenterGlobalHistoryEntry[]>('/price-center/history', { params }),
  getProductPriceRelations: () => client.get<ProductPriceRelation[]>('/price-center/product-price-relations'),
  saveProductPriceRelation: (body: ProductPriceRelationRequest) =>
    client.post<ProductPriceRelation>('/price-center/product-price-relations', body),
  deleteProductPriceRelation: (dependentProductId: number) =>
    client.delete(`/price-center/product-price-relations/${dependentProductId}`),
  patchProductItem: (productId: number, body: ProductPriceCenterPatchRequest) =>
    client.patch<ProductPriceCenterPatchResult>(`/price-center/products/${productId}`, body),
  patchProductItems: (body: ProductPriceCenterBatchPatchRequest) =>
    client.patch<ProductPriceCenterBatchPatchResult>('/price-center/products', body),
  previewProductImport: (body: { items: ProductPriceCenterImportRow[] }) =>
    client.post<ProductPriceCenterImportPreview>('/price-center/products/import/preview', body, { timeout: UPLOAD_API_TIMEOUT_MS }),
  saveProductImport: (body: { items: ProductPriceCenterImportRow[] }) =>
    client.post<ProductPriceCenterImportSaveResult>('/price-center/products/import', body, { timeout: UPLOAD_API_TIMEOUT_MS }),
  downloadProductImportTemplateXlsx: () =>
    client.get('/price-center/products/import/template.xlsx', { responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),
  previewProductImportXlsx: (file: File) => {
    const body = new FormData();
    body.append('file', file);
    return client.post<ProductPriceCenterImportPreview>('/price-center/products/import/xlsx/preview', body, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: UPLOAD_API_TIMEOUT_MS,
    });
  },
  saveProductImportXlsx: (file: File) => {
    const body = new FormData();
    body.append('file', file);
    return client.post<ProductPriceCenterImportSaveResult>('/price-center/products/import/xlsx', body, {
      headers: { 'Content-Type': 'multipart/form-data' },
      timeout: UPLOAD_API_TIMEOUT_MS,
    });
  },
  sync: () => client.post<PriceCenterSyncResult>('/price-center/sync', undefined, { timeout: LONG_API_TIMEOUT_MS }),
  getProductImage: (productId: number) =>
    client.get<ProductWebsiteImage>(`/price-center/products/${productId}/image`),
  saveProductImage: (productId: number, body: { mime: string; imageBase64: string }) =>
    client.put<ProductWebsiteImageSaveResult>(`/price-center/products/${productId}/image`, body, { timeout: UPLOAD_API_TIMEOUT_MS }),
  deleteProductImage: (productId: number) =>
    client.delete(`/price-center/products/${productId}/image`),
};
