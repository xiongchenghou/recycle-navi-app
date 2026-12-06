import client from './client';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';
import type {
  TaxReportStatus,
  TaxReportPreflightResult,
  TaxReportBackfillResult,
  TaxReportGenerateRequest,
  TaxReportGenerateResponse,
  TaxReportFileType,
  TaxReportMailDraft,
  TaxReportRecipientSettings,
  TaxReportHistoryEntry,
  TaxReportReviewResponse,
  TaxReportReviewFileRows,
  TaxReportReviewFileType,
  TaxReportReviewConfirmation,
  TaxReportVersionedAttachmentRequest,
  TaxReportMailSendResponse,
  ExpenseOpeningRow,
  ExpenseOpeningPreview,
} from '../types';

/** 税理士報告センター API（ADMIN 限定） */
export const taxReportApi = {
  /** 対象月のステータス + データ状況 */
  getStatus: (year: number, month: number) =>
    client.get<TaxReportStatus>(`/tax-reports/${year}/${month}/status`),

  /** 事前チェック実行 */
  runPreflight: (year: number, month: number) =>
    client.post<TaxReportPreflightResult>(`/tax-reports/${year}/${month}/preflight`, null, { timeout: LONG_API_TIMEOUT_MS }),

  /**
   * 預検12の実行体: 派生出荷の補完。dryRun=true は対象の列挙のみ（書き込みゼロ）。
   * 実行時は `expectedSlipIds`（dryRun で人が見た伝票 ID）を添える —
   * 後端が引き直した対象集合と食い違えば 409 になり、1 件も書かれない。
   */
  backfillShipments: (year: number, month: number, dryRun: boolean, expectedSlipIds?: number[]) =>
    client.post<TaxReportBackfillResult>(
      `/tax-reports/${year}/${month}/backfill-shipments`,
      expectedSlipIds ? { expectedSlipIds } : null,
      { params: { dryRun }, timeout: LONG_API_TIMEOUT_MS }),

  /** 提出用5ファイル生成（送付後は修正版 — correctionReason 必須。WARNING 続行は force:true） */
  generate: (year: number, month: number, data: TaxReportGenerateRequest = {}) =>
    client.post<TaxReportGenerateResponse>(`/tax-reports/${year}/${month}/generate`, data, { timeout: LONG_API_TIMEOUT_MS }),

  /** ファイルダウンロード（blob）。version 省略 → 最新版 */
  downloadFile: (year: number, month: number, fileType: TaxReportFileType, version?: number) =>
    client.get(`/tax-reports/${year}/${month}/files/${fileType}`, {
      params: version != null ? { version } : undefined,
      responseType: 'blob',
      timeout: LONG_API_TIMEOUT_MS,
    }),

  /** 凍結 CSV/ZIP を対象にした指定版レビュー */
  getReview: (year: number, month: number, version: number) =>
    client.get<TaxReportReviewResponse>(`/tax-reports/${year}/${month}/review`, { params: { version }, timeout: LONG_API_TIMEOUT_MS }),

  /** 凍結 CSV の業務行（検索・ページング済み） */
  getReviewFileRows: (year: number, month: number, fileType: TaxReportReviewFileType,
                      version: number, page = 0, size = 50, q = '') =>
    client.get<TaxReportReviewFileRows>(`/tax-reports/${year}/${month}/review/files/${fileType}`, {
      params: { version, page, size, q }, timeout: LONG_API_TIMEOUT_MS,
    }),

  /** 画面が取得した ZIP digest と指定版を原子的に確認済みにする */
  confirmReview: (year: number, month: number, data: TaxReportVersionedAttachmentRequest) =>
    client.post<TaxReportReviewConfirmation>(`/tax-reports/${year}/${month}/review-confirmations`, data),

  /** 指定した確認済み版を送付済みにする（通常送付の障害時だけの手動フォールバック） */
  markSent: (year: number, month: number, data: TaxReportVersionedAttachmentRequest) =>
    client.post<{ sentAt: string }>(`/tax-reports/${year}/${month}/mark-sent`, data),

  /** to を指定すればテスト送付、指定しなければ設定済みの正式宛先へ送付 */
  sendMail: (year: number, month: number, data: TaxReportVersionedAttachmentRequest) =>
    client.post<TaxReportMailSendResponse>(`/tax-reports/${year}/${month}/send-mail`, data, { timeout: LONG_API_TIMEOUT_MS }),

  /** メール下書き取得 */
  getMailDraft: (year: number, month: number, version?: number, attachmentSha256?: string) =>
    client.get<TaxReportMailDraft>(`/tax-reports/${year}/${month}/mail-draft`, {
      params: version != null && attachmentSha256 ? { version, attachmentSha256 } : undefined,
    }),

  /** 一般通知とは独立した税理士提出資料の正式宛先 */
  getTaxReportRecipient: () =>
    client.get<TaxReportRecipientSettings>('/notification-settings/tax-report-recipient'),

  /** 税理士提出資料の正式宛先だけを保存する */
  saveTaxReportRecipient: (data: TaxReportRecipientSettings) =>
    client.put<TaxReportRecipientSettings>('/notification-settings/tax-report-recipient', data),

  /** 経費一覧の繰越の起点（いま効いている行。無ければ 204＝data が空） */
  getExpenseOpening: () => client.get<ExpenseOpeningRow | ''>('/tax-reports/expense-opening'),

  /** 起点を保存（新しい行を足す。上書きも削除もしない・マイナス可・整数円） */
  saveExpenseOpening: (data: { asOfDate: string; amount: number; note?: string }) =>
    client.put<ExpenseOpeningRow>('/tax-reports/expense-opening', data),

  /** 起点の変更履歴（新しい順） */
  getExpenseOpeningHistory: () => client.get<ExpenseOpeningRow[]>('/tax-reports/expense-opening/history'),

  /** 保存前プレビュー（何も書かない）: この起点を入れたら {year}年{month}月分の繰越はいくつか */
  previewExpenseOpening: (year: number, month: number, asOfDate: string, amount: number) =>
    client.get<ExpenseOpeningPreview>(`/tax-reports/${year}/${month}/expense-opening/preview`, { params: { asOfDate, amount } }),

  /** 生成履歴（新しい順） */
  getHistory: (limit = 24) =>
    client.get<TaxReportHistoryEntry[]>('/tax-reports/history', { params: { limit } }),
};
