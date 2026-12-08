import type { ExcelGroupView, ExcelLedgerScreen, ExcelRowView } from '../api/excelSaleLedger';
import { groupKey } from './saleInspection';

/**
 * Excel「売鉄記録」表との照合（裁定 307〔仮番〕）の判断。画面は並べるだけ（判断を JSX に書かない）。
 * 後端の status / blockedReason / needs / appliedKind をそのまま読み、ここで 1 つの札に畳む。
 */

/** 一覧の Excel 列の札 */
export type ExcelChipKind =
  | 'ok'        // Excel と同じ（設定済み・元から同じ）
  | 'auto'      // Excel の値で自動に設定した
  | 'review'    // 人が見る（入れ替わり・中身が変わった・削除の疑い・重複）
  | 'buyer'     // Excel の会社名がどの買主か分からない
  | 'manual'    // 伝票を手で直してあり、Excel と違う（どちらを採るか選ぶ）
  | 'kept'      // 手で直した値を残すと選んだ
  | 'noslip'    // Excel に在るが伝票が無い
  | 'product'   // 品目が合わない・同じ品目が複数行・分割した行
  | 'unknown'   // 重さが読めない
  | 'paid'      // 入金済で錠（触らない）
  | 'locked'    // 確定済・その他の錠（触らない）
  | 'none'      // Excel から届いていない
  | 'waiting'   // この伝票の行は無いが、同じ日に買主の分からない Excel の組が在る（結べば合うかもしれない）
  | 'before';   // 帳簿の起点より前（照合しない）

/** 人が押す必要がある札（要確認に数える） */
export const EXCEL_ACTION_CHIPS: ReadonlySet<ExcelChipKind> = new Set(['review', 'buyer', 'manual']);

const BLOCK_CHIP: Record<string, ExcelChipKind> = {
  BUYER_UNKNOWN: 'buyer',
  REVIEW: 'review',
  SUSPECT: 'review',
  HAND_DIFF: 'manual',
  KEPT_MANUAL: 'kept',
  NO_SLIP: 'noslip',
  PRODUCT_MISMATCH: 'product',
  SAME_PRODUCT_ROWS: 'product',
  SPLIT_LINES: 'product',
  UNREADABLE: 'unknown',
  PAID_LOCKED: 'paid',
  CHECKED_LOCKED: 'locked',
  OTHER_LOCKED: 'locked',
};

export function excelChipOf(g: ExcelGroupView | undefined, date: string, ledgerStart: string | undefined,
                            unknownBuyerDates?: ReadonlySet<string>): ExcelChipKind {
  if (ledgerStart && date < ledgerStart) return 'before';
  // 同じ日に買主の分からない組が在るなら「未着」は嘘になり得る（それがこの伝票の行かもしれない）
  if (!g) return unknownBuyerDates?.has(date) ? 'waiting' : 'none';
  const needs = g.needs ?? [];
  if (needs.includes('BUYER_UNKNOWN')) return 'buyer';
  if (needs.includes('REVIEW') || needs.includes('SUSPECT_DELETED') || needs.includes('DUPLICATE')) return 'review';
  if (needs.includes('HAND_DIFF')) return 'manual';
  if (g.appliedKind === 'KEEP_MANUAL') return 'kept';
  const blocked = g.blockedReason ? BLOCK_CHIP[g.blockedReason] : undefined;
  if (blocked) return blocked;
  if (g.appliedKind === 'APPLIED') return 'auto';
  if (g.appliedKind === 'ALREADY_EQUAL' || g.status === 'MATCHED') return 'ok';
  if (g.status === 'NO_SLIP') return 'noslip';
  if (g.status === 'WEIGHT_UNKNOWN') return 'unknown';
  if (g.status === 'EXCEL_ONLY_PRODUCT' || g.status === 'SYSTEM_ONLY_PRODUCT') return 'product';
  if (g.status === 'BUYER_UNKNOWN') return 'buyer';
  if (g.status === 'SUSPECT') return 'review';
  return 'ok';
}

/** 頁頭の「Excel 最終受信」の席の状態 */
export type ExcelSlotState = 'loading' | 'fail' | 'never' | 'today' | 'notYet';

export function excelSlotState(screen: ExcelLedgerScreen | null, loading: boolean, failed: boolean, today: string): ExcelSlotState {
  if (failed) return 'fail';
  if (!screen) return loading ? 'loading' : 'fail';
  const at = screen.lastReceived?.at;
  if (!at) return 'never';
  return at.slice(0, 10) === today ? 'today' : 'notYet';
}

/** 「2026-12-08T15:04:05」→「12/08 15:04」。今日なら時刻だけ */
export function excelReceivedText(at: string | null | undefined, today: string): string {
  if (!at) return '';
  const d = at.slice(0, 10);
  const hm = at.slice(11, 16);
  if (d === today) return hm;
  return `${d.slice(5, 7)}/${d.slice(8, 10)} ${hm}`.trim();
}

/** 買主の分からない Excel の組が在る日 */
export function excelUnknownBuyerDates(groups: readonly ExcelGroupView[]): Set<string> {
  return new Set(groups.filter(g => g.buyerId == null).map(g => g.date));
}

/** 期間の組を (日, 買主) の key で引く。買主が分からない組は引けない（一覧の幽霊行で出す） */
export function excelGroupIndex(groups: readonly ExcelGroupView[]): Map<string, ExcelGroupView> {
  const map = new Map<string, ExcelGroupView>();
  for (const g of groups) if (g.buyerId != null) map.set(groupKey(g.date, g.buyerId), g);
  return map;
}

/**
 * 伝票の組が無い Excel の組（買主が分からない・伝票が無い）。日付の新しい順。
 * 伝票の組の key に在るものは外す（そちらの行の札で言う）。
 */
export function excelGhostGroups(groups: readonly ExcelGroupView[], slipKeys: ReadonlySet<string>): ExcelGroupView[] {
  return groups
    .filter(g => g.buyerId == null || !slipKeys.has(groupKey(g.date, g.buyerId)))
    .sort((a, b) => (a.date === b.date ? (a.companyName ?? '').localeCompare(b.companyName ?? '') : a.date < b.date ? 1 : -1));
}

/** 要確認の窓の区分 */
export type ExcelReviewKind = 'buyer' | 'review' | 'duplicate' | 'deleted' | 'manual';

export interface ExcelReviewItem {
  kind: ExcelReviewKind;
  key: string;
  group: ExcelGroupView;
  /** review / duplicate / deleted のとき対象の行 */
  rows: ExcelRowView[];
}

/**
 * 要確認の窓の中身。会社名が分からない組は会社名ごとに 1 件へまとめる（1 回結べば全部の日が分かる）。
 * 1 つの組が複数の区分に当たれば、区分ごとに 1 件ずつ出す。
 */
export function excelReviewItems(groups: readonly ExcelGroupView[]): ExcelReviewItem[] {
  const out: ExcelReviewItem[] = [];
  const seenCompany = new Set<string>();
  const sorted = [...groups].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  for (const g of sorted) {
    const needs = g.needs ?? [];
    const base = `${g.date}|${g.companyKey}`;
    if (needs.includes('BUYER_UNKNOWN') && !seenCompany.has(g.companyKey)) {
      seenCompany.add(g.companyKey);
      out.push({ kind: 'buyer', key: `buyer|${g.companyKey}`, group: g, rows: [] });
    }
    // 「この内容で正しい」は保留の版（pendingReason）にしか効かない。重なった行は別の区分で「この本の行を数えない」を選ぶ
    const reviewRows = g.rows.filter(r => r.pendingReason);
    if (needs.includes('REVIEW') && reviewRows.length > 0) out.push({ kind: 'review', key: `review|${base}`, group: g, rows: reviewRows });
    const dupRows = g.rows.filter(r => r.duplicate);
    if (needs.includes('DUPLICATE') && dupRows.length > 0) out.push({ kind: 'duplicate', key: `duplicate|${base}`, group: g, rows: dupRows });
    const deleted = g.rows.filter(r => r.state === 'SUSPECT_DELETED');
    if (needs.includes('SUSPECT_DELETED') && deleted.length > 0) out.push({ kind: 'deleted', key: `deleted|${base}`, group: g, rows: deleted });
    if (needs.includes('HAND_DIFF') && g.buyerId != null) out.push({ kind: 'manual', key: `manual|${base}`, group: g, rows: [] });
  }
  return out;
}

/** Excel にだけ在る行を押して要確認の窓を開くか。窓と同じ判定（excelReviewItems）を使い、開いて「何も無い」と言わない */
export function excelGhostOpensReview(g: ExcelGroupView): boolean {
  return excelReviewItems([g]).length > 0;
}

export const EXCEL_REVIEW_KINDS: readonly ExcelReviewKind[] = ['buyer', 'review', 'duplicate', 'deleted', 'manual'];

/** 抽屉の Excel 段の一言（何をしたか／なぜしなかったか） */
export function excelResultKey(kind: ExcelChipKind): `saleExcel.result.${ExcelChipKind}` {
  return `saleExcel.result.${kind}`;
}

/** Excel の行の重さの合計と伝票の正味の差（kg・小数 1 桁）。どちらかが分からなければ null */
export function excelWeightDiff(g: ExcelGroupView): number | null {
  if (g.excelNetTotal == null || g.slipNetTotal == null) return null;
  return Math.round((Number(g.excelNetTotal) - Number(g.slipNetTotal)) * 10) / 10;
}
