// ========== F4 経費科目マスタ 純関数ヘルパー ==========
// ExpenseAccountsPage で共用。後端が返す majorCategory 文字列をそのまま扱い、
// 既知の 10 大分類を正典順に、未知の大分類は初出順で末尾に並べる。

import type { ExpenseAccount, ExpenseClassifyResult } from '../types';

/**
 * 大分類の正典リスト（表示順）— 後端シード（V11 expense_accounts）の 10 大分類と一致。
 * 後端が別の大分類を返しても表示は壊れない（未知分類は末尾にまとめられる）。
 */
export const EXPENSE_MAJOR_CATEGORIES = [
  '車両・交通',
  '重機・機械・工具',
  '工場用品・作業用品',
  '事務所・事務用品',
  '廃棄物・産業廃棄物',
  '飲料・福利・接待',
  '手数料・銀行・郵送',
  '税金・保険・行政',
  '現金補充・調整',
  'その他',
] as const;

export type ExpenseMajorCategory = (typeof EXPENSE_MAJOR_CATEGORIES)[number];

export interface ExpenseAccountGroup {
  majorCategory: string;
  accounts: ExpenseAccount[];
}

const CANONICAL_INDEX = new Map<string, number>(
  EXPENSE_MAJOR_CATEGORIES.map((c, i) => [c, i])
);

/**
 * 科目を大分類ごとにグルーピングする。
 * - グループ順: 正典 10 分類（EXPENSE_MAJOR_CATEGORIES の順）→ 未知分類（初出順）
 * - 空の大分類（未設定）は「その他」に寄せる
 * - グループ内: sortOrder 昇順 → code 昇順（同 sortOrder の安定した並び）
 */
export function groupAccountsByMajorCategory(
  accounts: ExpenseAccount[]
): ExpenseAccountGroup[] {
  const buckets = new Map<string, ExpenseAccount[]>();
  const firstSeen = new Map<string, number>();

  accounts.forEach((a, idx) => {
    const key = a.majorCategory?.trim() ? a.majorCategory.trim() : 'その他';
    if (!buckets.has(key)) {
      buckets.set(key, []);
      firstSeen.set(key, idx);
    }
    buckets.get(key)!.push(a);
  });

  const keys = Array.from(buckets.keys()).sort((x, y) => {
    const ix = CANONICAL_INDEX.get(x);
    const iy = CANONICAL_INDEX.get(y);
    if (ix != null && iy != null) return ix - iy;
    if (ix != null) return -1;
    if (iy != null) return 1;
    return (firstSeen.get(x) ?? 0) - (firstSeen.get(y) ?? 0);
  });

  return keys.map((majorCategory) => ({
    majorCategory,
    accounts: [...buckets.get(majorCategory)!].sort((a, b) => {
      const s = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      if (s !== 0) return s;
      return (a.code || '').localeCompare(b.code || '', undefined, { numeric: true });
    }),
  }));
}

/**
 * 大分類ごとの見た目（科目ピッカーの分類カード頭に使う）。
 * ProductSelector の FALLBACK_STYLES と同じ思想 — 分類頭は「色+図標」で
 * 一瞥判別できるようにする。未知の大分類は DEFAULT_ACCOUNT_STYLE に落ちる。
 */
export interface AccountCategoryStyle {
  icon: string;
  /** linear-gradient(135deg, gradient[0], gradient[1]) で分類頭の帯になる */
  gradient: [string, string];
}

export const ACCOUNT_CATEGORY_STYLES: Record<string, AccountCategoryStyle> = {
  '車両・交通': { icon: '🚚', gradient: ['#3b82f6', '#1d4ed8'] },
  '重機・機械・工具': { icon: '🏗️', gradient: ['#f59e0b', '#b45309'] },
  '工場用品・作業用品': { icon: '🧰', gradient: ['#8b5cf6', '#6d28d9'] },
  '事務所・事務用品': { icon: '🖊️', gradient: ['#06b6d4', '#0e7490'] },
  '廃棄物・産業廃棄物': { icon: '♻️', gradient: ['#10b981', '#047857'] },
  '飲料・福利・接待': { icon: '☕', gradient: ['#f97316', '#c2410c'] },
  '手数料・銀行・郵送': { icon: '🏦', gradient: ['#64748b', '#334155'] },
  '税金・保険・行政': { icon: '🏛️', gradient: ['#ef4444', '#b91c1c'] },
  '現金補充・調整': { icon: '💴', gradient: ['#14b8a6', '#0f766e'] },
  'その他': { icon: '📋', gradient: ['#94a3b8', '#475569'] },
};

export const DEFAULT_ACCOUNT_STYLE: AccountCategoryStyle = {
  icon: '📋',
  gradient: ['#94a3b8', '#475569'],
};

export function accountCategoryStyle(majorCategory: string): AccountCategoryStyle {
  return ACCOUNT_CATEGORY_STYLES[majorCategory] ?? DEFAULT_ACCOUNT_STYLE;
}

/** 大分類セレクトの選択肢: 正典 10 分類 + データ側にだけ存在する分類 */
export function majorCategoryOptions(accounts: ExpenseAccount[]): string[] {
  const extra = accounts
    .map((a) => a.majorCategory?.trim())
    .filter((c): c is string => !!c && !CANONICAL_INDEX.has(c));
  return [...EXPENSE_MAJOR_CATEGORIES, ...Array.from(new Set(extra))];
}

/** 一括自動分類の結果メッセージ（Toast 用） */
export function formatClassifySummary(result: ExpenseClassifyResult): string {
  return `${result.classified}件を分類しました（未分類 ${result.unmatched}件）`;
}

/** 当月の YYYY-MM（年月ピッカーの既定値） */
export function currentYearMonth(now: Date = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}
