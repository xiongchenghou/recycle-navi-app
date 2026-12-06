import { emptySheetInput, type SheetInput } from './denominations';

const STORAGE_PREFIX = 'daily-cash-settlement-draft:v1:';
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const memoryDrafts = new Map<string, string>();
const clearedDrafts = new Set<string>();

export interface DailyCashSettlementDraft {
  savedAt: number;
  opening?: { value: string; notes?: string };
  deposit?: { sheets: SheetInput; notes: string; open: boolean };
  /** 入金の訂正は金種で直す（Q-20260926-16）。金額だけの旧い形の下書きは読まずに捨てる */
  depositEdit?: { id: number; sheets: SheetInput; notes: string };
  count?: {
    sheets: SheetInput;
    notes: string;
    open: boolean;
    reopened: boolean;
    /** null は未確定日。訂正中は、編集元の確定時刻が一致するときだけ復元する。 */
    baseClosedAt: string | null;
  };
}

function storageKey(date: string): string {
  return `${STORAGE_PREFIX}${date}`;
}

function safeSheets(value: unknown): SheetInput {
  const blank = emptySheetInput();
  if (!value || typeof value !== 'object') return blank;
  const source = value as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(blank).map((key) => [key, typeof source[key] === 'string' ? source[key] : '']),
  ) as SheetInput;
}

/**
 * 日結の一時入力はタブ単位の sessionStorage と、同一ページ寿命のメモリに置く。
 *
 * 通常は同じブラウザタブの更新・SPA 往復で戻せる。Storage が禁止された環境でも
 * SPA 往復だけはメモリから戻す。別端末や別タブへ業務メモは共有しない。日付を
 * キーに含めるので、戻る操作が連続しても別日の枚数を混ぜない。
 */
export function saveDailyCashSettlementDraft(date: string, draft: DailyCashSettlementDraft): boolean {
  const key = storageKey(date);
  const hasContent = draft.opening || draft.deposit || draft.depositEdit || draft.count;
  if (!hasContent) {
    return removeDraft(key);
  }

  const raw = JSON.stringify({ ...draft, savedAt: Date.now() });
  // Storage の成否より先に同一ページ寿命の控えを作る。禁止環境でも SPA の往復なら戻せる。
  clearedDrafts.delete(key);
  memoryDrafts.set(key, raw);
  try {
    window.sessionStorage.setItem(key, raw);
    return true;
  } catch {
    return false;
  }
}

export function loadDailyCashSettlementDraft(date: string): DailyCashSettlementDraft | null {
  const key = storageKey(date);
  // このページで保存または破棄した結果を優先する。Storage への書き込み・削除だけが
  // 失敗しても、そこに残った古い値で最新の入力や破棄を巻き戻さない。
  let raw = memoryDrafts.get(key) ?? null;
  if (!raw && !clearedDrafts.has(key)) {
    try {
      raw = window.sessionStorage.getItem(key);
    } catch {
      // SecurityError / disabled storage: 永続化された控えは利用できない。
    }
  }
  try {
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<DailyCashSettlementDraft>;
    const savedAt = parsed.savedAt;
    const age = typeof savedAt === 'number' ? Date.now() - savedAt : Number.NaN;
    if (typeof savedAt !== 'number' || !Number.isFinite(age) || age < 0 || age > MAX_AGE_MS) {
      clearDailyCashSettlementDraft(date);
      return null;
    }
    const opening = parsed.opening && typeof parsed.opening.value === 'string'
      ? {
          value: parsed.opening.value,
          notes: typeof parsed.opening.notes === 'string' ? parsed.opening.notes : '',
        }
      : undefined;
    const deposit = parsed.deposit
      ? {
          sheets: safeSheets(parsed.deposit.sheets),
          notes: typeof parsed.deposit.notes === 'string' ? parsed.deposit.notes : '',
          open: parsed.deposit.open === true,
        }
      : undefined;
    const depositEdit = parsed.depositEdit
      && Number.isSafeInteger(parsed.depositEdit.id)
      && parsed.depositEdit.sheets && typeof parsed.depositEdit.sheets === 'object'
      && typeof parsed.depositEdit.notes === 'string'
      ? {
          id: parsed.depositEdit.id,
          sheets: safeSheets(parsed.depositEdit.sheets),
          notes: parsed.depositEdit.notes,
        }
      : undefined;
    const count = parsed.count
      ? {
          sheets: safeSheets(parsed.count.sheets),
          notes: typeof parsed.count.notes === 'string' ? parsed.count.notes : '',
          open: parsed.count.open === true,
          reopened: parsed.count.reopened === true,
          baseClosedAt: typeof parsed.count.baseClosedAt === 'string' ? parsed.count.baseClosedAt : null,
        }
      : undefined;
    memoryDrafts.set(key, raw);
    return { savedAt, opening, deposit, depositEdit, count };
  } catch {
    return null;
  }
}

export function clearDailyCashSettlementDraft(date: string): void {
  removeDraft(storageKey(date));
}

function removeDraft(key: string): boolean {
  memoryDrafts.delete(key);
  try {
    window.sessionStorage.removeItem(key);
    clearedDrafts.delete(key);
    return true;
  } catch {
    // 同一ページ内では、Storage に残った値を破棄済みとして扱う。
    clearedDrafts.add(key);
    return false;
  }
}

export function clearDailyCashSettlementDraftPart(
  date: string,
  part: 'opening' | 'deposit' | 'depositEdit' | 'count',
): void {
  const current = loadDailyCashSettlementDraft(date);
  if (!current) return;
  saveDailyCashSettlementDraft(date, { ...current, [part]: undefined });
}
