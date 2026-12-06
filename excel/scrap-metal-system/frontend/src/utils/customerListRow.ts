/**
 * 顧客一覧 v10（裁定 170〔仮番〕・大王 2026-11-01・草稿 3rXkrTkx87PYGp7sBFVbE4）の判断を画面から出したもの。
 * JSX はここが返した値を並べるだけ（判断を JSX に埋めない・並行窓口の作法 ⑦）。
 */

import type { Customer } from '../types';
import { toHalfWidthNum } from './toHalfWidth';

/**
 * 検索欄 1 つの語を後端の 2 つの引数へ分ける。
 * 数字だけで 4 桁まで＝車号（完全一致）。それ以外（5 桁以上の電話・登録番号・氏名・かな）は `name` へ。
 * 電話・登録番号・ふりがなの照合は後端（`CustomerService.advancedWrapper`）がする。
 */
export function splitCustomerQuery(raw: string): { plateNo: string; customerName: string } {
  const text = raw.trim();
  const half = toHalfWidthNum(text);
  if (/^\d{1,4}$/.test(half)) return { plateNo: half, customerName: '' };
  return { plateNo: '', customerName: text };
}

export type RecentLabel =
  | { kind: 'never' }
  | { kind: 'today' }
  | { kind: 'days'; days: number; old: boolean };

/** 「最近」列: 一度も取引が無い＝「—」・今日・○日前（1 年を超えたら灰）。日付は JST の暦日で数える */
export function recentLabel(lastTransactionAt: string | null | undefined, now: Date = new Date()): RecentLabel {
  if (!lastTransactionAt) return { kind: 'never' };
  const day = lastTransactionAt.slice(0, 10);
  const then = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)));
  if (Number.isNaN(then)) return { kind: 'never' };
  const today = jstDay(now);
  const days = Math.max(0, Math.round((today - then) / 86_400_000));
  if (days === 0) return { kind: 'today' };
  return { kind: 'days', days, old: days > 365 };
}

function jstDay(now: Date): number {
  const jst = new Date(now.getTime() + 9 * 3_600_000);
  return Date.UTC(jst.getUTCFullYear(), jst.getUTCMonth(), jst.getUTCDate());
}

/** 今日（JST）作った顧客か。NEW の札に使う */
export function isCreatedToday(createdAt: string | null | undefined, now: Date = new Date()): boolean {
  if (!createdAt) return false;
  const day = createdAt.slice(0, 10);
  const jst = new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 10);
  return day === jst;
}

export type NameChipKind = 'new' | 'corporate' | 'monthly' | 'sale' | 'invoiceOk' | 'invoiceUnknown' | 'former' | 'memo' | 'test';

export interface NameChip {
  kind: NameChipKind;
  /** hover で見せる全文（月結の条件・登録番号・旧名・特徴メモ）。無ければ札の説明だけ */
  detail?: string;
}

/**
 * 名前の後ろの小札（草稿の並び: NEW・法人・月結・売り先・T・旧名・メモ・テスト）。
 * 空いた列を札へ畳むので、行の高さは札が何枚でも 1 行のまま（札は折り返さず、溢れたら名前と一緒に省略）。
 */
export function customerNameChips(
  c: Pick<Customer, 'createdAt' | 'corporate' | 'defaultPaymentMethod' | 'isSalesPartner' | 'invoiceRegistration'
    | 'invoiceRegistrationStatus' | 'matchedFormerIdentity' | 'formerName' | 'formerPlateNo' | 'features' | 'isTest'>,
  options: { monthlyTerms?: string | null; now?: Date } = {},
): NameChip[] {
  const chips: NameChip[] = [];
  if (isCreatedToday(c.createdAt, options.now)) chips.push({ kind: 'new' });
  if (c.corporate) chips.push({ kind: 'corporate' });
  if (c.defaultPaymentMethod === 'MONTHLY') chips.push({ kind: 'monthly', detail: options.monthlyTerms ?? undefined });
  if (c.isSalesPartner) chips.push({ kind: 'sale' });
  if (c.invoiceRegistration) {
    // 国税庁で引けなかった番号だけ「T?」。未照会（手入力・CSV）は番号があるので「T✓」と同じ扱いにしない理由が無い
    chips.push({
      kind: c.invoiceRegistrationStatus === 'VERIFIED_NOT_FOUND' ? 'invoiceUnknown' : 'invoiceOk',
      detail: c.invoiceRegistration,
    });
  }
  if (c.matchedFormerIdentity) {
    chips.push({ kind: 'former', detail: [c.formerName, c.formerPlateNo].filter(Boolean).join('／') || undefined });
  }
  if (c.features && c.features.trim()) chips.push({ kind: 'memo', detail: c.features.trim() });
  if (c.isTest) chips.push({ kind: 'test' });
  return chips;
}

/** 「列」で出し入れできない列（無いと行が誰か分からない・操作できない） */
export const FIXED_COLUMNS: readonly string[] = ['name', 'actions'];

/**
 * 既定で畳む列（裁定 170: 登録日・本人確認・特徴。登録番号・支払条件は名前の後ろの札「T✓」「月結」へ移したので畳む）。
 * どれも「列」で戻せる＝機能は消していない。
 */
export const DEFAULT_HIDDEN_COLUMNS: readonly string[] = [
  'createdAt', 'idDocument', 'features', 'invoiceRegistration', 'purchaseTerms',
];

const HIDDEN_KEY_PREFIX = 'cm-column-hidden';

/** 人ごとに覚える（同じ PC を何人かで使う）。ログイン ID が無ければ端末で 1 つ */
export function hiddenColumnsKey(loginCode: string | null | undefined): string {
  return loginCode ? `${HIDDEN_KEY_PREFIX}:${loginCode}` : HIDDEN_KEY_PREFIX;
}

/** 覚えた畳み方を読む。壊れていたら既定。知らない列 id・出し入れできない列は捨てる */
export function loadHiddenColumns(loginCode: string | null | undefined, knownIds: readonly string[]): string[] {
  try {
    const raw = localStorage.getItem(hiddenColumnsKey(loginCode));
    if (raw != null) {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((id): id is string =>
          typeof id === 'string' && knownIds.includes(id) && !FIXED_COLUMNS.includes(id));
      }
    }
  } catch { /* 読めない端末（プライベート窓など）は既定で出す */ }
  return DEFAULT_HIDDEN_COLUMNS.filter((id) => knownIds.includes(id));
}

export function saveHiddenColumns(loginCode: string | null | undefined, hidden: readonly string[]): void {
  try {
    localStorage.setItem(hiddenColumnsKey(loginCode), JSON.stringify(hidden));
  } catch { /* 覚えられなくても今の画面には効いている */ }
}

/** 1 列の出し入れ。出し入れできない列は触らない */
export function toggleHiddenColumn(hidden: readonly string[], id: string): string[] {
  if (FIXED_COLUMNS.includes(id)) return [...hidden];
  return hidden.includes(id) ? hidden.filter((h) => h !== id) : [...hidden, id];
}
