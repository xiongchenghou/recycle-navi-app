import axios from 'axios';
import client from './client';

/**
 * /company-lookup/* の薄いクライアント。
 * 契約は後端 {@code CompanyLookupController} / {@code NtaLookupDTO} が正本（形は /nta/* と同じ）。
 * 型は frontend/src/api/nta.ts の写し。
 */

/** 法人番号システムの 1 件。registrationNumber は "T"+法人番号で、<b>登録済みという意味ではない</b> */
export interface CorporationHit {
  corporateNumber: string;
  registrationNumber: string;
  name: string;
  furigana: string | null;
  kind: string;
  kindLabel: string;
  prefectureName: string | null;
  cityName: string | null;
  streetNumber: string | null;
  postCode: string | null;
  closed: boolean;
  closeDate: string | null;
  updateDate: string;
}

export interface CorporationSearchResult {
  hits: CorporationHit[];
  totalCount: number;
  /** 返しきれていない可能性がある（分割応答・50 件打ち切りの両方） */
  truncated: boolean;
  lastUpdateDate: string;
}

/** 登録番号 1 件の状況。未登録の番号は registered:false（エラーにはならない） */
export interface RegistrationStatus {
  registrationNumber: string;
  registered: boolean;
  name: string | null;
  address: string | null;
  kind: string | null;
  kindLabel: string | null;
  registrationDate: string | null;
  disposalDate: string | null;
  expireDate: string | null;
  process: string | null;
  processLabel: string | null;
  latest: boolean;
}

export interface RegistrationLookupResult {
  results: RegistrationStatus[];
  lastUpdateDate: string;
}

export interface SessionInfo {
  deviceId: number;
  deviceLabel: string;
  ntaConfigured: boolean;
}

export interface ActivateResponse {
  deviceId: number;
  deviceLabel: string;
}

export type SearchMode = 'partial' | 'prefix';

export const lookupApi = {
  /** この端末は登録済みか（Cookie の令牌で判定。401 = 未登録） */
  session: () => client.get<SessionInfo>('/company-lookup/session'),
  /** 登録コード → 端末令牌（Cookie に入る。本文には出ない） */
  activate: (code: string) => client.post<ActivateResponse>('/company-lookup/activate', { code }),
  /** 法人名 → 候補（法人番号システム Web-API v4）。prefecture は 2 桁 or 5 桁 */
  searchCorporations: (p: { name: string; prefecture?: string; mode?: SearchMode }) =>
    client.get<CorporationSearchResult>('/company-lookup/corporations', {
      params: { name: p.name, prefecture: p.prefecture || undefined, mode: p.mode ?? 'partial' },
    }),
  /** 登録番号 → 登録状況（適格請求書公表 Web-API v1）。最大 10 件 */
  getRegistrations: (numbers: string[]) =>
    client.get<RegistrationLookupResult>('/company-lookup/registrations', {
      params: { numbers: numbers.join(',') },
    }),
};

export type LookupErrorKind =
  | 'unconfigured'
  | 'tooMany'
  | 'badQuery'
  | 'rateLimited'
  | 'timeout'
  | 'upstream'
  | 'unregistered'
  | 'disabled'
  | 'other';

interface ErrorBody {
  /** NtaLookupException（国税庁中継）の形 */
  code?: string;
  hint?: string;
  /** LookupDeviceException / 汎用 ErrorResponse の形（error に code が入る） */
  error?: string;
  message?: string;
}

/**
 * 照会のエラーを画面が分岐しやすい形へ均す（frontend の ntaErrorFace に端末通路の 2 つを足した形）。
 * code を最優先に見て、無ければ HTTP status。
 */
export function lookupErrorFace(err: unknown): { kind: LookupErrorKind; hint?: string; message?: string } {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as ErrorBody | undefined;
    const status = err.response?.status;
    const code = data?.code ?? data?.error;

    if (code === 'LOOKUP_DEVICE_REQUIRED' || code === 'LOOKUP_CODE_INVALID' || status === 401) {
      return { kind: 'unregistered' };
    }
    if (code === 'LOOKUP_DISABLED') return { kind: 'disabled' };
    if (code === 'NTA_NOT_CONFIGURED' || code === 'NTA_APP_ID_REJECTED' || status === 503) {
      return { kind: 'unconfigured', hint: data?.hint };
    }
    if (code === 'NTA_TOO_MANY_RESULTS' || status === 422) return { kind: 'tooMany' };
    if (code === 'NTA_BAD_QUERY' || status === 400) return { kind: 'badQuery' };
    if (code === 'NTA_RATE_LIMITED' || code === 'NTA_LOCAL_RATE_LIMITED' || status === 429) {
      return { kind: 'rateLimited', hint: data?.hint };
    }
    if (code === 'NTA_TIMEOUT' || status === 504) return { kind: 'timeout' };
    if (code === 'NTA_UPSTREAM_ERROR' || code === 'NTA_BAD_RESPONSE' || status === 502) return { kind: 'upstream' };
    return { kind: 'other', message: data?.message ?? data?.error };
  }
  return { kind: 'other' };
}

export type ActivateErrorKind = 'invalid' | 'throttled' | 'disabled' | 'other';

/** 端末登録のエラー。文言は i18n の activate.error.* */
export function activateErrorFace(err: unknown): ActivateErrorKind {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as ErrorBody | undefined;
    const status = err.response?.status;
    const code = data?.error ?? data?.code;
    if (code === 'LOOKUP_ACTIVATE_THROTTLED' || status === 429) return 'throttled';
    if (code === 'LOOKUP_DISABLED' || status === 503) return 'disabled';
    if (code === 'LOOKUP_CODE_INVALID' || status === 401) return 'invalid';
  }
  return 'other';
}
