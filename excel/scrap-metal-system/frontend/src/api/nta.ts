import axios from 'axios';
import client, { getApiErrorMessage, isEndpointUnavailable } from './client';

/**
 * 国税庁 Web-API の薄いクライアント（T4: 純粋層のみ。画面は後続タスク）。
 *
 * <p>契約は後端 {@code NtaLookupController} / {@code NtaLookupDTO} が正本
 * （このファイルはそれを写すだけで、想像で形を変えない）。
 * ⚠️ アプリケーションIDは未取得のため、当面は常に 503 が返る —— それを
 * {@link ntaErrorFace} が「unconfigured」として画面を壊さず伝えるのが本機能の通常運転。</p>
 */

/** 法人番号システムの1件。registrationNumber は "T"+法人番号で、登録済みという意味ではない */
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
  /** 国税庁が返した総件数。hits の件数とは限らない */
  totalCount: number;
  /** 返しきれていない可能性がある(分割応答・50件打ち切りの両方を含む) */
  truncated: boolean;
  lastUpdateDate: string;
}

/** 登録番号1件の状況。未登録の番号は registered:false（エラーにはならない） */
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

/** 問い合わせた順序を保ったまま返る(画面が入力欄と1対1で並べられるように) */
export interface RegistrationLookupResult {
  results: RegistrationStatus[];
  lastUpdateDate: string;
}

/** 会社候補 1 件（後端 CompanyCandidateService.Candidate） */
export interface CompanyCandidate {
  corporateNumber: string | null;
  registrationNumber: string | null;
  name: string;
  furigana: string | null;
  prefectureName: string | null;
  cityName: string | null;
  streetNumber: string | null;
  postCode: string | null;
  closed: boolean;
  /** 登録状況。null = 引けなかった（不明。未登録と決めつけない・09-07 裁定） */
  invoiceRegistered: boolean | null;
  score: number;
  reasons: Array<'BY_NUMBER' | 'NAME_EXACT' | 'NAME_PARTIAL' | 'NAME_CLOSE' | 'REGION' | 'CLOSED' | 'AI_READING'>;
}

/** 試した検索 1 回分。hits = -1 は流量の関所などで中断 */
export interface CompanyCandidateAttempt {
  step: 'NUMBER' | 'AS_IS' | 'CORE' | 'SIMPLIFIED' | 'ENGLISH' | 'AI';
  query: string;
  hits: number;
}

export interface CompanyCandidateResult {
  candidates: CompanyCandidate[];
  attempts: CompanyCandidateAttempt[];
  /** 当たった検索で国税庁が返しきれなかった（多すぎる）—— 都道府県で絞る案内を出す */
  truncated?: boolean;
}

/** 社名点検の一覧の 1 行（BOARD #55/#61 ④・読むだけ）。grade: HIGH / MEDIUM / CHECK / NOT_FOUND */
export interface CompanyNameReviewRow {
  customerId: number;
  currentName: string;
  checkedName: string;
  grade: 'HIGH' | 'MEDIUM' | 'CHECK' | 'NOT_FOUND';
  hitStep?: string | null;
  officialName?: string | null;
  corporateNumber?: string | null;
  registrationNumber?: string | null;
  /** 登録状況。null は不明（推し量らない） */
  invoiceRegistered?: boolean | null;
  address?: string | null;
  closed?: boolean;
  candidateCount?: number;
  /** 理由の符号（カンマ区切り） */
  reasons?: string | null;
  attempts?: string | null;
  checkedAt?: string | null;
}

export interface CompanyNameReviewList {
  enabled: boolean;
  configured: boolean;
  dailyLimit: number;
  remainingToday: number;
  /** AI の読み（一覧の点検の別枠）。開単・柜台の枠（aiBusinessDailyLimit）とは別に数える。旧後端では欠落 */
  aiDailyLimit?: number;
  aiRemainingToday?: number;
  aiBusinessDailyLimit?: number;
  liveCustomers: number;
  countsByGrade: Partial<Record<'HIGH' | 'MEDIUM' | 'CHECK' | 'NOT_FOUND' | 'NOT_CORPORATE', number>>;
  rows: CompanyNameReviewRow[];
}

/** 会社・法人の種類（後端 LegalForm.Type。表は後端が正本で、応答に載ってくる） */
export interface LegalFormType {
  key: string;
  full: string;
  abbrevs: string[];
  category: 'COMPANY' | 'CORPORATION' | 'UNION' | 'PUBLIC';
}

export type LegalPosition = 'PRE' | 'POST';
export type CompanySearchMatch = 'EXACT' | 'SAME' | 'OLD_NAME' | 'POSITION_DIFF' | 'TYPE_DIFF' | 'PARTIAL' | 'BY_NUMBER';

/** 登録番号しらべ 1 社（後端 CompanySearchService.Item）。name は今の行が無いとき null */
export interface CompanySearchItem {
  corporateNumber: string | null;
  registrationNumber: string | null;
  name: string | null;
  oldName?: string | null;
  furigana?: string | null;
  prefectureName?: string | null;
  cityName?: string | null;
  streetNumber?: string | null;
  postCode?: string | null;
  closed: boolean;
  type?: string | null;
  position?: LegalPosition | null;
  core?: string | null;
  match: CompanySearchMatch;
  regionMatch?: boolean;
  /** 番号で引いたときだけ載る */
  registration?: RegistrationStatus | null;
}

/** 本店のお客さまが使っている（国税庁で登録済みと確かめた）番号 */
export interface CompanySearchKnown {
  registrationNumber: string;
  name: string;
  address?: string | null;
  customers: number;
  lastVerifiedAt?: string | null;
}

export interface CompanySearchResult {
  query: { raw: string; type?: string | null; position?: LegalPosition | null; core?: string | null; number?: string | null };
  items: CompanySearchItem[];
  totalCount: number;
  truncated: boolean;
  known: CompanySearchKnown[];
  legalForms: LegalFormType[];
}

export const ntaApi = {
  /**
   * 登録番号しらべ（2026-10-15 草稿 v3）。打ったままの名前（種類・前後を読む）か番号。国税庁へは 1 回だけ引き、
   * 種類違い・旧名称も含めて全件返る。絞り込み・頁送りは画面の側
   */
  companySearch: (p: { q: string; prefecture?: string; closed?: boolean; history?: boolean; region?: string }) =>
    client.get<CompanySearchResult>('/nta/company-search', {
      params: {
        q: p.q, prefecture: p.prefecture || undefined, closed: p.closed ?? false,
        history: p.history ?? true, region: p.region || undefined,
      },
    }),

  /** 法人名から法人番号の候補を引く(法人番号システム Web-API v4) */
  searchCorporations: (p: { name: string; prefecture?: string; mode?: 'partial' | 'prefix' }) =>
    client.get<CorporationSearchResult>('/nta/corporations', {
      params: { name: p.name, prefecture: p.prefecture || undefined, mode: p.mode ?? 'partial' },
    }),

  /** 登録番号の登録状況を引く(適格請求書発行事業者公表システム Web-API v1)。最大10件 */
  getRegistrations: (numbers: string[]) =>
    client.get<RegistrationLookupResult>('/nta/registrations', {
      params: { numbers: numbers.join(',') },
    }),

  /**
   * 社名（または番号）から候補を探す（BOARD #55/#61）。後端が 番号 → 名前 → 会社の種類を外す → 簡体字 → 英語表記 を
   * 当たるまで試し、似ている順に最大 5 件・登録状況つきで返す。{@code region} は並べる順の手掛かり（国税庁へは送らない）
   */
  /** 既存の法人客の社名点検の一覧（読むだけ・国税庁へは出ない） */
  companyNameReviews: () => client.get<CompanyNameReviewList>('/nta/company-name-reviews'),
  companyCandidates: (p: { name?: string; number?: string; prefecture?: string; region?: string }) =>
    client.get<CompanyCandidateResult>('/nta/company-candidates', {
      params: {
        name: p.name || undefined, number: p.number || undefined,
        prefecture: p.prefecture || undefined, region: p.region || undefined,
      },
    }),

  /** 使える状態か(アプリケーションID発行待ちの間は false)。ID の値は返らない */
  getStatus: () => client.get<{ configured: boolean; readiness: string }>('/nta/status'),
};

export type NtaErrorKind =
  | 'unconfigured'
  | 'tooMany'
  | 'badQuery'
  | 'rateLimited'
  | 'timeout'
  | 'upstream'
  | 'other';

interface NtaErrorBody {
  code?: string;
  hint?: string;
}

/**
 * 国税庁 API のエラーを画面が分岐しやすい形へ均す。
 *
 * <p>{@code code} を最優先に見て、無ければ HTTP status で判断する。
 * 404 / ERR_NETWORK（= 後端がまだ配備されていない）と「アプリケーションID未設定」の
 * 503 を<b>同じ顔（unconfigured）</b>にする —— どちらも「この機能は今は使えないだけ」
 * であって、画面を壊してはいけないから。ただし未配備側には hint を付けない
 * （本文が無いので付けようがない）。</p>
 */
export function ntaErrorFace(err: unknown): { kind: NtaErrorKind; hint?: string; message?: string } {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as NtaErrorBody | undefined;
    const status = err.response?.status;
    const code = data?.code;

    if (code === 'NTA_NOT_CONFIGURED' || code === 'NTA_APP_ID_REJECTED' || status === 503) {
      return { kind: 'unconfigured', hint: data?.hint };
    }
    if (code === 'NTA_TOO_MANY_RESULTS' || status === 422) return { kind: 'tooMany' };
    if (code === 'NTA_BAD_QUERY' || status === 400) return { kind: 'badQuery' };
    if (code === 'NTA_RATE_LIMITED' || status === 429) return { kind: 'rateLimited' };
    if (code === 'NTA_TIMEOUT' || status === 504) return { kind: 'timeout' };
    if (code === 'NTA_UPSTREAM_ERROR' || code === 'NTA_BAD_RESPONSE' || status === 502) return { kind: 'upstream' };
  }

  if (isEndpointUnavailable(err)) {
    return { kind: 'unconfigured' };
  }

  return { kind: 'other', message: getApiErrorMessage(err) };
}
