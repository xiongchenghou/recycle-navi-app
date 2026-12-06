import type { ExpenseAccountOption } from '../types';

/**
 * 小口現金の「その場で科目を足す」（V6・大王 2026-10-05）の判断。JSX に埋めず、ここで固定する。
 *
 * - 大分類は<b>既存の中から</b>選ぶ。現金そのものの科目の大分類は選ばせない（後端も断る）
 * - 同名は作らず既存を使う（判断は後端の正規化が持つ。ここでは結果の言い方だけ決める）
 */

/** 後端 `ExpenseAccountService.CASH_MOVEMENT_GROUP` と同じ。経費の科目を足してはいけない大分類 */
export const CASH_MOVEMENT_GROUP = '現金補充・調整';

/** 選べる大分類。選択肢（後端の正典順）に現れた順で重複なし・現金の大分類は除く */
export function selectableMajorCategories(accounts: readonly ExpenseAccountOption[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const a of accounts) {
    const m = (a.majorCategory ?? '').trim();
    if (!m || m === CASH_MOVEMENT_GROUP || seen.has(m)) continue;
    seen.add(m);
    out.push(m);
  }
  return out;
}

/**
 * 弾窓を開いたときの大分類の初期値: いま選んでいる科目の大分類（同じ系統を足すのが普通）。
 * 選んでいない・選べない大分類なら先頭。
 */
export function defaultMajorCategory(
  categories: readonly string[],
  accounts: readonly ExpenseAccountOption[],
  selectedAccountId: number | '',
): string {
  const selected = selectedAccountId === '' ? undefined : accounts.find((a) => a.id === selectedAccountId);
  if (selected && categories.includes(selected.majorCategory)) return selected.majorCategory;
  return categories[0] ?? '';
}

/**
 * 応答が返らなかった（時間切れ・通信断）か。**作成できている場合がある**ので、利用者へは「もう一度押せば
 * 同名は既存を使う」と伝える（後端は同名を作らず既存を返す＝再送しても重複しない）。
 */
export function isQuickCreateNoResponse(error: unknown): boolean {
  const e = error as { code?: string; response?: unknown; isAxiosError?: boolean } | null;
  if (!e || e.isAxiosError !== true) return false;
  return e.response == null && (e.code === 'ECONNABORTED' || e.code === 'ETIMEDOUT' || e.code === 'ERR_NETWORK');
}

/** 作成できる状態か（名前が空白だけ・大分類が無い・50 字超は不可。後端と同じ上限） */
export const QUICK_ACCOUNT_NAME_MAX = 50;
export function canSubmitQuickAccount(name: string, majorCategory: string): boolean {
  const trimmed = name.trim();
  return trimmed.length > 0 && trimmed.length <= QUICK_ACCOUNT_NAME_MAX && majorCategory.trim().length > 0;
}

/** 追加後の選択肢。既に居る科目（同名で既存が返った場合）は重複させない */
export function mergeAccountOption(
  accounts: readonly ExpenseAccountOption[],
  added: ExpenseAccountOption,
): ExpenseAccountOption[] {
  if (accounts.some((a) => a.id === added.id)) return [...accounts];
  return [...accounts, added];
}
