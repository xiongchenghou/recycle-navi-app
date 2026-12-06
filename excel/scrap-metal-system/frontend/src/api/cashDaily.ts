import type { AxiosError } from 'axios';
import client from './client';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';
import type {
  CashCountRequest, CashDailyErrorCode, CashDenoms, CashDaySummary, CashStampOut, DayChanges, CashOpening, CashOpeningRequest, CashReconcile, CashSpentRows, ReplenishRequest,
  LedgerChange, ReplenishToday, SettlementDraft, SettlementDraftSaved,
} from '../types/cashDaily';

/**
 * 現金日結（新）の後端クライアント（契約 v1・CASH-API-CONTRACT-20261007.md）。
 * 🔴 summary／deposits／count の既存の読みは cashManagement.ts のまま（旧ページと共用・単引数の summary も不変）。
 * ここは契約で新しく決まった口だけを持つ。画面は {@link CashDailyApi} だけを知り、本物とモックを差し替える。
 */
export interface CashDailyApi {
  /** 1 日の状態（初期資金・中途の補充・払った現金・理論残高・決算済みの内容）。単引数 GET /cash/summary?date=D */
  getDaySummary(date: string): Promise<CashDaySummary>;
  /** B. 初期資金（手入力）を保存。面額があれば合計はサーバが決める */
  putOpening(req: CashOpeningRequest): Promise<CashOpening>;
  /** B. 手填を消す（0 に戻る・前日実測へは戻らない） */
  deleteOpening(date: string): Promise<void>;
  /** C. 今日の補充累計（新しい順の流水つき） */
  getReplenishToday(date: string): Promise<ReplenishToday>;
  /** C. 「総枚数を target にする」。同じ idempotencyKey の再送は最初の結果を返す */
  postReplenish(req: ReplenishRequest): Promise<ReplenishToday>;
  /** C(v3). 補充 1 行の枚数を直す（理由必須）。応答はその日の補充の最新 */
  editReplenish(req: { id: number | string; counts: CashDenoms; reason: string }): Promise<ReplenishToday>;
  /** C(v3). 補充 1 件を取り消す（隠すだけ・理由は任意）。応答はその日の補充の最新 */
  deleteReplenish(req: { id: number | string; reason?: string }): Promise<ReplenishToday>;
  /** C(草稿 v3). 消した記録を戻す（V167） */
  restoreReplenish(req: { id: number | string }): Promise<ReplenishToday>;
  /** C(草稿 v3). 記録の 1 行の枚数を直す（1 以上・理由は任意） */
  editReplenishLine(req: { id: number | string; line: number; count: number; reason?: string }): Promise<ReplenishToday>;
  /** C(草稿 v3). 記録の 1 行を消す（隠すだけ） */
  deleteReplenishLine(req: { id: number | string; line: number }): Promise<ReplenishToday>;
  /** C(草稿 v3). 消した 1 行を戻す */
  restoreReplenishLine(req: { id: number | string; line: number }): Promise<ReplenishToday>;
  /** C(草稿 v3). ② の変更 1 件を取り消す（逆の操作が残る・取り消せなければ 409 REPLENISH_UNDO_UNAVAILABLE） */
  undoReplenishChange(changeId: number): Promise<ReplenishToday>;
  /** D. 下書き（無ければ null） */
  getDraft(date: string): Promise<SettlementDraft | null>;
  putDraft(req: { date: string; payload: Record<string, unknown>; baseUpdatedAt?: string | null }): Promise<SettlementDraftSaved>;
  deleteDraft(date: string): Promise<void>;
  /** E. 結算（既存の POST /cash/count の拡張）。戻りは保存された日結の本体 */
  postCount(req: CashCountRequest): Promise<unknown>;
  /** v3 ④ STEP 1. 「印紙代を取り出しました」（額と件数はサーバがその時の印紙代で決める・押し直しは上書き） */
  markStampOut(date: string): Promise<CashStampOut>;
  /** v3 ④ STEP 1 の取り消し（押し間違い）。決算済みの日に写した記録は動かない */
  clearStampOut(date: string): Promise<void>;
  /** B2. ③ の行（今日の現金の買取）。amount はサーバの値をそのまま見せる */
  getSpentRows(date: string): Promise<CashSpentRows>;
  /** F. 突合（出納帳 × 伝票）。2b の接口が落ちるまでは本物が無い */
  getReconcile(date: string): Promise<CashReconcile>;
  /** v3 ③. 「確認済み」の印を付ける／外す（目印だけ・金額に効かない） */
  setLedgerChecked(req: { ledgerId: number; checked: boolean }): Promise<unknown>;
  /** v3 ③. 印刷済み・未記入の伝票を出納帳へ補記する（POST /cash/ledger/supplement・記入は通常と同じで金額は伝票のまま・誰が補記したかが今日の変更に残る） */
  addLedgerEntry(slipId: number): Promise<{ warning?: string | null }>;
  /** F(2b). その行の修正履歴（10-16 以前に直した行だけ。今は出納帳で金額を直さない） */
  getLedgerChanges(ledgerId: number): Promise<LedgerChange[]>;
  /** A(2a). 記入を取り消す（理由必須・既に無くても 200） */
  cancelLedgerEntry(req: { ledgerId: number; reason: string }): Promise<{ warning: string | null }>;
  /** v3 ⑥. 今日の変更（見るだけ・時刻順） */
  getDayChanges(date: string): Promise<DayChanges>;
  /** v3 ③ 第 4 批. 手書き経費の金額を直す（理由必須・日付・科目・摘要は変わらない。現金支払済みは 409） */
  amendExpense(req: { expenseId: number; amount: number; reason: string }): Promise<unknown>;
  /** v3 ③ 第 4 批. 手書き経費を取り消す（理由必須・伝票の無い行なので出納帳から消えるだけ。現金支払済みは 409） */
  cancelExpense(req: { expenseId: number; reason: string }): Promise<void>;
  /** v3 ③ 第 7 批. 記入を別の日へ移す（理由必須・同じ束の伝票はまとめて移る。伝票の日付・金額・番号は変わらない） */
  moveLedgerEntry(req: { ledgerId: number; toDate: string; reason: string }): Promise<unknown>;
  /** v3 ③ 第 7 批. 手書き経費を別の日へ移す（理由必須・現金支払済みは 409） */
  moveExpense(req: { expenseId: number; toDate: string; reason: string }): Promise<unknown>;
}

/**
 * POST /cash/count の本文。🔴 後端（DailyCashCount）は面額を平らな yen10000…yen1 で読み、入れ子の denominations は読まない。
 * 入れ子のまま送るとサーバは数えた額を ¥0 と再計算し、差額 0 でも NOTES_REQUIRED、備考を書けば「実測 ¥0」の日結が残る。
 */
export function countBody(req: CashCountRequest): Omit<CashCountRequest, 'denominations'> & CashDenoms {
  const { denominations, ...rest } = req;
  return { ...rest, ...(denominations ?? {}) };
}

export const cashDailyApi: CashDailyApi = {
  // 🔴 summary は日付 1 つだけで呼ぶ（他の引数を足すと後端が区間モードへ退いて新項目を落とす）
  getDaySummary: async date => (await client.get<CashDaySummary>('/cash/summary', { params: { date }, timeout: LONG_API_TIMEOUT_MS })).data,
  putOpening: async req => (await client.put<CashOpening>('/cash/opening', req)).data,
  deleteOpening: async date => { await client.delete('/cash/opening', { params: { date } }); },
  getReplenishToday: async date => (await client.get<ReplenishToday>('/cash/replenish/today', { params: { date } })).data,
  postReplenish: async req => (await client.post<ReplenishToday>('/cash/replenish', req)).data,
  editReplenish: async ({ id, ...body }) => (await client.put<ReplenishToday>(`/cash/replenish/${id}`, body)).data,
  deleteReplenish: async ({ id, reason }) => (await client.delete<ReplenishToday>(`/cash/replenish/${id}`, { params: reason ? { reason } : {} })).data,
  restoreReplenish: async ({ id }) => (await client.post<ReplenishToday>(`/cash/replenish/${id}/restore`, {})).data,
  editReplenishLine: async ({ id, line, ...body }) => (await client.put<ReplenishToday>(`/cash/replenish/${id}/lines/${line}`, body)).data,
  deleteReplenishLine: async ({ id, line }) => (await client.delete<ReplenishToday>(`/cash/replenish/${id}/lines/${line}`)).data,
  restoreReplenishLine: async ({ id, line }) => (await client.post<ReplenishToday>(`/cash/replenish/${id}/lines/${line}/restore`, {})).data,
  undoReplenishChange: async changeId => (await client.post<ReplenishToday>(`/cash/replenish/changes/${changeId}/undo`, {})).data,
  getDraft: async date => {
    const res = await client.get<SettlementDraft>('/cash/settlement-draft', { params: { date } });
    return res.status === 204 ? null : res.data;
  },
  putDraft: async req => (await client.put<SettlementDraftSaved>('/cash/settlement-draft', req)).data,
  deleteDraft: async date => { await client.delete('/cash/settlement-draft', { params: { date } }); },
  postCount: async req => (await client.post('/cash/count', countBody(req))).data,
  markStampOut: async date => (await client.post<CashStampOut>('/cash/stamp-out', { date })).data,
  clearStampOut: async date => { await client.delete('/cash/stamp-out', { params: { date } }); },
  getSpentRows: async date => (await client.get<CashSpentRows>('/cash/spent-rows', { params: { date } })).data,
  getReconcile: async date => (await client.get<CashReconcile>('/cash/reconcile', { params: { date } })).data,
  setLedgerChecked: async ({ ledgerId, checked }) => (await client.put(`/cash/ledger/${ledgerId}/checked`, { checked })).data,
  addLedgerEntry: async slipId => (await client.post<{ warning?: string | null }>('/cash/ledger/supplement', { slipId })).data,
  getLedgerChanges: async ledgerId => (await client.get<LedgerChange[]>(`/cash/ledger/${ledgerId}/changes`)).data,
  cancelLedgerEntry: async ({ ledgerId, reason }) => (await client.delete<{ warning: string | null }>(`/cash/ledger/${ledgerId}`, { data: { reason } })).data,
  getDayChanges: async date => (await client.get<DayChanges>('/cash/changes', { params: { date } })).data,
  amendExpense: async ({ expenseId, ...body }) => (await client.post(`/cash/expenses/${expenseId}/amend`, body)).data,
  cancelExpense: async ({ expenseId, reason }) => { await client.post(`/cash/expenses/${expenseId}/cancel`, { reason }); },
  moveLedgerEntry: async ({ ledgerId, ...body }) => (await client.post(`/cash/ledger/${ledgerId}/move`, body)).data,
  moveExpense: async ({ expenseId, ...body }) => (await client.post(`/cash/expenses/${expenseId}/move`, body)).data,
};

/** エラー本体の形: `{ status, error, code?, message, timestamp, ...追加項目 }`。code が無ければ null */
export function cashDailyErrorCode(error: unknown): CashDailyErrorCode | null {
  const data = (error as AxiosError<{ code?: string }> | undefined)?.response?.data;
  const code = data && typeof data === 'object' ? data.code : undefined;
  return typeof code === 'string' ? code as CashDailyErrorCode : null;
}

/** 409／422 などの追加項目（`current`・`expectedTotal` など）を読む。形が違えば null */
export function cashDailyErrorBody<T extends object>(error: unknown): T | null {
  const data = (error as AxiosError<T> | undefined)?.response?.data;
  return data && typeof data === 'object' ? data : null;
}
