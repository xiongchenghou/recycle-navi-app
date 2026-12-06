import client from './client';
import { LONG_API_TIMEOUT_MS, UPLOAD_API_TIMEOUT_MS } from './apiTimeouts';
import type {
  AutoCreatedProduct,
  Product,
  ProductCreateRequest,
  ProductUpdateWithReason,
  BatchPriceUpdateRequest,
  PriceHistory,
} from '../types';

/** 区分を確定する窓の 1 行。後端は ProductDTO を返すので autoCreated も載っている */
export type TaxMaterialUnconfirmedProduct = Product & { autoCreated?: boolean };

export interface ProductDeleteResult {
  /** 2026-10-22 から後端は DELETED しか返さない（使った商品は 409 で断る）。DEACTIVATED は旧版の後端向けに残す */
  outcome: 'DELETED' | 'DEACTIVATED';
  name?: string;
  /** 停用になった理由＝参照している記録の種類（label は後端が日本語で返す） */
  references?: { table: string; label: string }[];
}

/** 商品の統合（並入・大王 2026-11-16）。動く伝票と、統合できない理由（空なら統合できる） */
export interface ProductMergePreview {
  sourceId: number;
  sourceName: string;
  sourceCategory: string | null;
  targetId: number;
  targetName: string;
  targetCategory: string | null;
  slipCount: number;
  itemCount: number;
  inventoryCount: number;
  slips: {
    slipId: number;
    slipNo: number;
    transactionDate: string | null;
    status: string | null;
    lines: number;
    netWeight: number | null;
    unitPrice: number | null;
    amount: number | null;
  }[];
  blockers: string[];
}

export interface ProductMergeResult {
  mergeId: number;
  historyId: number | null;
  sourceName: string;
  targetName: string;
  slipCount: number;
  itemCount: number;
}

/** 統合の記録。変更記録の MERGE 行（historyId）に「元に戻す」を付けるために引く */
export interface ProductMergeRecord {
  id: number;
  sourceProductId: number;
  sourceName: string;
  targetProductId: number;
  targetName: string;
  slipCount: number;
  itemCount: number;
  historyId: number | null;
  mergedBy: string | null;
  mergedAt: string;
  restoredBy: string | null;
  restoredAt: string | null;
}

/** 価格表のまとめて保存の 1 格（裁定 155〔仮番〕）。expected は開表時の値（後端がロックしてから比べる） */
export interface PriceGridCell {
  productId: number;
  field: 'BUY' | 'SALE';
  expected: number | null;
  value: number | null;
}
export interface PriceGridConflict {
  productId: number;
  field: 'BUY' | 'SALE';
  current?: number | null;
  changedBy?: string | null;
  changedAt?: string | null;
}
export interface PriceGridResult {
  saved: number;
  conflicts?: PriceGridConflict[];
}

export const productApi = {
  getAll: () => client.get<Product[]>('/products'),
  getAllIncludeInactive: () => client.get<Product[]>('/products/all'),
  getById: (id: number) => client.get<Product>(`/products/${id}`),
  getCategories: () => client.get<string[]>('/products/categories'),
  getByCategory: (category: string) => client.get<Product[]>(`/products/category/${category}`),
  create: (data: ProductCreateRequest) => client.post<Product>('/products', data),
  /** 単品の更新。`changeReason` を添えると価格履歴の MANUAL 行に理由が残る */
  update: (id: number, data: ProductUpdateWithReason, operator?: string) =>
    client.put<Product>(`/products/${id}`, data, { params: operator ? { operator } : undefined }),
  /** 翻訳 CSV（name_ja,name_en,name_vi,name_zh）の一括取込。ADMIN 限定。空の欄だけ埋め、既にある値は上書きしない */
  importI18n: (csv: string) =>
    client.post<{ filled: number; skipped: number; notFound: number }>('/products/i18n-import', csv,
      { headers: { 'Content-Type': 'text/plain; charset=utf-8' }, transformRequest: [(d) => d], timeout: UPLOAD_API_TIMEOUT_MS }),
  /** 価格表のまとめて保存。他の人が先に変えた格は書かずに conflicts で返る（他の格は保存される） */
  savePriceGrid: (cells: PriceGridCell[]) => client.put<PriceGridResult>('/products/price-grid', { cells }, { timeout: LONG_API_TIMEOUT_MS }),
  batchUpdatePrices: (req: BatchPriceUpdateRequest) =>
    client.put<Product[]>('/products/batch-price', req, { timeout: LONG_API_TIMEOUT_MS }),
  deactivate: (id: number) => client.put(`/products/${id}/deactivate`),
  activate: (id: number) => client.put(`/products/${id}/activate`),
  /**
   * 伝票で一度も使っていない・どこからも参照されていない商品だけ消える（ADMIN）。
   * 使ったことがあれば 409 で断り、本文に「伝票 N 件…「停止」してください」（大王 2026-10-22・裁定②）
   */
  delete: (id: number) => client.delete<ProductDeleteResult>(`/products/${id}`),
  /** 統合の確認材料（ADMIN・何も書かない） */
  mergePreview: (id: number, targetId: number) =>
    client.get<ProductMergePreview>(`/products/${id}/merge-preview`, { params: { targetId } }),
  /** 使った伝票の明細・在庫の行を統合先へ付け替え、この商品を消す（ADMIN）。重量・単価・金額は動かない・紙は刷らない */
  mergeInto: (id: number, targetId: number) =>
    client.post<ProductMergeResult>(`/products/${id}/merge-into`, { targetId }),
  /** 最近の統合（ADMIN） */
  merges: (days = 90) => client.get<ProductMergeRecord[]>('/products/merges', { params: { days } }),
  /** 統合を元に戻す（ADMIN）。後から直された明細があれば 409 で伝票番号を挙げて断る */
  restoreMerge: (mergeId: number) =>
    client.post<{ mergeId: number; productId: number; productName: string; itemCount: number }>(`/products/merges/${mergeId}/restore`),
  /** 商品 id → その商品を使った伝票の件数（作廃・VBA 由来も数える）。0 件の商品は載らない */
  usageCounts: () => client.get<Record<string, number>>('/products/usage-counts'),
  batchMoveCategory: (productIds: number[], targetCategory: string, targetCategoryId: number | null) =>
    client.put('/products/batch-move', { productIds, targetCategory, targetCategoryId }),
  // reorder（PUT /products/reorder）のラッパーはここに在ったが、呼び出し元が 1 つも無かった。
  // 商品の並べ替えは伝票入力の ProductSelector にしかなく、そちらは localStorage に書くだけで
  // この API を叩かない。後端の端点は残してあるが、いま客がいない。
  getPriceHistory: (id: number, limit = 30) =>
    client.get<PriceHistory[]>(`/products/${id}/price-history`, { params: { limit } }),
  /**
   * 期間で切った 1 商品の全履歴（JST の日付・両端を含む・件数の上限なし）。片方だけでも可。
   * 調価履歴（2026-11-20）は期初を出すため from を 1970-01-01 にして全部取り、期間は画面で切る
   */
  getPriceHistoryBetween: (id: number, from?: string, to?: string) =>
    client.get<PriceHistory[]>(`/products/${id}/price-history`, { params: { from, to } }),
  /** 全商品・全種類の変更を期間で（調価履歴ページ・新しい順・件数の上限なし） */
  getProductChangesBetween: (from?: string, to?: string) =>
    client.get<PriceHistory[]>('/products/change-history', { params: { from, to }, timeout: LONG_API_TIMEOUT_MS }),
  getRecentPriceChanges: (days = 7) =>
    client.get<PriceHistory[]>('/products/price-history/recent', { params: { days } }),
  /** All product audit events; price-only reads and printed reports retain their scope. */
  getRecentProductChanges: (days = 7) =>
    client.get<PriceHistory[]>('/products/change-history/recent', { params: { days } }),

  // ========== 改価リスト（工場の価格看板の書き替え用） ==========

  /** 本日の改価が何件あるか。0 件なら画面は印刷ボタンを出さない */
  getPriceChangeReportSummary: () =>
    client.get<{ date: string; changeCount: number }>('/products/price-change-report/summary'),
  /** 本日の改価リスト PDF（blob → printPdfBlob で印刷する）。0 件なら 404 */
  getPriceChangeReportPdf: () =>
    client.get<Blob>('/products/price-change-report/pdf', { responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),

  // ========== 品目マスタ整備（F4） ==========

  /** 伝票入力時の打ち間違いで自動作成された疑いのある商品 */
  getAutoCreated: () => client.get<AutoCreatedProduct[]>('/products/auto-created'),
  /** 税務材質区分が未確認の品目（裁定 207・ADMIN）。区分の確定は update */
  getTaxMaterialUnconfirmed: () => client.get<TaxMaterialUnconfirmedProduct[]>('/products/tax-material-unconfirmed'),

  /**
   * 自動作成フラグを解除（正しい商品として確定）— ADMIN 限定。
   * patch に名称・分類・単価・ダスト率を載せると<b>直しながら確定</b>する
   * （直してから改めて確定を押しに戻る、という二度手間を無くすため）。
   * 空の patch は「そのままで正しい」という従来どおりの確定。
   */
  confirmAutoCreated: (id: number, patch: Record<string, unknown> = {}) =>
    client.post(`/products/${id}/confirm`, patch),
};
