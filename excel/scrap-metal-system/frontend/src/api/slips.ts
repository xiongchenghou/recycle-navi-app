import client from './client';
import { LONG_API_TIMEOUT_MS, UPLOAD_API_TIMEOUT_MS } from './apiTimeouts';
import { notifyOutboundWarning } from '../utils/slipOutboundWarning';
import type {
  Slip, CreateSlipRequest, SlipPrintData, PageResult,
  PrintResultRequest, PrintResultResponse,
  RecoverSlipRequest, RecoverSlipResult, SlipAuditLog,
  SlipPhoto, SlipPhotoMeta, SlipPhotoThumb, SlipIdThumb, SamePlateSlip,
} from '../types';
import type { HistoryConditions, SlipSearchSummary } from '../utils/historySearchBar';

export interface SlipAgentPrintJob {
  jobId: number | string;
  status: 'REQUESTED' | 'CLAIMED' | 'ACCEPTED' | 'FAILED' | 'EXPIRED';
  slipIds: number[];
  printError?: string;
  /** サーバーが決める待機/领取の有効期限。领取時には新しい期限で返る。 */
  expiresAt?: string;
}

export type AfterChangeMethod = 'CASH' | 'MONTHLY' | 'TRANSFER';

/** GET /slips/{id}/after-change（裁定 266）。正本は後端 SlipService.afterChangePreview */
export interface SlipAfterChangePreview {
  slipId: number;
  slipNo: number;
  version?: number;
  slipType: 'PURCHASE' | 'SALE';
  /** CASH / MONTHLY / TRANSFER / PAY_LATER */
  paymentMethod: string;
  status: string;
  transactionDate: string | null;
  totalAmount: number;
  taxAmount: number;
  split: boolean;
  printed: boolean;
  saleConfirmed: boolean;
  /** 出納帳に入っている日（入っていなければ null） */
  ledgerDate?: string | null;
  /** 伝票の日が日結済みか */
  dayClosed: boolean;
  /** 出納帳の行の日が日結済みか */
  ledgerDayClosed: boolean;
  /** UNPAID / PAID / CANCELLED / null（買掛金が無い） */
  payableStatus?: string | null;
  /** 買掛金に本当の支払があるときの後端の文言（あれば支払方法・区分を替えられない） */
  paymentBlock?: string | null;
  /** 売掛金の止める理由: INVOICED（請求書あり）/ PAID（入金あり）/ null */
  receivableBlock?: 'INVOICED' | 'PAID' | null;
  /** 区分を逆にしたときの合計・税（税込/外税の口径の差） */
  otherTypeTotal?: number;
  otherTypeTax?: number;
}

export interface SlipAfterChangeResult {
  changed: boolean;
  slip?: Slip;
  payableWarning?: string | null;
  saleRecordMessage?: string | null;
}

export interface SlipCustomerReassignCandidate {
  id: number;
  name: string;
  plateNo?: string | null;
  lastTransactionAt?: string | null;
}

export interface SlipCustomerReassignContext {
  slipId: number;
  slipNo: number;
  version?: number;
  customerId?: number | null;
  customerName?: string | null;
  plateNo?: string | null;
  /** 今回の受付で証件を読んだ人（受付を使っていない伝票は無い） */
  visitorName?: string | null;
  visitorHasDocument?: boolean;
  sameNameCandidates?: SlipCustomerReassignCandidate[];
  /** 付け替えられない理由（後端の文言）。付け替えられるなら無い */
  blockedReason?: string | null;
}

export interface SlipCustomerReassignResult {
  slipId: number;
  fromCustomerId?: number | null;
  toCustomerId: number;
  documentAttached?: boolean;
  printSnapshotVersion?: number | null;
}

export const slipApi = {
  /** 代理へ渡しただけでは印刷済みにしない。紙の成功確認は従来の printResult が担う。 */
  requestAgentPrint: (id: number, body: { reprint: boolean; requestKey: string; expectedDetailsRevision?: string }) =>
    client.post<SlipAgentPrintJob>(`/slips/${id}/agent-print`, body),
  getAgentPrint: (id: number, jobId: number | string) =>
    client.get<SlipAgentPrintJob>(`/slips/${id}/agent-print/${encodeURIComponent(jobId)}`),
  getTodaySlips: () => client.get<Slip[]>('/slips/today'),
  /** 同じ車番で今日もう印刷した Web の伝票（外場タブの黄帯・大王 10-20）。新しい順 */
  printedToday: (plateNo: string) => client.get<SamePlateSlip[]>('/slips/printed-today', { params: { plateNo } }),
  /** 外場から来た車牌が系統（顧客档案・過去の伝票）に既に在るか（「外場新建」橙標）。外場の協議は通らない・PC だけ */
  fieldPlateKnown: (plate: { number: string; region: string; class: string; kana: string }) =>
    client.get<{ known: boolean }>('/field/plate-known', { params: plate }),
  getById: (id: number) => client.get<Slip>(`/slips/${id}`),
  getBySlipNo: (slipNo: number) => client.get<Slip>(`/slips/by-no/${slipNo}`),
  /**
   * 伝票番号で 1 件探す。<b>JWT で読める経路</b>（検索の番号範囲を 1 件に絞る）。
   * 🔴 {@link getBySlipNo}（/slips/by-no/）は<b>本番の Excel が使う VBA 共有鍵の通路</b>で、ログイン中の画面から叩くと 403 になる
   * （2026-10-06 実測）。画面からは使わない。見つからなければ null。
   */
  findByNo: async (slipNo: number): Promise<Slip | null> => {
    const { data } = await client.get<{ list?: Slip[] }>('/slips/search', {
      params: { slipNoFrom: slipNo, slipNoTo: slipNo, dateFrom: '2000-01-01', dateTo: '2099-12-31', page: 1, size: 1 },
    });
    return data.list?.find(s => s.slipNo === slipNo) ?? null;
  },
  getPrintData: (id: number) => client.get<SlipPrintData>(`/slips/${id}/print`),
  search: (params: { customerName?: string; plateNo?: string; dateFrom: string; dateTo: string }) =>
    client.get<Slip[]>('/slips/search', { params }),
  searchPaged: (params: {
    customerName?: string; plateNo?: string; operatorName?: string; status?: string;
    /**
     * PURCHASE / SALE。未指定は両方。
     * SUSPECT は疑似値で「顧客は売り先なのに伝票は仕入のまま」＝ Excel 由来の
     * 取りこぼし候補だけを返す（伝票に保存される値ではない）。
     */
    slipType?: string;
    /** 支払方法での絞り込み（CASH/MONTHLY/TRANSFER。未指定は全部。月末の月結対賬用 2026-09-01） */
    paymentMethod?: string;
    slipNoFrom?: number; slipNoTo?: number;
    /** 電話（数字だけ 10〜11 桁）。台帳・顧客の電話で探す */
    phone?: string;
    /** 伝票の合計金額。検索ボックスの ¥12,000 は下限＝上限で送る */
    amountMin?: number; amountMax?: number;
    /** Excel の仮番（完全一致・大小と前後の空白は無視） */
    provisionalNo?: string;
    /** 入力者の完全一致（operatorName は部分一致） */
    operator?: string;
    /** 本人確認の態（コンマ区切り） */
    idEvidence?: string;
    /** 「金額に数える伝票」だけ */
    counted?: boolean;
    itemName?: string;
    /** テストの伝票を除く */
    excludeTest?: boolean;
    dateFrom: string; dateTo: string; page: number; size: number;
    /**
     * 並び替え。**ページングがサーバ側なので、並び替えもサーバへ渡す** —
     * 取得後に画面で並べ替えると「切片の並び替え」になり、全期間の最大額が出ない。
     * 受け付ける値は後端 `SlipService.applySlipSortOrder` のホワイトリストのみで、
     * 未知値は既定（取引日時 降順）へ落ちる。
     */
    sortBy?: string; sortDir?: 'asc' | 'desc';
  }) => client.get<PageResult<Slip>>('/slips/search', { params }),
  /** 取引履歴の統計条。一覧と同じ条件で全部の結果を数える */
  searchSummary: (params: HistoryConditions & { dateFrom: string; dateTo: string }) =>
    client.get<SlipSearchSummary>('/slips/search/summary', { params }),
  /** その名前のお客様が登録されているか（0 件の画面の案内用） */
  customerKnown: (customerName: string) =>
    client.get<{ known: boolean }>('/slips/search/customer-known', { params: { customerName } }),
  checkDuplicate: (customerName: string, amount: number) =>
    client.get<{ isDuplicate: boolean }>('/slips/check-duplicate', {
      params: { customerName, amount },
    }),
  create: (data: CreateSlipRequest) => client.post<Slip>('/slips', data).then(notifyOutboundWarning),
  /**
   * 欠番の補完入力（ADMIN 限定）— Excel が失った伝票を<b>元の番号・元の取引日</b>で入れ直す。
   * 409: 番号が既に使用済み / 有効な予約が飛んでいる / RECYCLED_OR_MISSING（再利用予定の番号）。
   * 409 の文言は後端が理由を説明しているため、そのまま getApiErrorMessage で表示すること。
   */
  recover: (data: RecoverSlipRequest) =>
    client.post<RecoverSlipResult>('/slips/recover', data),
  update: (id: number, data: CreateSlipRequest) => client.put<Slip>(`/slips/${id}`, data).then(notifyOutboundWarning),
  /**
   * fieldWorkId: 外場の来場のタブなら、印刷と一緒に外場も印刷済みにする（戻し中の強制印刷でも閉じる・結果は fieldPrintMark）。
   * fieldSeen: そのとき PC が取り込んでいた外場の位置（V164・外場が「伝票に入っていない直し」だけを数える）
   */
  markPrinted: (id: number, paymentType?: string, fieldWorkId?: string, fieldSeen?: { epoch: number; seq: number } | null,
    timeoutMs?: number) =>
    client.patch<Slip>(`/slips/${id}/mark-printed`, null, {
      ...(timeoutMs ? { timeout: timeoutMs } : {}),
      params: {
        ...(paymentType ? { paymentType } : {}),
        ...(fieldWorkId ? { fieldWorkId } : {}),
        ...(fieldWorkId && fieldSeen ? { fieldSeenEpoch: fieldSeen.epoch, fieldSeenSeq: fieldSeen.seq } : {}),
      },
    }),
  cancelPrint: (id: number) => client.patch<Slip>(`/slips/${id}/cancel-print`),
  /** 一键訂正（大王 2026-12-20）: 記入済み・印刷済みを 1 手で SAVED へ（記入済みは出納帳から外す） */
  // version: 画面が持つ版（ずれていれば 409・古い明細に新しい版を付けない）。group: 続き伝票の束（1 つの取引で戻す）
  reopenForEdit: (id: number, version?: number, group?: { id: number; version?: number }[]) =>
    client.post<Slip>(`/slips/${id}/reopen-for-edit`, {
      ...(version != null ? { version } : {}),
      ...(group && group.length > 0 ? { group } : {}),
    }),
  /** unprintedOnly: 拆単を元へ戻すときの自動の作廃。紙が出た枚はサーバが 409 で断る */
  delete: (id: number, reason?: string, operator?: string, opts?: { unprintedOnly?: boolean }) =>
    client.delete(`/slips/${id}`, { data: { reason, operator, ...(opts?.unprintedOnly ? { unprintedOnly: 'true' } : {}) } }),

  /** 紙が出た伝票が無いか確かめる。あれば番号つきの 409 */
  assertUnprinted: (ids: number[]) => client.get('/slips/unprinted-check', { params: { ids: ids.join(',') } }),
  restore: (id: number) => client.patch<Slip>(`/slips/${id}/restore`).then(notifyOutboundWarning),
  permanentDelete: (id: number, operator?: string) =>
    client.delete(`/slips/${id}/permanent`, { data: { operator } }),
  batchVoid: (ids: number[], reason: string, operator: string) =>
    client.post('/slips/batch-void', { ids, reason, operator }, { timeout: LONG_API_TIMEOUT_MS }),
  batchDelete: (ids: number[], operator: string) =>
    client.delete('/slips/batch-delete', { data: { ids, operator }, timeout: LONG_API_TIMEOUT_MS }),
  /**
   * 取引区分の訂正（ADMIN 限定）。<b>明細金額から合計・消費税を再計算する。</b>
   * 状態・印刷日時は保持される。保存済みの印刷スナップショットは更新されない。
   *
   * Excel は買いと売りを区別できないため、同期された伝票は顧客マスタの売り先フラグからの
   * 推定でしか区分が入らない。その取りこぼしを人が直すための専用経路
   * （通常の更新は印刷済みを拒み、印刷取消を通すと伝票が全報表から消えるので使えない）。
   *
   * 409: 記帳済み / 作廃済み / 支払済みの買掛金あり / 消込済みの売掛金あり / 版数競合。
   * 文言は後端が理由を説明しているので getApiErrorMessage でそのまま出すこと。
   */
  /** お客様を付け替える（大王 2026-10-15 草稿 v2）: 画面を開くときの材料（今回の証件の方・同名の档案・止める理由） */
  getCustomerReassignContext: (id: number) =>
    client.get<SlipCustomerReassignContext>(`/slips/${id}/customer-reassign`),
  /** お客様を付け替える。金額・明細・状態は動かない。操作員は後端が JWT から取る */
  reassignCustomer: (id: number, targetCustomerId: number, version?: number) =>
    client.post<SlipCustomerReassignResult>(`/slips/${id}/customer-reassign`, { targetCustomerId, version }),
  correctSlipType: (id: number, slipType: 'PURCHASE' | 'SALE', version?: number, operator?: string) =>
    client.patch<Slip>(`/slips/${id}/slip-type`, { slipType, version, operator }).then(notifyOutboundWarning),
  /**
   * 出納帳に入ってしまった 1 枚を「売り」として扱い直す（ADMIN 限定、2026-08-22）。
   *
   * 出納帳から外す → 区分を売りへ → 売鉄記録へ計上、の 3 手を後端が 1 トランザクションで行う。
   * <b>前端から 3 回叩かないこと</b> — 途中で失敗すると「出納帳からは消えたが
   * 売掛金にも売鉄記録にも居ない」伝票が残る。
   *
   * 409: 版数競合 / 出納帳に記録が無い / 支払方法が月結・振込
   * （「後払いの約束」が黙って消えるのを防ぐ既存の規則）/ 消込済みの売掛金あり。
   * 文言は後端が理由を説明しているので getApiErrorMessage でそのまま出すこと。
   *
   * 成功しても `payableWarning` が入っていることがある（支払済みの買掛金は取り消されない）。
   * <b>握り潰さずに画面へ出すこと。</b>
   */
  reclassifyAsSale: (id: number, version?: number, operator?: string) =>
    client.post<{
      payableWarning: string | null;
      saleRecord: string;
      saleRecordMessage?: string;
      slipNo: number;
      version: number;
    }>(`/slips/${id}/reclassify-as-sale`, { version, operator }),
  /** 事後の訂正（裁定 266）: 画面を開くときの材料（今の支払方法・出納帳の日・日結・止める理由・区分を替えた後の額） */
  getAfterChangePreview: (id: number) =>
    client.get<SlipAfterChangePreview>(`/slips/${id}/after-change`),
  /**
   * 事後に支払方法を直す（裁定 266・全員可）。伝票の日付・時刻は動かさない。出納帳の行は伝票の日のまま、
   * 現金にすれば買掛金を取り消し、月結・振込にすれば買掛金を立てる。日結済みの日は「結算後の変更」に差が出る。
   * 409: 版数競合 / 作廃 / 買掛金に支払の記録あり（文言は後端のものをそのまま出す）
   */
  changePaymentMethod: (id: number, paymentMethod: AfterChangeMethod, version?: number) =>
    client.patch<SlipAfterChangeResult>(`/slips/${id}/payment-method`, { paymentMethod, version }),
  /**
   * 事後に買い↔売りを直す（裁定 266・全員可）。仕入→販売は現金へ揃えて売鉄記録へ、販売→仕入は売鉄記録から外して出納帳へ。
   * 409: 版数競合 / 分割伝票 / 請求書・入金のある売掛金 / 買掛金に支払の記録あり
   */
  changeSlipTypeAfter: (id: number, slipType: 'PURCHASE' | 'SALE', version?: number) =>
    client.patch<SlipAfterChangeResult>(`/slips/${id}/slip-type-after`, { slipType, version }).then(res => {
      if (res.data?.slip) notifyOutboundWarning({ data: res.data.slip });
      return res;
    }),
  /**
   * 取引区分の一括訂正（ADMIN 限定）。<b>全か無かではない</b> —
   * 1 枚ずつ成否を返すので、呼び出し側は必ず failed と results を見て画面に出すこと。
   */
  batchCorrectSlipType: (ids: number[], slipType: 'PURCHASE' | 'SALE', operator: string) =>
    client.post<{
      success: boolean;
      count: number;
      failed: number;
      results: { slipId: number; slipNo: number | null; ok: boolean; message: string | null }[];
    }>('/slips/batch-slip-type', { ids, slipType, operator }),
  downloadPdf: (id: number) =>
    client.get(`/slips/${id}/pdf`, { responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),
  /**
   * 前回売値の参照（品目ごとに最新の SALE 明細単価・税抜、VOID 除外）。
   * 販売伝票の選品で買入単価を出さないための代替参照（2026-09-01 大王裁定「卖货价格分开」）。
   */
  salePriceReferences: () =>
    client.get<{ productName: string; unitPrice: number; transactionDate: string }[]>(
      '/slips/sale-price-references'
    ),
  /** 印刷用 PDF 取得。reprint=false は印刷スナップショットを保存、true は最新スナップショットから再生成 */
  printPdf: (id: number, reprint = false) =>
    client.get(`/slips/${id}/print-pdf`, { params: { reprint }, responseType: 'blob', timeout: LONG_API_TIMEOUT_MS }),
  /** 伝票が法定台帳に凍結した証件（表）の写しの預かり id（顧客名の格の小図）。無ければ 204 */
  idIntake: (id: number) => client.get<{ intakeId?: number } | ''>(`/slips/${id}/id-intake`),
  /** 続き伝票の束を 1 つの PDF で（束でなければその 1 枚）。刷った伝票 id は X-Slip-Group-Ids（紙の順） */
  printPdfGroup: (id: number, reprint = false, timeoutMs?: number) =>
    client.get(`/slips/${id}/print-pdf-group`, { params: { reprint }, responseType: 'blob', ...(timeoutMs ? { timeout: timeoutMs } : {}) }),
  /** 印刷結果報告（FAILED はサーバー側で補打キューに登録される） */
  printResult: (id: number, data: PrintResultRequest) =>
    client.post<PrintResultResponse>(`/slips/${id}/print-result`, data),
  /**
   * 一括アクション実行。ledger は 'CREATED' 以外（既に記帳済み・条件外など）もあり得るため、
   * 呼び出し側は必ず戻り値を見ること。理由は ledgerWarning に入る。
   */
  executeActions: (id: number, actions: {
    print?: boolean; email?: boolean; line?: boolean; slack?: boolean;
    ledger?: boolean; saleRecord?: boolean; paymentType?: string;
  }) => client.post<{
    ledger?: string;
    ledgerWarning?: string;
    /** 記帳されなかった理由（SALE_NOT_ALLOWED / VOID_NOT_ALLOWED …）*/
    ledgerMessage?: string;
    /** 売鉄記録への記入結果（CREATED / ALREADY_CONFIRMED / NOT_SALE / VOID_NOT_ALLOWED）*/
    saleRecord?: string;
    saleRecordMessage?: string;
    /** 実行後の伝票バージョン（楽観ロック）。呼び出し側は必ずタブへ書き戻すこと */
    version?: number;
    [k: string]: unknown;
  }>(`/slips/${id}/execute-actions`, actions),

  /**
   * 売り伝票を売鉄記録・売掛金へ計上する（V48）。買い側の
   * `cashApi.confirmSlip`（出納帳へ記入）と対。
   *
   * <p>例外にせず status を返す設計なので、<b>200 でも記入されていないことがある</b>。
   * 呼び出し側は必ず status を見ること（CREATED 以外は message を画面に出す）。</p>
   */
  confirmSaleRecord: (id: number) => client.post<{
    status: 'CREATED' | 'ALREADY_CONFIRMED' | 'NOT_SALE' | 'VOID_NOT_ALLOWED' | 'NOT_FOUND';
    message?: string;
    slipNo?: number;
    version?: number;
  }>(`/slips/${id}/confirm-sale`),

  /** 計上を取り消す。入金消込済み・請求書発行済みなら 409（作廃と同じ門） */
  cancelSaleRecord: (id: number) => client.delete<{
    status: 'CANCELLED' | 'NOT_CONFIRMED' | 'NOT_FOUND';
    message?: string;
    slipNo?: number;
  }>(`/slips/${id}/confirm-sale`),
  getPendingCount: () => client.get<{ count: number }>('/slips/pending-count'),
  /** 伝票に起きたこと（作成・印刷・記帳・取消・作廃…）を古い順に */
  auditLogs: (id: number) => client.get<SlipAuditLog[]>(`/slips/${id}/audit-logs`),

  // ===== 伝票の写真（V73） =====

  /**
   * 一覧用の一括サムネ。**写真を持つ伝票の行だけ**返る（持たない伝票は現れない）。
   * 大半の伝票は写真を持たないので、実際の応答はほぼ空配列になる。
   * 後端の上限は 100 件 ＝ 最大ページサイズなので、1 ページぶんをそのまま渡してよい。
   */
  photoThumbs: (slipIds: number[]) =>
    client.get<SlipPhotoThumb[]>('/slips/photo-thumbs', {
      params: { slipIds: slipIds.join(',') },
    }),

  /**
   * 取引履歴の「証件」列の小図（長辺 160px の JPEG）をまとめて引く（2026-10-10 v8 草稿・R2）。
   *
   * <p><b>出せる小図のある伝票だけ</b>が返る（疎ら）。状態は後端が引き直すので、
   * こちらから状態は送らない。上限 100 件 ＝ 最大ページサイズ。
   * 1 回の取得につき後端が<b>まとめて 1 行</b>の閲覧監査（THUMB_VIEW）を書く ——
   * 同じ頁を何度も引き直さないこと（`useHistoryIdThumbs` の控えがそれを防ぐ）。</p>
   */
  idThumbs: (slipIds: number[], signal?: AbortSignal) =>
    client.get<SlipIdThumb[]>('/slips/id-thumbs', {
      params: { slipIds: slipIds.join(',') },
      signal,
    }),

  /** 詳細用のメタ一覧。バイトを含まないので何枚あっても軽い */
  listPhotos: (id: number) => client.get<SlipPhotoMeta[]>(`/slips/${id}/photos`),

  /** 拡大表示用に 1 枚だけ原図を引く（まとめて引くと 4MB になる） */
  getPhoto: (id: number, photoId: number) =>
    client.get<SlipPhoto>(`/slips/${id}/photos/${photoId}`),

  /**
   * 写真を 1 枚足す。原図とサムネの両方を前端で作って一度に送る
   * （後端に画像処理の依存を入れないため）。
   * 409 = 作廃済み or 4 枚に達している / 400 = 形式・サイズ。
   */
  addPhoto: (id: number, body: {
    mime: string; imageBase64: string; thumbMime: string; thumbBase64: string;
  }) => client.post<{ id: number; position: number; count: number }>(
    `/slips/${id}/photos`, body, { timeout: UPLOAD_API_TIMEOUT_MS }),

  /**
   * 写真を 1 枚消す。**ADMIN 限定** — 403 は権限、404 は既に消えている。
   * ⚠️ 呼び出し側は成功後に必ず `listPhotos` を引き直すこと。
   * 楽観更新だけで済ませると、後端の部分失敗を画面が隠す。
   */
  deletePhoto: (id: number, photoId: number) =>
    client.delete(`/slips/${id}/photos/${photoId}`),
};
