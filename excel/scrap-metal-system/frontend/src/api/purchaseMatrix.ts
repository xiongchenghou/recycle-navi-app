import client from './client';
import type {
  PurchaseMatrixResponse,
  PurchaseMatrixBreakdownRow,
  PurchaseMatrixCoverage,
  PurchaseMatrixCellSlip,
  PurchaseMatrixGranularity,
  PurchaseMatrixMisfiledWarning,
  PurchaseMatrixSupplierRow,
} from '../types';

/**
 * 仕入記録（設計 §B）。データ源は出納帳そのもの — 出納帳の行を外す/補記入するだけで
 * ここの数字も自動的に変わる（`utils/cashLedgerRowAction.ts` の操作と同じ API を土台にしている）。
 */
export const purchaseMatrixApi = {
  getMatrix: (dateFrom: string, dateTo: string, granularity: PurchaseMatrixGranularity) =>
    client.get<PurchaseMatrixResponse>('/purchase-matrix', { params: { dateFrom, dateTo, granularity } }),
  getBreakdown: (dateFrom: string, dateTo: string) =>
    client.get<PurchaseMatrixBreakdownRow[]>('/purchase-matrix/breakdown', { params: { dateFrom, dateTo } }),
  getCoverage: (dateFrom: string, dateTo: string) =>
    client.get<PurchaseMatrixCoverage>('/purchase-matrix/coverage', { params: { dateFrom, dateTo } }),
  getCellSlips: (dateFrom: string, dateTo: string, productName: string) =>
    client.get<PurchaseMatrixCellSlip[]>('/purchase-matrix/cell', { params: { dateFrom, dateTo, productName } }),
  /**
   * 二重計上の疑い。判定は出納帳側と同じ(後端が `CashManagementService.getLedgerMisfiled` を借りている)。
   * ⚠️ 出納帳の同種端点は JWT のみだが、こちらは ADMIN 限定 —— 権限の非対称は意図的
   */
  getMisfiled: (dateFrom: string, dateTo: string) =>
    client.get<PurchaseMatrixMisfiledWarning>('/purchase-matrix/misfiled', { params: { dateFrom, dateTo } }),
  /** 仕入先別(誰にいくら払ったか)。金額降順 */
  getSuppliers: (dateFrom: string, dateTo: string) =>
    client.get<PurchaseMatrixSupplierRow[]>('/purchase-matrix/suppliers', { params: { dateFrom, dateTo } }),
};
