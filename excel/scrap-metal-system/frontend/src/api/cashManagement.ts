import client from './client';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';
import type {
  CashDeposit,
  CashLedgerEntry,
  CashExpense,
  ExpenseCategory,
  DailyCashCount,
  DailyCashSummary,
  LedgerProductSummaryRow,
  QuantityAnalysis,
  LedgerDailyTotalRow,
  LedgerMisfiledRow,
  LedgerUnconfirmedSalesPartnerRow
} from '../types';

/** 小口現金の月次帳簿（後端 getPettyCashMonth の形） */
export interface PettyCashEntry {
  date: string;
  kind: 'REFILL' | 'EXPENSE';
  amount: number;
  accountId: number | null;
  accountName: string | null;
  description: string | null;
  /** この行を含めた時点の残高（紙の小口帳の右端の列） */
  balance: number;
  sourceId: number;
  /** EXPENSE のみ。編集フォームはこれを使う — description は表示用の合成文字列
   *  （摘要優先）なので、名前照合で逆算するとカテゴリを取り違える */
  categoryId: number | null;
  categoryName: string | null;
  cashPayoutEventId?: number | null;
  cashReturnEventId?: number | null;
  cashFactImmutable?: boolean;
  /** EXPENSE のみ。領収書（票面）の発行日 YYYY-MM-DD。未入力は無い（Jackson non_null で省かれる）。付款日 date とは別物 */
  receiptDate?: string | null;
}

export interface PettyCashMonth {
  year: number;
  month: number;
  openingBalance: number;
  totalRefill: number;
  totalExpense: number;
  closingBalance: number;
  entries: PettyCashEntry[];
  /** 科目名 → 支出合計（未分類は「未分類」） */
  byAccount: Record<string, number>;
  /** 現金外の経費「支払手数料」（売りの入金で相手が差し引いた振込手数料・裁定 275）。残高・支出・科目別には入っていない注記。旧い後端は持たない */
  transferFees?: import('../utils/pettyTransferFees').PettyTransferFee[];
  totalTransferFee?: number;
}

/** 出納帳の 1 行が属する 1 回の取引（続き伝票・拆单）と、その行に載る印紙代（後端 CashSpentService.LedgerBundle） */
export interface LedgerBundle {
  ledgerId: number; slipId: number; paymentMethod: string; headSlipId: number;
  bundleSize: number; bundleTotal: number | string; stampDeduction: number | string;
}

export const cashApi = {
  /** 出納帳 CSV の「取引まとめ・取引の枚数・取引合計・印紙代」（大王 2026-10-12 草稿 8KscRGhP7uAtguVQ8jX5qw） */
  getLedgerBundles: (dateFrom: string, dateTo?: string) =>
    client.get<LedgerBundle[]>('/cash/ledger-bundles', { params: { dateFrom, ...(dateTo ? { dateTo } : {}) }, timeout: LONG_API_TIMEOUT_MS }),
  // ========== 入金管理 ==========
  getDeposits: (date: string, dateTo?: string) =>
    client.get<CashDeposit[]>('/cash/deposits', { params: { date, ...(dateTo ? { dateTo } : {}) } }),
  addDeposit: (data: {
    date: string; amount: number; depositType: string; operatorName: string; notes: string;
    /** 金種内訳（枚数）。送ると後端が内訳から合計を計算し直す（V23） */
    denominations?: Record<string, number> | null;
  }) => client.post<CashDeposit>('/cash/deposits', data),
  /**
   * 入金の訂正（監査付き・**権限を問わない**／大王の裁定 2026-09-02
   * 「谁都可以，直接没有什么权限不权限」）。金額を変えると金種内訳は破棄される。
   *
   * ⚠️ 後端の `@RequireRole("ADMIN")` は同便で外してある。ここを
   * 「ADMIN 限定の端点だ」と読んで前端側に門を足し戻さないこと
   * （後端は CashManagementControllerSecurityTest が止めるが、前端に守衛は無い）。
   */
  updateDeposit: (id: number, data: {
    date: string; amount: number; notes: string;
    /** 金種で直す（Q-20260926-16）。送ると後端が内訳から合計を計算し直し、内訳を捨てずに書き換える */
    denominations?: Record<string, number> | null;
  }) => client.put<CashDeposit>(`/cash/deposits/${id}`, data),
  /** 入金の削除（監査付き・権限を問わない／裁定 2026-09-02。理由は updateDeposit を参照） */
  deleteDeposit: (id: number, operator?: string) =>
    client.delete(`/cash/deposits/${id}`, { params: operator ? { operator } : {} }),

  // ========== 出納帳 ==========
  getLedgerEntries: (date: string, dateTo?: string) =>
    client.get<CashLedgerEntry[]>('/cash/ledger', { params: { date, ...(dateTo ? { dateTo } : {}) }, timeout: LONG_API_TIMEOUT_MS }),
  /**
   * 記帳。`warning` は「記帳は成立したが買掛金が計上されなかった」理由(顧客未登録など)。
   * 旧サーバーは entry を素で返すため、entry/warning とも optional で受ける。
   *
   * `confirmedAt` は任意 — 出納帳から外した行を撤销条で元に戻すときだけ渡す
   * （ISO文字列。省略時は後端が現在時刻を使う）。
   */
  confirmSlip: (slipId: number, confirmedAt?: string) =>
    client.post<{ entry?: CashLedgerEntry; warning?: string | null }>(
      '/cash/ledger/confirm', { slipId, ...(confirmedAt ? { confirmedAt } : {}) }),
  checkSlipConfirmed: (slipId: number) =>
    client.get<{ confirmed: boolean }>(`/cash/ledger/check/${slipId}`),
  /**
   * 記帳取消。`warning` は「記帳取消は成立したが買掛金は取消していない」理由
   * (一部支払済みなど)。旧サーバーは 204 で本体を返さないため optional で受ける。
   */
  cancelLedgerEntry: (id: number, reason: string) =>
    client.delete<{ warning?: string | null }>(`/cash/ledger/${id}`, { data: { reason } }),
  /** 記帳取消（伝票ID指定）。`warning` の意味は上と同じ。 */
  cancelLedgerBySlip: (slipId: number, reason: string) =>
    client.delete<{ warning?: string | null }>(`/cash/ledger/by-slip/${slipId}`, { data: { reason } }),

  // ========== 出納帳の統計区（Step7）。権限を問わない — 大王の裁定「不分人」 ==========
  /** 品目別集計（重量・金額・加重平均単価）。口径は出納帳そのもの（記入済みのみ） */
  getLedgerProductSummary: (dateFrom: string, dateTo: string) =>
    client.get<LedgerProductSummaryRow[]>('/cash/ledger/product-summary', { params: { dateFrom, dateTo } }),
  /** Recorded item quantities for all purchase ledger entries, including missing/unnamed details. */
  getLedgerQuantitySummary: (dateFrom: string, dateTo: string) =>
    client.get<QuantityAnalysis>('/cash/ledger/quantity-summary', { params: { dateFrom, dateTo } }),
  /**
   * 日別合計。毎日の推移・曜日別統計に使う軽量パス — `getLedgerEntries` の範囲版と違い
   * enrichLedgerSequences（通番・摘要の付加取得）を経由しないので、90日窓でも軽い。
   */
  getLedgerDailyTotals: (dateFrom: string, dateTo: string) =>
    client.get<LedgerDailyTotalRow[]>('/cash/ledger/daily-totals', { params: { dateFrom, dateTo } }),

  /**
   * 出納帳に居てはいけない/居るのが怪しい行（2026-08-22）。
   *
   * 一覧も理論残高も仕入だけを見るようになったので、外れた行はここでしか見えない。
   * 読みは権限を問わない（統計区と同じ「不分人」）— 直すのは ADMIN の
   * `slipApi.reclassifyAsSale`。
   */
  getLedgerMisfiled: (dateFrom: string, dateTo: string) =>
    client.get<LedgerMisfiledRow[]>('/cash/ledger/misfiled', { params: { dateFrom, dateTo } }),

  /**
   * 印刷済み・未記帳の仕入伝票（floor 日付はサーバー設定 app.cash.pending-floor-date が持つ —
   * 前端の '2026-04-01' 直書きを廃止した 2026-09-01 L-11）。
   * nonCashOnly=true で月結・振込だけに絞る（買掛金が立っていない債務の候補 = /payables の検査条用）。
   * 行の形は Slip のサブセット（selectPendingSlips がそのまま食える）。
   */
  getLedgerPending: (nonCashOnly = false) =>
    client.get<import('../types').Slip[]>('/cash/ledger/pending', { params: { nonCashOnly } }),

  /**
   * まだ出納帳に届いていない・届いたら {@link getLedgerMisfiled} と同じ形の事故になる伝票
   * を先出しする窓（2026-08-22）。日付パラメータは無い —— 出納帳の月選択と無関係に、
   * 現在時点の残骸を全部出す。読みは上と同じく「不分人」— 直すのは ADMIN の
   * `slipApi.correctSlipType`（既存の汎用エンドポイントをそのまま使う）。
   */
  getUnconfirmedSalesPartnerPurchases: () =>
    client.get<LedgerUnconfirmedSalesPartnerRow[]>('/cash/ledger/unconfirmed-sales-partner'),

  // ========== その他費用 ==========
  getExpenses: (date: string, dateTo?: string) =>
    client.get<CashExpense[]>('/cash/expenses', { params: { date, ...(dateTo ? { dateTo } : {}) } }),
  /**
   * 支出の記録。<b>accountId が本線</b>（正式科目を直接選ぶ）。
   * 渡すと後端が科目名を category_name へ写す — その文字が税理士 CSV の摘要列に出る。
   * categoryId/categoryName は旧クライアント互換のために残してある。
   */
  addExpense: (
    data: {
      date: string;
      categoryId?: number | null;
      categoryName?: string;
      accountId?: number | null;
      amount: number;
      description: string;
      /** 領収書日（任意・YYYY-MM-DD）。付款日 date とは別物。送らなければ未入力 */
      receiptDate?: string;
      /**
       * 🔴 小口現金の支出は PIN を使わない（大王 2026-10-03・後端は 2026-10-05 から検証しない）。
       * 型に残すのは古い呼び出し元のためだけ。この画面は送らない。
       */
      pin?: string;
    },
    idempotencyKey: string,
  ) => client.post<CashExpense>('/cash/expenses', data, {
    headers: { 'Idempotency-Key': idempotencyKey },
    skipAuthRedirect: true,
  }),
  /**
   * 費用の訂正（ADMIN・監査付き）。<b>記録と同じく accountId が本線</b> —
   * 訂正だけ旧経路のままにすると、新方式で記録した行を一度直しただけで科目が消える。
   */
  updateExpense: (id: number, data: { date: string; categoryId?: number | null; categoryName?: string; accountId?: number | null; amount: number; description: string;
    /** 領収書日。キーを送らない＝変えない／null＝消す／日付＝置き換え */
    receiptDate?: string | null }) =>
    client.put<CashExpense>(`/cash/expenses/${id}`, data),
  deleteExpense: (id: number, operator?: string) =>
    client.delete(`/cash/expenses/${id}`, { params: operator ? { operator } : {} }),

  // ========== 費用カテゴリ ==========
  getExpenseCategories: () =>
    client.get<ExpenseCategory[]>('/cash/expense-categories'),
  /** カテゴリの追加（同名が既に居ればそれが返る） */
  addExpenseCategory: (name: string) =>
    client.post<ExpenseCategory>('/cash/expense-categories', { name }),

  // ========== 日次サマリー ==========
  /**
   * その日の開始残高を手で決める（Q-20260926-16）。過去の日も可・メモは任意。
   * ロール制限なし（入金の訂正と同じ 09-02 裁定）。変更は後端が cash_audit_log に残す
   */
  setOpening: (data: { date: string; amount: number; notes?: string }) =>
    client.put('/cash/opening', data),
  /** 手で決めた開始残高を外して、前回の実測の引き継ぎへ戻す */
  clearOpening: (date: string) => client.delete('/cash/opening', { params: { date } }),

  getDailySummary: (date: string, dateTo?: string) =>
    client.get<DailyCashSummary>('/cash/summary', { params: { date, ...(dateTo ? { dateTo } : {}) }, timeout: LONG_API_TIMEOUT_MS }),

  // ========== 小口現金（経費専用の財布） ==========
  /** 月次帳簿（残高連算）。口径は税理士の経費一覧CSVと同一 */
  getPettyCashMonth: (year: number, month: number) =>
    client.get<PettyCashMonth>('/cash/petty-cash', { params: { year, month } }),

  // ========== 金種計算 ==========
  getCashCount: (date: string) =>
    client.get<DailyCashCount>('/cash/count', { params: { date } }),
  saveCashCount: (data: DailyCashCount) =>
    client.post<DailyCashCount>('/cash/count', data),
};
