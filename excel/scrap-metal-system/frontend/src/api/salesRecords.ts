import client from './client';
import { LONG_API_TIMEOUT_MS, UPLOAD_API_TIMEOUT_MS } from './apiTimeouts';
import type { PriceTaxMode, QuantityBreakdown, UnitAverage, ExcludedAmounts } from '../types';

export interface SalesTaxBasisGroup {
  taxBasis: 'EXCLUSIVE' | 'INCLUSIVE';
  unitAverages: UnitAverage[];
  excludedAmounts: ExcludedAmounts;
}

/** Optional for an older API response; absence is not evidence of kg or a tax basis. */
export interface SalesQuantityAnalysis {
  quantityBreakdown?: QuantityBreakdown;
  taxBasisGroups?: SalesTaxBasisGroup[];
}

/** 明細1行 = 1品目。列名は Excel の「売鉄記録」シートに対応 */
export interface SalesRecordRow {
  slipId: number;
  slipNo: number | null;
  transactionDate: string;
  customerId: number | null;
  customerName: string | null;
  lineNo: number | null;
  productName: string | null;
  category: string | null;
  grossWeight: number | null;
  emptyWeight: number | null;
  dustRate: number | null;
  dustDeduction: number | null;
  weightDeduction: number | null;
  netWeight: number | null;
  unitPrice: number | null;
  priceTaxMode?: PriceTaxMode | null;
  /** Original item snapshot; do not infer it from today's product master. */
  recordedUnit?: string | null;
  amount: number | null;
  /** その伝票の税率(%)。null = V25 以前の内税伝票（単価は税込。÷1.1 の逆算はしない） */
  taxRate: number | null;
  /** false = 伝票区分は仕入だが、買い手判定で売りとして拾った歴史行 */
  explicitSale: boolean;
}

export interface SalesRecordSummary extends SalesQuantityAnalysis {
  slipCount: number;
  totalInclTax: number;
  taxAmount: number;
  totalExclTax: number;
  netWeight: number;
  /** うち買い手判定で救済した歴史伝票 */
  rescuedCount: number;
}

export interface SalesByCustomer extends SalesQuantityAnalysis {
  customerId: number | null;
  customerName: string | null;
  slipCount: number;
  totalInclTax: number;
  netWeight: number;
  lastDate: string | null;
}

export interface SalesByProduct extends SalesQuantityAnalysis {
  productName: string | null;
  category: string | null;
  lineCount: number;
  netWeight: number;
  lineAmount: number;
  avgUnitPrice: number | null;
  /** true = この品目に旧内税(税込単価)と外税(税抜単価)が混ざっている */
  mixedTax: boolean;
}

export interface SalesMonthlyPoint extends SalesQuantityAnalysis {
  year: number;
  month: number;
  fiscalIndex: number;
  slipCount: number;
  totalInclTax: number;
  netWeight: number;
}

export interface SalesWarnings {
  misclassified: {
    slipId: number;
    slipNo: number | null;
    transactionDate: string;
    customerName: string | null;
    totalAmount: number;
  }[];
  misclassifiedAmount: number;
  unlinkedSaleCount: number;
  /** 判定の境界。この日以降は伝票の取引区分が権威 */
  epoch: string;
}

export interface SalesRecordPage {
  list: SalesRecordRow[];
  total: number;
  page: number;
  size: number;
  totalPages: number;
}

/** 期間パラメータ: fiscalYear（年度）または year+month（単月） */
export interface SalesPeriodParams {
  fiscalYear?: number;
  year?: number;
  month?: number;
}

export const salesRecordApi = {
  list: (params: SalesPeriodParams & {
    customerId?: number; productName?: string; page?: number; size?: number;
  }) => client.get<SalesRecordPage>('/sales-records', { params }),

  summary: (params: SalesPeriodParams) =>
    client.get<SalesRecordSummary>('/sales-records/summary', { params }),

  byCustomer: (params: SalesPeriodParams) =>
    client.get<SalesByCustomer[]>('/sales-records/by-customer', { params }),

  byProduct: (params: SalesPeriodParams) =>
    client.get<SalesByProduct[]>('/sales-records/by-product', { params }),

  monthly: (fiscalYear: number) =>
    client.get<SalesMonthlyPoint[]>('/sales-records/monthly', { params: { fiscalYear } }),

  warnings: (params: SalesPeriodParams) =>
    client.get<SalesWarnings>('/sales-records/warnings', { params }),
};

// ===== 売鉄記録の検収訂正（裁定 258〔仮番〕・ADMIN） =====

/** 伝票の明細 1 行（後端 SlipItem の JSON そのまま。金額・正味は後端が計算した値） */
export interface InspectionItem {
  id: number | null;
  lineNo: number | null;
  productId: number | null;
  productName: string | null;
  grossWeight: number | null;
  emptyWeight: number | null;
  dustRate: number | null;
  dustDeduction: number | null;
  weightDeduction: number | null;
  netWeight: number | null;
  unitPrice: number | null;
  priceTaxMode?: PriceTaxMode | null;
  amount: number | null;
  unit?: string | null;
  /** 「うち」の行なら元の行の行番号（1 始まり） */
  splitOfLineNo?: number | null;
}

/** 直せない理由。null＝直せる */
export type InspectionLock = 'LEGACY' | 'INVOICED' | 'RECEIVED' | null;

export interface InspectionSlip {
  slipId: number;
  slipNo: number | null;
  transactionDate: string;
  customerId: number | null;
  customerName: string | null;
  plateNo: string | null;
  status: string | null;
  version: number | null;
  taxRate: number | null;
  taxAmount: number | null;
  totalAmount: number | null;
  /** false＝まだ売上に入れていない売り */
  inSales: boolean;
  /** true＝判定の境界より前の、買い手名義の仕入（直せない） */
  legacy: boolean;
  lock: InspectionLock;
  checkedAt: string | null;
  checkedBy: string | null;
  /** 初めて直す前の当社の計量（JSON 文字列）。無ければ null */
  baselineJson: string | null;
  items: InspectionItem[];
  /** 売掛金（売上に入れた売りの派生出荷）。まだ立っていなければ null（第 2 便・入金） */
  receivable?: InspectionReceivable | null;
  /**
   * この伝票の月はもう税理士資料を作ってある（第 3 便 B）。無い＝注意なし（作っていない月・作った後の日時の伝票）。
   * acked＝その版の後に「分かった、直す」を押してある／touched＝その版の後に売上記録の中身を変えた
   */
  taxNotice?: { acked: boolean; touched: boolean } | null;
}

/** その月の最新の税理士資料（作った版と時刻。時刻は JST の壁時計） */
export interface InspectionTaxReport {
  yearMonth: string;
  version: number;
  generatedAt: string;
}

/** 入金予定日の出どころ: 人が変えた／買主の締め・支払日／翌月末（仮）／伝票日＋30 日（仮）／それ以外（請求ルールなど） */
export type DueBasis = 'MANUAL' | 'TERMS' | 'NEXT_MONTH_END' | 'PLUS_30' | 'OTHER';

/** 入金 1 回のうち、この伝票へ充てた分 */
export interface InspectionPayment {
  paymentId: number;
  paymentDate: string;
  method: string | null;
  /** この伝票へ充てた額 */
  allocated: number;
  /** 入金 1 回の総額 */
  amount: number;
  /** 入金 1 回のうち、どの出荷にも充てていない分（古い後端は返さない） */
  unapplied?: number;
  /** この伝票の残りを振込手数料として締めた額（裁定 261③・V210。通帳の金ではないので allocated とは別。古い後端は返さない） */
  fee?: number;
  operatorName: string | null;
  notes: string | null;
}

export interface InspectionReceivable {
  shipmentId: number;
  shipmentNo: string | null;
  total: number;
  paid: number;
  dueDate: string | null;
  /** 入金予定日の出どころ。NEXT_MONTH_END・PLUS_30＝系統が仮に置いた日（古い後端は返さない） */
  dueBasis?: DueBasis | null;
  status: string | null;
  invoiced: boolean;
  payments: InspectionPayment[];
}

/** 買主の締め日・支払日（両方入っているか両方空） */
export interface InspectionBuyerTerms {
  customerId: number;
  closingDay: number | null;
  paymentDay: number | null;
}

/** 支払条件を一表で揃える窓の 1 行（線主 11-20・第 4 便③）。並びは後端（最近売った順） */
export interface BuyerTermsRow {
  customerId: number;
  customerName: string;
  closingDay: number | null;
  paymentDay: number | null;
  /** 売り先の印（顧客管理） */
  salesPartner: boolean;
  /** この 1 年で最後に売った日（yyyy-MM-dd）。売っていなければ null */
  lastSaleDate: string | null;
  /** この 1 年の売り伝票数 */
  saleSlips: number;
  /** 条件で入金予定日が決まる売掛金（11/1 から・入金も請求書も無く人が期日を直していない）の件数と額 */
  redrawCount: number;
  redrawTotal: number;
}

export interface InspectionStatement {
  date: string;
  customerId: number;
  total: number;
  updatedAt: string;
  updatedBy: string | null;
}

export interface InspectionSheet {
  slips: InspectionSlip[];
  statements: InspectionStatement[];
  buyers?: InspectionBuyerTerms[];
  /** 「仕切待ち」に数え始める日（これより前の未照合は「旧・未照合」）。yyyy-MM-dd */
  ledgerStart?: string;
  /** 生きている仕切書の原本と伝票の結び（一覧の印）。旧い後端は持たない＝分からない（「無い」と読まない） */
  originalLinks?: SaleOriginalLink[];
  /** 月（yyyy-MM）→ その月の最新の税理士資料。作っていない月は載らない。旧い後端は持たない */
  taxReports?: Record<string, InspectionTaxReport>;
}
/** 仕切書の原本 1 枚（FAX の走査・写真・PDF）。保存したら変えられず消せない。取り下げたものも残る */
export interface SaleOriginal {
  id: number;
  fileName?: string | null;
  mime: string;
  byteSize: number;
  sha256: string;
  thumbMime?: string | null;
  thumbBase64?: string | null;
  createdAt: string;
  createdBy?: string | null;
  /** 差し替えで入った原本が指す、取り下げた旧い原本 */
  replacesId?: number | null;
  retiredAt?: string | null;
  retiredBy?: string | null;
  retireReason?: string | null;
}
export interface SaleOriginalLink { originalId: number; slipId: number }
export interface SaleOriginalUpload { fileName: string; mime: string; base64: string; thumbMime?: string; thumbBase64?: string }

export type PaymentMethodCode = 'BANK_TRANSFER' | 'CASH' | 'CHECK' | 'OFFSET';

/** PUT の 1 行。金額・正味・税は送らない（後端が計算する） */
export interface SaleCorrectionLine {
  itemId: number | null;
  productId: number | null;
  productName: string;
  grossWeight: number;
  emptyWeight: number;
  dustRate: number;
  ownDeduction: number;
  unitPrice: number;
  priceTaxMode: PriceTaxMode;
  /** 「うち」の行なら元の行の位置（この配列の 1 始まり） */
  splitOf: number | null;
}

/** PUT の応答（SlipDTO の要る所だけ） */
export interface CorrectedSlip {
  id: number;
  version: number | null;
  totalAmount: number | null;
  taxAmount: number | null;
  items: InspectionItem[];
}

/** 直した 1 か所（後端 SaleCorrectionDiff.Change）。line は同じ品名が 2 行以上あるときだけ */
export interface HistoryChange {
  kind: 'removed' | 'added' | 'split' | 'rename' | 'gross' | 'empty' | 'dust' | 'deduction' | 'price' | 'taxMode';
  name: string;
  line?: number | null;
  from?: number | null;
  to?: number | null;
  kg?: number | null;
  fromName?: string | null;
  parent?: string | null;
  /** taxMode のときだけ: 変えた後の単価の税区分 */
  mode?: 'INCL' | 'EXCL' | null;
}

/** 「配分を直す」の充て先 1 つ（伝票ごと・後端 SalesInspectionService.Share）。fee は 0 なら来ない */
export interface ReallocShare {
  slipId: number | null;
  slipNo: number | null;
  date: string | null;
  shipmentId: number;
  amount: number;
  fee?: number;
}

/** 配分を直す窓が開く時に読む、入金 1 本の今の充て方（後端 reallocationOf） */
export interface ReallocInfo {
  paymentId: number;
  customerId: number;
  amount: number;
  paymentDate: string | null;
  method: string | null;
  current: ReallocShare[];
  /** 開いた時の充て方の印（送るときに付ける。開いた後に誰かが直していれば後端が断る） */
  token: string;
  /** 直せない理由（どこで何を先に取り消すか）。直せれば null */
  blocked: string | null;
}

/** 経緯に出す「配分を直した」1 回分（監査 SALE_PAYMENT_REALLOC の new_data） */
export interface HistoryRealloc {
  paymentId?: number | null;
  amount?: number | null;
  paymentDate?: string | null;
  method?: string | null;
  before: ReallocShare[];
  after: ReallocShare[];
}

/** 仕切の経緯 1 件（後端 SaleRecordHistoryService）。at は JST の壁時計 */
export type HistoryEvent =
  | { kind: 'audit'; at: string | null; action: string; slipId: number; slipNo: number | null; by?: string | null; /** SALE_PAYMENT_FEE の額（監査の new_data から・入金を取り消した後も残る） */ fee?: number | null;
      /** SALE_PAYMENT_REALLOC の前と後（1 回の直しは 1 件に畳んである） */ realloc?: HistoryRealloc | null }
  | { kind: 'correct'; at: string | null; slipId: number; slipNo: number | null; by?: string | null; saves: number; known: boolean; changes: HistoryChange[] }
  | { kind: 'taxReport'; at: string | null; yearMonth: string; version: number; by?: string | null }
  /** 仕切書の合計（上書きなので最後に入れた 1 回だけ） */
  | { kind: 'statement'; at: string | null; total: number; by?: string | null }
  /** 仕切書の原本を取り込んだ（続けて入れた分は 1 件・count 枚） */
  | { kind: 'original'; at: string | null; count: number; by?: string | null }
  /** 原本を取り下げた（replaced＝新しい原本へ差し替えた） */
  | { kind: 'originalRetired'; at: string | null; reason?: string | null; replaced?: boolean; by?: string | null }
  /** 売上明細書の版を出した（確定した数字で初めて刷った時だけ。刷り直し・未確定の紙は残らない） */
  | { kind: 'document'; at: string | null; version: number; by?: string | null };

/** 売上明細書の版 1 つ（後端 SaleStatementDocumentService.Meta）。createdAt は JST の壁時計 */
export interface SaleDocumentMeta {
  id: number;
  version: number;
  date: string;
  customerName: string;
  totalAmount: number;
  createdAt: string;
  createdBy?: string | null;
}
/** confirmed＝いま刷れば版が付く／currentId＝いまの数字と同じ中身の版（無ければ、刷ると次の版になる） */
export interface SaleDocumentList { documents: SaleDocumentMeta[]; confirmed: boolean; currentId?: number | null }
export type SaleDocumentAudience = 'BUYER' | 'INTERNAL';

/** 検索の口へ渡す引数（読み方は前端 utils/saleLedgerSearch.ts の 1 か所。後端は構造化した値だけを受ける） */
export interface InspectionSearchParams {
  amountLo?: number;
  amountHi?: number;
  slipNo?: number;
  plate?: string;
  text?: string;
  /** 探す範囲: 画面で選んでいる買主・品目（後端が上限で切る前に当てる） */
  customerId?: number;
  productName?: string;
}
/** 検索の結果: 表と同じ形（当たった組を丸ごと・全期間・新しい順）＋ 当たった組の数と、上限で切ったか */
export interface InspectionSearchResult extends InspectionSheet {
  hitGroups?: number;
  truncated?: boolean;
}

export const salesInspectionApi = {
  history: (slipIds: number[]) =>
    client.get<{ events: HistoryEvent[] }>('/sales-records/inspection/history', { params: { slipIds: slipIds.join(',') } }),
  /** 仕切の原本の一覧（取り下げたものも）と、生きている原本の結び */
  originals: (slipIds: number[]) =>
    client.get<{ originals: SaleOriginal[]; links?: SaleOriginalLink[] }>('/sales-records/inspection/originals', { params: { slipIds: slipIds.join(',') } }),
  /** 原本 1 枚の中身（保存した時のバイトそのまま） */
  originalContent: (id: number) =>
    client.get<Blob>(`/sales-records/inspection/originals/${id}/content`, { responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),
  addOriginal: (body: { slipIds: number[]; file: SaleOriginalUpload }) =>
    client.post<SaleOriginal>('/sales-records/inspection/originals', body, { timeout: UPLOAD_API_TIMEOUT_MS }),
  /** 取り下げる（replacement があれば差し替え）。行は消えず理由と残る */
  retireOriginal: (id: number, body: { reason: string; replacement?: SaleOriginalUpload }) =>
    // 差し替え（新しい原本を載せる）は上送なので addOriginal と同じ上限。取り下げだけなら既定
    client.post<{ retired: number; replacement?: SaleOriginal | null }>(`/sales-records/inspection/originals/${id}/retire`, body,
      body.replacement ? { timeout: UPLOAD_API_TIMEOUT_MS } : undefined),
  /** 売上明細書: この仕切で出した版と、いま刷ると何になるか */
  documents: (slipIds: number[]) =>
    client.get<SaleDocumentList>('/sales-records/inspection/documents', { params: { slipIds: slipIds.join(',') } }),
  /** 売上明細書を作る（確定済みなら版を写す・未確定なら何も残さない）。返りは PDF */
  printDocument: (body: { slipIds: number[]; audience: SaleDocumentAudience }) =>
    client.post<Blob>('/sales-records/inspection/documents', body, { responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),
  /** 出した版を、出した時の数字のまま刷り直す（買主用） */
  documentPdf: (id: number) =>
    client.get<Blob>(`/sales-records/inspection/documents/${id}/pdf`, { responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),
  sheet: (params: SalesPeriodParams) =>
    client.get<InspectionSheet>('/sales-records/inspection', { params }),
  /** 金額・伝票番号・車番・品名で全期間を探す（読むだけ） */
  search: (params: InspectionSearchParams) =>
    client.get<InspectionSearchResult>('/sales-records/inspection/search', { params }),
  /** 「税理士資料を作った後だと分かった上で直す」を、その仕切の伝票へ残す（押した事実だけ。直すのは止めない） */
  taxAck: (slipIds: number[]) =>
    client.post<{ acked: number }>('/sales-records/inspection/tax-ack', { slipIds }),
  correct: (slipId: number, body: { version: number; items: SaleCorrectionLine[] }) =>
    client.put<CorrectedSlip>(`/sales-records/inspection/slips/${slipId}/items`, body),
  check: (slips: { slipId: number; version: number }[]) =>
    client.post<{ checked: number }>('/sales-records/inspection/checks', { slips }),
  uncheck: (slipId: number) =>
    client.delete<{ removed: boolean }>(`/sales-records/inspection/checks/${slipId}`),
  putStatement: (body: { date: string; customerId: number; total: number | null }) =>
    client.put<{ ok: boolean }>('/sales-records/inspection/statements', body),
  /** 入金を選んだ伝票へ、渡した順に充てる（足りなければ後ろが残る・超えたら 400）。
   *  requestKey: 入金の窓を開くたびに作る鍵。後端は同じ鍵で 1 本しか入金せず、再送には 1 回目の結果を返す（標签 2 枚・通信の再送） */
  recordPayment: (body: { customerId: number; slipIds: number[]; amount: number; paymentDate: string; method: PaymentMethodCode; notes?: string | null; requestKey?: string; /** 少なく入った差額を振込手数料として締める（261③・人が選んだ時だけ・1 組ずつ） */ fee?: number }) =>
    client.post<{ paymentId: number; allocations: { slipId: number; shipmentId: number; amount: number }[] }>('/sales-records/inspection/payments', body),
  /** 返事の届かなかった入金の請求が立ったかを確かめ、席を閉じる（届いていなければ、遅れて着いた元の請求は後端が断る） */
  settlePaymentRequest: (requestKey: string) =>
    client.post<{ recorded: boolean; paymentId?: number }>(`/sales-records/inspection/payments/requests/${encodeURIComponent(requestKey)}/settle`),
  /** 入金 1 本をまるごと取り消す（ほかの組に充てた分も）。充てていた伝票ごとに経過へ 1 行残る */
  voidPayment: (paymentId: number) =>
    client.post<{ paymentId: number; slipIds: number[] }>(`/sales-records/inspection/payments/${paymentId}/void`),
  /** 配分を直す窓を開く時: 入金 1 本の今の充て先・開いた時の印・直せない理由（ADMIN） */
  reallocation: (paymentId: number) =>
    client.get<ReallocInfo>(`/sales-records/inspection/payments/${paymentId}/reallocation`),
  /** 入金 1 本の充て先を、同じ買主の選んだ伝票へ並べた順に充て直す（日・額・方法は不変）。同じ充て方なら changed=false */
  reallocate: (paymentId: number, body: { slipIds: number[]; fee?: number; token: string }) =>
    client.post<{ paymentId: number; changed: boolean; before?: ReallocShare[]; after: ReallocShare[]; fee?: number }>(
      `/sales-records/inspection/payments/${paymentId}/reallocate`, body),
  /** 伝票の売掛金・直せない印・買主の条件だけ（訂正・入金の後に欄だけ差し替える。一覧を丸ごと読み直さない） */
  receivables: (slipIds: number[]) =>
    client.get<{ receivables: Record<string, InspectionReceivable | null>; locks: Record<string, InspectionLock>; buyers: InspectionBuyerTerms[] }>(
      '/sales-records/inspection/receivables', { params: { slipIds: slipIds.join(',') } }),
  buyerTerms: () => client.get<{ buyers: BuyerTermsRow[] }>('/sales-records/inspection/buyers'),
  putTerms: (customerId: number, body: { closingDay: number | null; paymentDay: number | null }) =>
    client.put<{ closingDay: number | null; paymentDay: number | null; redrawn: number }>(`/sales-records/inspection/buyers/${customerId}/terms`, body),
};
