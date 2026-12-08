import client from './client';
import type { SalesPeriodParams } from './salesRecords';

/**
 * Excel「売鉄記録」表との照合（裁定 307〔仮番〕）。後端 ExcelSaleLedgerController / ExcelSaleLedgerService.screen の写し。
 * 旧い後端・Jackson の non_null で欠ける欄があるので、配列以外は全部任意として読む。
 */

/** 組の Excel の 1 行（受け入れた版） */
export interface ExcelRowView {
  workbookId: string;
  clientId: string;
  version: number;
  excelRow?: number | null;
  productName?: string | null;
  netWeight?: number | null;
  unitPriceExTax?: number | null;
  amount?: number | null;
  amountHandEdited?: boolean;
  /** ACTIVE / SUSPECT_DELETED */
  state?: string | null;
  /** 届いたが受け入れていない版の理由（CONTENT_MISMATCH / IDENTITY_CHANGED） */
  pendingReason?: string | null;
  pending?: { productName?: string | null; netWeight?: number | null; unitPriceExTax?: number | null; companyName?: string | null; date?: string | null } | null;
  duplicate?: boolean;
}

/** 日 × 買主（Excel の会社名）の 1 組 */
export interface ExcelGroupView {
  date: string;
  companyName?: string | null;
  companyKey: string;
  buyerId?: number | null;
  buyerName?: string | null;
  /** MATCHED / WEIGHT_DIFF / WEIGHT_UNKNOWN / NO_SLIP / EXCEL_ONLY_PRODUCT / SYSTEM_ONLY_PRODUCT / BUYER_UNKNOWN / SUSPECT */
  status?: string | null;
  /** 自動で設定しなかった理由（null＝設定できる・設定済み） */
  blockedReason?: string | null;
  /** 人が選ぶもの: BUYER_UNKNOWN / REVIEW / SUSPECT_DELETED / DUPLICATE / HAND_DIFF */
  needs: string[];
  excelNetTotal?: number | null;
  slipNetTotal?: number | null;
  weightDiffKg?: number | null;
  unknownWeightRows?: number;
  amountDiffRows?: number;
  excelOnly: string[];
  systemOnly: string[];
  rows: ExcelRowView[];
  slipIds: number[];
  appliedAt?: string | null;
  appliedBy?: string | null;
  /** APPLIED / ALREADY_EQUAL / KEEP_MANUAL */
  appliedKind?: string | null;
}

export interface ExcelPendingCopy {
  snapshotId: string;
  workbookName?: string | null;
  knownPath?: string | null;
  path?: string | null;
  deviceId?: string | null;
  receivedAt?: string | null;
  receivedBy?: string | null;
}

export interface ExcelLedgerScreen {
  lastReceived?: { workbookName?: string | null; deviceId?: string | null; at: string; by?: string | null } | null;
  groups: ExcelGroupView[];
  /** 帳簿の起点から今日までの、人が選ぶものが在る組（期間に関係なく） */
  reviewGroups?: ExcelGroupView[];
  pendingCopies: ExcelPendingCopy[];
  reviewCount: number;
  ledgerStart?: string;
}

export interface ExcelRowRef { workbookId: string; clientId: string }

export const excelSaleLedgerApi = {
  screen: (params: SalesPeriodParams) =>
    client.get<ExcelLedgerScreen>('/sales-records/inspection/excel', { params }),
  /** Excel の会社名をこの買主に結ぶ（以後は自動で分かる・買主は作らない） */
  pairBuyer: (companyName: string, customerId: number) =>
    client.put<Record<string, unknown>>('/sales-records/inspection/excel/aliases', { companyName, customerId }),
  acceptReview: (rows: ExcelRowRef[]) =>
    client.post<{ accepted: number }>('/sales-records/inspection/excel/review/accept', { rows }),
  removeFromSlip: (row: ExcelRowRef) =>
    client.post<void>('/sales-records/inspection/excel/deleted/remove', row),
  dismissDeleted: (row: ExcelRowRef) =>
    client.post<void>('/sales-records/inspection/excel/deleted/dismiss', row),
  /** 2 つの本に同じ行: この本の行を数えない */
  ignoreCopy: (row: ExcelRowRef) =>
    client.post<void>('/sales-records/inspection/excel/duplicate/ignore', row),
  choose: (date: string, customerId: number, choice: 'EXCEL' | 'MANUAL') =>
    client.post<void>('/sales-records/inspection/excel/choose', { date, customerId, choice }),
  resolveCopy: (snapshotId: string, accept: boolean) =>
    client.post<unknown>(`/sales-records/inspection/excel/copies/${encodeURIComponent(snapshotId)}`, { accept }),
};
