import client from './client';

/** 「＋ 新科目」の作成だけに掛ける待ち時間。全体の axios 設定は変えない（拦住したら必ず出口を出す） */
export const QUICK_CREATE_TIMEOUT_MS = 15_000;
import type {
  ExpenseAccount,
  ExpenseAccountOption,
  ExpenseAccountQuickCreateResult,
  ExpenseAccountUpsertRequest,
  ExpenseAccountAlias,
  ExpenseAccountAliasCreateRequest,
  ExpenseClassifyResult,
  UnclassifiedExpense,
} from '../types';

/**
 * F4 経費科目マスタ。
 * 科目 CRUD・別名マッピング・未分類経費の分類はいずれも ADMIN 限定
 * （参照系も設定画面自体が ADMIN ガード済み）。
 * <b>例外は getAccountOptions だけ</b> — 記録フォームの選択肢は全ロールが要る。
 */
export const expenseAccountApi = {
  // ========== 科目 ==========
  /** 科目一覧（フラット配列。大分類のグルーピングは前端で行う。無効科目も含む）— ADMIN 限定 */
  getAccounts: () => client.get<ExpenseAccount[]>('/expense-accounts'),

  /**
   * 記録フォームの科目選択肢。<b>ここだけは全ロールが読める</b>。
   *
   * <p>経費を記録するのは OPERATOR も同じで、科目を選べなければ記録が始まらない。
   * 上の管理用一覧の ADMIN 制限（「前端は隠すが API は素通し」だった穴を塞いだもの）は
   * 緩めず、選択肢に要る 4 項目だけを返す別端点を使う。有効な科目のみ・正典順。</p>
   */
  getAccountOptions: () => client.get<ExpenseAccountOption[]>('/expense-accounts/options'),

  /**
   * 小口現金の入力条から、その場で科目を足す（V6・大王 2026-10-05）。<b>ここだけは OPERATOR も呼べる</b>。
   * 既存の大分類の下に名前だけで作る（コードは自動）。同名・同義の科目があれば作らず、その科目が返る
   * （`created: false`）。
   */
  quickCreate: (data: { name: string; majorCategory: string }, timeoutMs: number = QUICK_CREATE_TIMEOUT_MS) =>
    client.post<ExpenseAccountQuickCreateResult>('/expense-accounts/quick', data, { timeout: timeoutMs }),

  createAccount: (data: ExpenseAccountUpsertRequest) =>
    client.post<ExpenseAccount>('/expense-accounts', data),

  /**
   * 更新（有効/無効トグルも isActive を含めた PUT で行う）。
   * isActive は必須 — 省略すると後端は保存済みの値を維持するため、
   * 「無効科目を編集したら有効に戻っていた」を型で塞ぐ。
   */
  updateAccount: (id: number, data: ExpenseAccountUpsertRequest & { isActive: boolean }) =>
    client.put<ExpenseAccount>(`/expense-accounts/${id}`, data),

  /** 削除（他データから参照されている場合、後端は無効化に切り替える） */
  deleteAccount: (id: number) => client.delete(`/expense-accounts/${id}`),

  // ========== 別名マッピング ==========
  getAliases: () => client.get<ExpenseAccountAlias[]>('/expense-accounts/aliases'),

  createAlias: (data: ExpenseAccountAliasCreateRequest) =>
    client.post<ExpenseAccountAlias>('/expense-accounts/aliases', data),

  deleteAlias: (id: number) => client.delete(`/expense-accounts/aliases/${id}`),

  // ========== 分類 ==========
  /** 一括自動分類（yearMonth 省略 = 全期間） */
  classify: (yearMonth?: string) =>
    client.post<ExpenseClassifyResult>(
      '/expense-accounts/classify',
      yearMonth ? { yearMonth } : {}
    ),

  /** 未分類の経費一覧（yearMonth: YYYY-MM） */
  getUnclassified: (yearMonth: string) =>
    client.get<UnclassifiedExpense[]>('/expense-accounts/unclassified', {
      params: { yearMonth },
    }),

  /** 個別の経費に科目を割り当てる */
  assignAccount: (expenseId: number, accountId: number) =>
    client.patch(`/cash/expenses/${expenseId}/account`, { accountId }),
};
