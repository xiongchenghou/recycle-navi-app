import client from './client';
import type { SlipDraft, SaveSlipDraftRequest } from '../types';

/**
 * 伝票の下書き（V18）。
 *
 * 伝票 API (`/slips`) と違い、**検証されず、伝票番号も消費しない**。
 * 車号だけ、品名だけ、空でも保存できる。情報が揃ったら `/slips` へ「確定」する。
 */
export const slipDraftApi = {
  /** 自分の下書き一覧（新しい順）。payloadJson は空で返る */
  list: () => client.get<SlipDraft[]>('/slip-drafts'),

  /** 下書き 1 件（payloadJson 込み） */
  get: (id: number) => client.get<SlipDraft>(`/slip-drafts/${id}`),

  create: (body: SaveSlipDraftRequest) =>
    client.post<SlipDraft>('/slip-drafts', body),

  update: (id: number, body: SaveSlipDraftRequest) =>
    client.put<SlipDraft>(`/slip-drafts/${id}`, body),

  /** 全員の「⏸ 第 N 回待ち」（V179）。payloadJson は空で返る */
  pending: () => client.get<SlipDraft[]>('/slip-drafts/pending'),

  /** 「⏸ 第 N 回待ち」。body.id があれば上書きしてから、無ければ作ってから待ちの印を付ける */
  wait: (round: number, body: SaveSlipDraftRequest) =>
    client.post<SlipDraft>('/slip-drafts/wait', body, { params: { round } }),

  /** 「続けて入れる」。誰の待ちでも取れる。元のタブは書けなくなる */
  take: (id: number, holderToken: string) =>
    client.post<SlipDraft>(`/slip-drafts/${id}/take`, null, { params: { holderToken } }),

  /** 待ちの今の態（V179）。行が無くても 404 にせず GONE を返す（別の PC で伝票になったかを見分ける） */
  state: (id: number) => client.get<{
    state: 'GONE' | 'FINALIZED' | 'CANCELLED' | 'PENDING' | 'NOT_PENDING'; holderToken?: string | null; holderName?: string | null;
    finalizedByName?: string | null; finalizedAt?: string | null; finalizedSlipNo?: number | null;
  }>(`/slip-drafts/${id}/state`),

  /** 「取りやめ」。誰でも押せる。行は消さず誰が押したかを残す */
  cancelPending: (id: number) => client.post<void>(`/slip-drafts/${id}/cancel-pending`),

  /** 破棄。確定して伝票になった後もこれで消す */
  remove: (id: number) => client.delete<void>(`/slip-drafts/${id}`),
};
