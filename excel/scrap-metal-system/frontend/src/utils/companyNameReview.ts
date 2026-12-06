import type { CompanyNameReviewList, CompanyNameReviewRow } from '../api/nta';

/**
 * 社名点検の一覧（BOARD #55/#61 ④・草稿 v2）の見せ方。判断はここだけ —— 画面は並べるだけ。
 * 等級の決め方そのものは後端 CompanyNameReviewGrade が唯一の出どころ。
 */
export type ReviewGrade = CompanyNameReviewRow['grade'];
export type ReviewFilter = 'ALL' | ReviewGrade;

export const REVIEW_GRADES: readonly ReviewGrade[] = ['HIGH', 'MEDIUM', 'CHECK', 'NOT_FOUND'];

export type ReasonKey = 'byNumber' | 'core' | 'simplified' | 'english' | 'ai'
  | 'nameExact' | 'namePartial' | 'nameClose' | 'region' | 'closed';

/** 理由の符号 → i18n キーの末尾。知らない符号は出さない（推し量って文を作らない） */
const REASON_KEYS: Record<string, ReasonKey> = {
  NUMBER: 'byNumber', BY_NUMBER: 'byNumber',
  CORE: 'core', SIMPLIFIED: 'simplified', ENGLISH: 'english', AI: 'ai', AI_READING: 'ai',
  NAME_EXACT: 'nameExact', NAME_PARTIAL: 'namePartial', NAME_CLOSE: 'nameClose',
  REGION: 'region', CLOSED: 'closed',
};

/** 理由の i18n キー（重複を落として並び順を保つ） */
export function reasonKeys(reasons: string | null | undefined): ReasonKey[] {
  const out: ReasonKey[] = [];
  for (const code of (reasons ?? '').split(',').map((s) => s.trim()).filter(Boolean)) {
    const k = REASON_KEYS[code];
    if (k && !out.includes(k)) out.push(k);
  }
  return out;
}

export function filterReviewRows(rows: readonly CompanyNameReviewRow[], f: ReviewFilter): CompanyNameReviewRow[] {
  return f === 'ALL' ? [...rows] : rows.filter((r) => r.grade === f);
}

/** 点検した後に顧客名が変わった（その行は古い名前で調べた結果） */
export function renamedSinceCheck(r: CompanyNameReviewRow): boolean {
  return (r.checkedName ?? '') !== (r.currentName ?? '');
}

/** 正式名が今の名前と同じなら「直す必要なし」—— 見分けやすくするだけで、等級は変えない */
export function sameAsOfficial(r: CompanyNameReviewRow): boolean {
  return !!r.officialName && r.officialName === r.currentName;
}

/**
 * 上の帯の数字。点検済み（法人以外も含む）/ 生きている顧客、法人として点検した数、今日の残り。
 * {@code state}: 止めてある（既定）／国税庁の ID が無い／動いている
 */
export function reviewProgress(list: CompanyNameReviewList) {
  const c = list.countsByGrade ?? {};
  const corporate = REVIEW_GRADES.reduce((s, g) => s + (c[g] ?? 0), 0);
  const scanned = corporate + (c.NOT_CORPORATE ?? 0);
  const state: 'DISABLED' | 'NOT_CONFIGURED' | 'RUNNING' =
    !list.enabled ? 'DISABLED' : !list.configured ? 'NOT_CONFIGURED' : 'RUNNING';
  return {
    scanned,
    total: list.liveCustomers ?? 0,
    corporate,
    remainingToday: list.remainingToday ?? 0,
    dailyLimit: list.dailyLimit ?? 0,
    /** AI の読み: 一覧の点検の別枠（null = 旧後端で分からない）。開単・柜台の枠は減らない */
    ai: list.aiDailyLimit == null ? null : {
      remaining: list.aiRemainingToday ?? 0,
      limit: list.aiDailyLimit,
      businessLimit: list.aiBusinessDailyLimit ?? 0,
    },
    state,
  };
}
