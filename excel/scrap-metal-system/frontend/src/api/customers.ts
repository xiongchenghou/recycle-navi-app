import type { DataStatusParams } from '../utils/customerDataStatus';
import client from './client';
import { LONG_API_TIMEOUT_MS, UPLOAD_API_TIMEOUT_MS } from './apiTimeouts';
import type { CustomerSortKey, CustomerSortDirection } from '../utils/customerSort';
import type {
  Customer,
  CustomerContact,
  CustomerContactUpsertRequest,
  CustomerDeclaredFillResult,
  CustomerDetail,
  CustomerHistoryResponse,
  CustomerMergePreview,
  CustomerMergeRequest,
  CustomerMergeResult,
  CustomerListIdThumb,
  CustomerPhotoThumb,
  CustomerTransactionsResponse,
  CustomerUpsertRequest,
  PageResult,
} from '../types';

/** 車番ごとの以前の車牌詳細の整套（後端 PlateSuggestionService.PlateCombo）。主档だけに在れば uses=0・lastUsed なし */
export interface PlateCombo {
  region: string;
  plateClass: string;
  kana: string;
  uses: number;
  lastUsed?: string | null;
}

export interface AdvancedSearchParams {
  /** 全期間の住所未入力（page付きadvanced検索専用）。 */
  addressMissing?: boolean;
  /** addressMissing=true の内、サーバーの通知と同じ過去365日の取引がある顧客。 */
  addressMissingRecent?: boolean;
  /** 顧客に明示保存された仕入側の既定支払方法。 */
  defaultPaymentMethod?: 'CASH' | 'MONTHLY' | 'TRANSFER';
  plateNo?: string;
  name?: string;
  region?: string;
  plateClass?: string;
  plateKana?: string;
  dateFrom?: string;
  dateTo?: string;
  /** 取引区分ビュー（F8-B2）: true=売り先のみ / false=仕入先のみ / 未指定=全件 */
  isSalesPartner?: boolean;
  /** 読み取り専用: 作廃でない販売伝票が 1 枚でもある（売り先の実態。フラグが無い常連を警告しないために使う） */
  hasSales?: boolean;
  /**
   * 「見分けがつかない客」だけを出す。同じ車号に他の人が居て手がかりが 1 つも無い客。
   * ⚠️ 実装は前からあったのに宣言だけ抜けていて、呼び出し側が `params as any` で
   * 押し込んでいた。型で通したので、次に足す人が同じ抜け方をしない。
   */
  hardToTell?: boolean;
  /**
   * 本人確認書類のコピー有無で絞る。
   * false = 未コピーだけ（法定の控えが欠けている客を洗い出す母集団）/
   * true = コピー済みだけ / 未指定 = 全件。
   */
  idDocumentCopied?: boolean;
}

export interface CustomerSearchPageParams extends AdvancedSearchParams, DataStatusParams {
  /** 資料の状態 4 項の人数も返させる（顧客管理の一覧だけ。他の画面は付けない＝重くしない） */
  statusCounts?: boolean;
  page?: number;
  size?: number;
  sortBy?: CustomerSortKey;
  sortDir?: CustomerSortDirection;
}

export type CustomerBatchAction = 'HIDE' | 'UNHIDE' | 'DELETE';
export type CustomerBatchOutcome = 'DONE' | 'WOULD_DO' | 'UNCHANGED' | 'BLOCKED' | 'NOT_FOUND' | 'FAILED';
/** BLOCKED の理由。隠す: CORPORATE だけ（削除は止めない・大王 2026-11-02「不能让我无法删除」） */
export type CustomerBatchBlockReason = 'CORPORATE';
/** 削除の注意（止めない・この順で返る）。消える物を確かめてもらうため */
export type CustomerDeleteWarning = 'ID_RETENTION' | 'VISIT_VERIFICATION' | 'OUTSTANDING' | 'INVOICES';

export interface CustomerBatchItem {
  id: number;
  name?: string | null;
  plateNo?: string | null;
  outcome: CustomerBatchOutcome;
  reason?: CustomerBatchBlockReason | null;
  message?: string | null;
  slips?: number | null;
  invoices?: number | null;
  idImages?: number | null;
  /** 削除の下見・実行で、消せるが注意する事柄（空＝注意なし） */
  warnings?: CustomerDeleteWarning[] | null;
}

export interface CustomerBatchResult {
  action: CustomerBatchAction;
  dryRun: boolean;
  results: CustomerBatchItem[];
  counts: Partial<Record<CustomerBatchOutcome, number>>;
}

export interface CustomerPlateDetailsUpdateRequest {
  expectedPlateRegion: string;
  expectedPlateClass: string;
  expectedPlateKana: string;
  /** undefined = keep the current master value; empty string = explicitly clear it. */
  plateRegion?: string;
  plateClass?: string;
  plateKana?: string;
  /**
   * この書き込みを運んで来た受付（「受け取る」の書き戻しだけが付ける）。付いていれば、その受付が
   * 証件で確かめた人と違う顧客へは後端が 409 {@code COUNTER_IDENTITY_MISMATCH} で断る（2026-09-25 E2E ①）
   */
  counterSessionId?: string;
}

/**
 * 検索は人が画面の前で待っている経路。既定の axios は timeout=0（無期限）なので、
 * 後端が応答を返さないまま黙っていると**回転だけが永遠に続く**（失敗の表示にも
 * 「もう一度」の釦にも辿り着けない）。切って失敗として見せるほうが操作できる。
 */
const SEARCH_TIMEOUT_MS = 8000;

export const customerApi = {
  getAll: () => client.get<Customer[]>('/customers'),
  getById: (id: number) => client.get<Customer>(`/customers/${id}`),

  /**
   * 後方互換: q パラメータで名前あいまい検索（ページング対応）。
   * slipCandidates は開単の名前検索だけが付ける —— 後端が証件画像の無い個人を外す（裁定 107）。
   */
  search: (q: string, page = 0, size = 50, signal?: AbortSignal, slipCandidates = false) => {
    const params: Record<string, string | number | boolean> = slipCandidates
      ? { q, page, size, slipCandidates: true }
      : { q, page, size };
    return client.get<{ data: Customer[]; totalCount: number }>('/customers/search', { params, timeout: SEARCH_TIMEOUT_MS, signal });
  },

  /**
   * 登録番号で既存客を探す（新しい会社を作る前の重複確認・BOARD #98 ⑤）。探すだけ —— 使うかは操作員が選ぶ。
   * 合併済み・テストの客は返らない。同じ番号＝同じ会社であって同じ車号ではない。
   */
  /** 開単の同名確認（裁定 227〔仮番〕）。1.5 秒で諦めて保存を止めない */
  findSameName: (name: string) =>
    client.get<Customer[]>('/customers/same-name', { params: { name }, timeout: 1500 }),

  findByInvoiceRegistration: (registration: string) =>
    client.get<Customer[]>('/customers/by-invoice-registration', { params: { registration }, timeout: SEARCH_TIMEOUT_MS }),

  /**
   * 名前だけの区分推定（開単の「個人／法人／その他」の既定・大王 2026-10-14）。判定は後端 `CustomerCategoryResolver` の 1 か所。
   * 何も保存しない。失敗しても開単は止めない（呼び出し側が今の選択のまま進める）。
   */
  guessCategory: (name: string) =>
    client.get<{ category: 'CORPORATE' | 'SOLE_PROPRIETOR' | 'INDIVIDUAL'; basis: string; certain: boolean }>(
      '/customers/category-guess', { params: { name }, timeout: SEARCH_TIMEOUT_MS }),

  /** 高級組み合わせ検索（車号完全一致 + 名前あいまい + 地域 + 時間範囲） */
  advancedSearch: (params: AdvancedSearchParams) =>
    client.get<Customer[]>('/customers/search', { params }),

  /** 全件一覧（分页版） */
  getAllPaged: (page = 1, size = 20, sortBy?: CustomerSortKey, sortDir?: CustomerSortDirection) =>
    client.get<PageResult<Customer>>('/customers', { params: { page, size, sortBy, sortDir } }),

  /** 高級検索（分页版） */
  advancedSearchPaged: (params: CustomerSearchPageParams) =>
    client.get<PageResult<Customer>>('/customers/search', { params }),

  /** 車号完全一致検索 */
  searchByPlateNo: (plateNo: string) =>
    client.get<Customer[]>('/customers/by-plate', { params: { plateNo } }),

  /**
   * 車号完全一致検索（別名）。slipCandidates は開単の候補一覧だけが付ける —— 証件画像の無い個人を後端が外す
   * （裁定 107）。控えの照合・作成競合の回復は付けない（全員を引く）。
   */
  searchByPlateExact: (plateNo: string, signal?: AbortSignal, slipCandidates = false) =>
    client.get<Customer[]>('/customers/by-plate-exact', {
      params: slipCandidates ? { plateNo, slipCandidates: true } : { plateNo },
      timeout: SEARCH_TIMEOUT_MS, signal,
    }),

  /** 車号前方一致検索（F8/P3-5 — 4桁未満の入力で候補を出す。上位20件） */
  searchByPlatePrefix: (plateNo: string, signal?: AbortSignal) =>
    client.get<Customer[]>('/customers/by-plate-prefix', { params: { plateNo }, timeout: SEARCH_TIMEOUT_MS, signal }),

  /**
   * 売り先（買い手）一覧（F8-B1 — 販売伝票のクイック選択用）。
   * 数十件しか無いのでページングなし。最近取引した順。
   */
  listSalesPartners: () => client.get<Customer[]>('/customers/sales-partners'),

  /** 全地域リスト（業務区分） */
  getRegions: () => client.get<string[]>('/customers/regions'),

  /** ナンバープレート地域名リスト */
  getPlateRegions: () => client.get<string[]>('/customers/plate-regions'),
  /** 車牌の「よく使う」（BOARD #45）: その客 → 店全体の「最近よく使う」順（最多 18／20）。出す数と穴埋めは画面側 `rankPlateSuggestions` */
  getPlateSuggestions: (customerId?: number | null) =>
    client.get<{ classes?: string[]; regions?: string[] }>('/customers/plate-suggestions',
      { params: customerId != null ? { customerId } : {} }),

  /** 同じ車番で以前登記した車牌詳細の整套（地域＋分類番号＋かな・使った枚数の多い順・最多 4）。押して初めて欄に入る */
  getPlateCombos: (plateNo: string) =>
    client.get<PlateCombo[]>('/customers/plate-combos', { params: { plateNo } }),

  /** その地域で店全体がよく使う分類番号（分類番号の札に青い点を付けるだけ・並びは変えない） */
  getPlateRegionClasses: (region: string) =>
    client.get<string[]>('/customers/plate-region-classes', { params: { region } }),

  /** 顧客詳細（基本情報 + 統計 + 月別推移 + 品目構成） */
  getDetail: (id: number) =>
    client.get<CustomerDetail>(`/customers/${id}/detail`),

  /** 顧客の取引履歴（ページング） */
  getTransactions: (id: number, page = 0, size = 50) =>
    client.get<CustomerTransactionsResponse>(`/customers/${id}/transactions`, {
      params: { page, size },
    }),

  /** 支払条件 3 項目は paymentTermsUpdate: true を含む時のみ後端が書き込む（CustomerUpsertRequest 参照） */
  create: (data: CustomerUpsertRequest) => client.post<Customer>('/customers', data),
  update: (id: number, data: CustomerUpsertRequest) => client.put<Customer>(`/customers/${id}`, data),
  /** Q-29: その客の最近の伝票の車号（新しい順・最大 5 つ）。档案の車号が空の客を名前で選んだときの車号枠の補完用（読むだけ） */
  recentPlates: (id: number) => client.get<string[]>(`/customers/${id}/recent-plates`),
  updatePlateDetails: (id: number, data: CustomerPlateDetailsUpdateRequest) =>
    client.patch<Customer>(`/customers/${id}/plate-details`, data),
  /**
   * 受付で客が申告した連絡先を、主档の<b>空欄だけ</b>へ埋める（便6）。
   *
   * <p>⚠️ {@link update} と違って<b>クリアできない</b>。渡さなかった項目・空文字は
   * 「申告なし」で、既存値には触らない。既に値が入っている項目は
   * {@code kept} に載って返る（画面が人に見せるため）。</p>
   *
   * <p>🔴 {@code counterSessionId} はどの受付の申告かを名乗る。その受付が証件で確かめた人と
   * 違う顧客へ埋めようとすると、後端が 409 {@code COUNTER_IDENTITY_MISMATCH} で断る（2026-09-25 E2E ①）。</p>
   */
  fillDeclaredFields: (id: number, data: { address?: string; phone?: string; occupation?: string; counterSessionId?: string }) =>
    client.patch<CustomerDeclaredFillResult>(`/customers/${id}/declared-fields`, data),
  /**
   * 「この会社の支払は月結／現金」の判断を一度だけ記録する（Q-20261008-18 修訂）。档案の既定支払方法を直し、判断済みの記録（customer_events）を残す。
   * expected は画面が見ていた档案の値（未設定は null）。違えば 409 PAYMENT_METHOD_CHANGED。
   */
  setDefaultPaymentMethod: (id: number, data: { method: 'CASH' | 'MONTHLY'; expected: string | null }) =>
    client.patch<{ changed: boolean; method: string }>(`/customers/${id}/default-payment-method`, data),
  delete: (id: number) => client.delete(`/customers/${id}`),
  /**
   * 一括の「隠す／戻す／削除」（ADMIN）。1 人ずつ結果が返る。dryRun は何も書かず「やったらどうなるか」だけ。
   * 後端 `CustomerBatchActionService` の契約の写し（改めるときは両方）。
   */
  batchAction: (action: CustomerBatchAction, ids: number[], dryRun: boolean) =>
    client.post<CustomerBatchResult>('/customers/batch-actions', { action, ids, dryRun }, { timeout: 120_000 }),
  /** 隠した（休眠）顧客の一覧。q＝名前／車号の部分一致 */
  listHidden: (page = 1, size = 20, q?: string) =>
    client.get<PageResult<Customer>>('/customers/dormant', { params: { page, size, q: q || undefined } }),
  updatePhoto: (id: number, photo: string | null) =>
    client.put(`/customers/${id}/photo`, { photo }, { timeout: UPLOAD_API_TIMEOUT_MS }),
  /**
   * 一覧用に顧客の顔写真のサムネを疎らに取る（写真を持つ顧客の分だけ返る）。
   *
   * <p>⚠️ <b>一覧の伝票 DTO には写真を載せていない。</b> 800px の JPEG を base64 で
   * 持つ列で 1 枚 120〜200KB あり、1 ページ最大 100 行なので載せられない。
   * V73 の `slipApi.photoThumbs` と同じ作法 —— 「在る」と分かった顧客だけ問い合わせる。</p>
   */
  photoThumbs: (customerIds: number[]) =>
    client.get<CustomerPhotoThumb[]>('/customers/photo-thumbs', {
      params: { ids: customerIds.join(',') },
    }),
  /**
   * 顧客一覧の「証明書」列の小図（長辺 160px の JPEG）をまとめて引く（大王 2026-10-25 客户页改版 ②）。
   *
   * <p><b>証明書の表（テストでない写し）を持つ顧客だけ</b>が返る（疎ら・判定は後端の 108 と同じ式）。
   * 上限 100 件 ＝ 最大ページサイズ。1 回の取得につき後端が<b>まとめて 1 行</b>の閲覧監査
   * （CUSTOMER_THUMB_VIEW）を書く —— 同じ頁を何度も引き直さないこと（`useCustomerIdThumbs` の控えが防ぐ）。</p>
   */
  idThumbs: (customerIds: number[], signal?: AbortSignal) =>
    client.get<CustomerListIdThumb[]>('/customers/id-thumbs', {
      params: { ids: customerIds.join(',') },
      signal,
    }),
  listContacts: (id: number, signal?: AbortSignal) => client.get<CustomerContact[]>(`/customers/${id}/contacts`, { signal }),
  createContact: (id: number, data: CustomerContactUpsertRequest) =>
    client.post<CustomerContact>(`/customers/${id}/contacts`, data),
  /** `clear` = 空にして保存したフリガナ・生年月日。渡さない項目は後端が今の値を保つ */
  updateContact: (id: number, contactId: number, data: CustomerContactUpsertRequest,
    clear: readonly ('furigana' | 'birthDate')[] = []) =>
    client.put<CustomerContact>(`/customers/${id}/contacts/${contactId}`, data,
      clear.length ? { params: { clear: clear.join(',') } } : undefined),
  deleteContact: (id: number, contactId: number) =>
    client.delete(`/customers/${id}/contacts/${contactId}`),
  /** 「もう来ない」で収起（true）／戻す（false）。誰がいつは後端が監査に残す */
  setContactHidden: (id: number, contactId: number, hidden: boolean) =>
    client.put<CustomerContact>(`/customers/${id}/contacts/${contactId}/hidden`, { hidden }),
  /** sourceId の人を targetId へ合併する。両方に値がある欄は picks で TARGET / SOURCE を選ぶ */
  mergeContacts: (id: number, targetId: number, body: { sourceId: number; picks: Record<string, 'TARGET' | 'SOURCE'> }) =>
    client.post<CustomerContact>(`/customers/${id}/contacts/${targetId}/merge`, body),
  bulkImport: (data: Partial<Customer>[]) =>
    client.post<{ imported: number; total: number; skipped: number }>('/customers/import', data, { timeout: LONG_API_TIMEOUT_MS }),

  // ========== 顧客統合（F4） ==========

  /** 統合プレビュー（targetId = 統合先、sourceId = 統合元） */
  mergePreview: (targetId: number, sourceId: number) =>
    client.get<CustomerMergePreview>(`/customers/${targetId}/merge-preview`, {
      params: { sourceId }, timeout: LONG_API_TIMEOUT_MS,
    }),

  /** 統合実行（取り消し不可）。統合元のデータが統合先へ移る */
  merge: (targetId: number, data: CustomerMergeRequest) =>
    client.post<CustomerMergeResult>(`/customers/${targetId}/merge`, data, { timeout: LONG_API_TIMEOUT_MS }),

  /**
   * この客の取引を<b>ぜんぶ</b>（2026-09-01 の履歴アーカイブより前も含む）。
   *
   * <p>`getTransactions` は現行の伝票だけをページで返すもので、別物。
   * こちらは移行前（source='ARCHIVE'）と現行を 1 本に束ねて返すので、
   * 常連客が「初回」に見えない。</p>
   *
   * @param params.includeVoid 作廃も含めて受け取るか（画面側で隠せる）
   * @param params.cap 返す上限。超えたら応答の `truncated` が true
   */
  getHistory: (id: number, params?: CustomerHistoryParams) =>
    client.get<CustomerHistoryResponse>(`/customers/${id}/history`, { params }),
};

export interface CustomerHistoryParams {
  /** YYYY-MM-DD */
  from?: string;
  /** YYYY-MM-DD */
  to?: string;
  includeVoid?: boolean;
  cap?: number;
}
