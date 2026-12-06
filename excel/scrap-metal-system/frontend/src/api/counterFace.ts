import client from './client';
import type { PlateHistoryCar } from '../types';

export interface CounterFaceSettings { enabled: boolean; noticePostedAt?: string | null; updatedBy?: string | null; updatedAt?: string | null }
export interface CounterFaceStatus { hasFace: boolean; capturedAt?: string | null; lastSeenAt?: string | null; optedOut: boolean; optedOutAt?: string | null }

/** 「顔で探す」の候補 1 人。🔴 電話・住所の全文は持たない（area は市区町村まで） */
export interface CounterFaceSearchCard {
  customerId: number;
  contactId?: number | null;
  corporate?: boolean;
  name?: string | null;
  nameKana?: string | null;
  contactName?: string | null;
  contactKana?: string | null;
  idType?: string | null;
  idLast4?: string | null;
  area?: string | null;
  visits?: number;
  lastVisit?: string | null;
  cars?: PlateHistoryCar[] | null;
  similarity: number;
  source?: 'COUNTER' | 'ID_DOCUMENT' | null;
}
/**
 * 「顔で探す」（大王 2026-11-23）: 操作員が PC で始め、iPad の専用頁でお客様が撮る。1 回の探索の段階。
 * WAITING=iPad がカメラを開いている（開けなければ案内頁で「はじめる」待ち）／ALIGNING=枠に合わせている／MATCHING=撮れて照合中／
 * FOUND・NOT_FOUND・ERROR=照合の結果／NO_SHOT=時間内に撮れなかった（照合していない）／DECLINED=お客様が「使わない」／
 * STOPPED=PC が止めた／CAMERA_FAILED=iPad のカメラが開かない
 */
export type FaceLookupStage = 'WAITING' | 'ALIGNING' | 'MATCHING' | 'FOUND' | 'NOT_FOUND' | 'ERROR' | 'NO_SHOT' | 'DECLINED' | 'STOPPED' | 'CAMERA_FAILED';
/** 枠に合わせている間、iPad がいま出している注意（合っていれば OK） */
export type FaceLookupHint = 'NONE' | 'TWO' | 'FAR' | 'SIDE' | 'DARK' | 'MASK' | 'OK';
export interface FaceLookupView {
  id: string;
  stage: FaceLookupStage;
  hint?: FaceLookupHint | null;
  /** iPad がこの探索を受け取った（false のまま数秒＝iPad が受付画面を開いていない） */
  ipadSeen?: boolean;
  ageSeconds?: number;
  /** 撮った 1 枚がまだ在る（10 分で消える） */
  probe?: boolean;
  candidates?: CounterFaceSearchCard[] | null;
  searchedAt?: string | null;
  /** 照らし合わせの結果（ONE＝1 人に絞れて iPad に名字を出した・MANY・NONE。大王 2026-12-04） */
  result?: 'ONE' | 'MANY' | 'NONE' | null;
  /** iPad でお客様が答えた（YES＝はい、私です・NO＝いいえ） */
  answer?: 'YES' | 'NO' | null;
  /** 「はい」と答えた方（answer=YES のときだけ） */
  confirmedCustomerId?: number | null;
  confirmedContactId?: number | null;
}
export interface CounterFaceSearchSettings {
  searchEnabled: boolean; searchNoticePostedAt?: string | null; checkEnabled?: boolean; lookupAlignSeconds?: number | null;
  /** 受付 iPad の前面カメラの縁（AUTO/LEFT/RIGHT/TOP・大王 2026-11-24） */
  lookupCameraSide?: string | null;
}

export const counterFaceApi = {
  /** 「顔で探す」釦を出してよいか（開関・顔庫・エンジンが揃っている） */
  lookupEnabled: () => client.get<{ enabled: boolean }>('/counter-face/lookup-enabled'),
  /** この iPad で探し始める。その iPad が使えない・開関 off は 409 */
  startLookup: (deviceId: string) => client.post<{ id: string }>('/counter-face/lookups', { deviceId }),
  /** 探索の今。消えていれば 404 */
  lookup: (id: string, signal?: AbortSignal) => client.get<FaceLookupView>(`/counter-face/lookups/${id}`, { signal }),
  /** 止める・閉じる（撮った 1 枚もその場で消える） */
  closeLookup: (id: string) => client.delete<void>(`/counter-face/lookups/${id}`),
  /** customerId 無し＝いま撮った 1 枚／有り＝その候補の保存してある顔 */
  lookupPhoto: (id: string, customerId: number | null, contactId: number | null | undefined, signal?: AbortSignal) =>
    client.get<Blob>(`/counter-face/lookups/${id}/photo`, {
      params: customerId == null ? {} : contactId == null ? { customerId } : { customerId, contactId }, responseType: 'blob', signal,
    }),
  searchSettings: () => client.get<CounterFaceSearchSettings>('/counter-face/search-settings'),
  /** lookupAlignSeconds・lookupCameraSide を省くと今のまま */
  updateSearchSettings: (enabled: boolean, noticePosted: boolean, lookupAlignSeconds?: number, lookupCameraSide?: string) =>
    client.put<CounterFaceSearchSettings>('/counter-face/search-settings', { enabled, noticePosted, lookupAlignSeconds, lookupCameraSide }),
  status: (customerId: number) => client.get<CounterFaceStatus>(`/counter-face/customers/${customerId}`),
  optOut: (customerId: number) => client.post<CounterFaceStatus>(`/counter-face/customers/${customerId}/opt-out`),
  optIn: (customerId: number) => client.delete<CounterFaceStatus>(`/counter-face/customers/${customerId}/opt-out`),
};
