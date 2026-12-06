import type { RetentionOrderHint, RetentionProductGap } from '../api/retention';
import { gapText, isCheaper } from './customerFollow';

/**
 * 開単の「価格敏感」提示 1 行（裁定 306〔仮番〕第②便・D 稿 3xwu2rVnkAyufSAHAyg5Sh ④）の判断。JSX に条件を書かない（frontend 規則）。
 *
 * - 札の無い客・販売・記入済み・手機・読めなかった → `none`（行は空のまま・高さだけ残す＝F）
 * - どの品目を出すか: 伝票に重点品目が入っていればその中で差のいちばん大きい物、無ければこの客の品目の中で
 *   （主に売る品目＋直近 90 日に売った品目。どちらも無ければ重点品目ぜんぶ）
 * - 当社が安い（差を円に丸めて 1 以上・{@link isCheaper}）→ `lower`（A・C・E）／同じか高い → `same`（B・高い額は書かない）／相手の価格が無い → `noPrice`
 * - 今日の官網価がまだ無い朝は前の官網価で比べ、`staleDay` にその日を入れる（E「昨日の新栄で比較」）
 *
 * 単価・伝票には一切触れない（提示だけ）。
 */

export interface HintSlipLine {
  productId?: number | null;
  productName?: string | null;
}

export type OrderHintView =
  | { kind: 'none' }
  | { kind: 'loading' }
  | { kind: 'noPrice' }
  | { kind: 'same'; productName: string; rows: RetentionProductGap[] }
  | {
    kind: 'lower';
    row: RetentionProductGap;
    /** 行に出す差（−¥20） */
    gapLabel: string;
    /** 客の話（補録）で比べた */
    reported: boolean;
    /** 前の日の官網価で比べた（今日の値がまだ無い）。その日 YYYY-MM-DD */
    staleDay: string | null;
    /** 浮き層に出す表（この客の品目・差の大きい順） */
    rows: RetentionProductGap[];
    /** 「＋n ›」の n（表のうち行に出ていない数） */
    more: number;
  };

export interface OrderHintInput {
  /** 今の伝票で提示を出してよいか（仕入・未記入・PC）。判断は {@link hintAllowed} */
  allowed: boolean;
  loading: boolean;
  hint: RetentionOrderHint | null;
  lines: HintSlipLine[];
}

/** 提示を出してよい伝票か: 仕入・記入済みでない・PC・客が決まっている */
export function hintAllowed(p: { slipType?: string | null; locked: boolean; mobile: boolean; customerId?: number | null }): boolean {
  return p.slipType !== 'SALE' && !p.locked && !p.mobile && p.customerId != null;
}

const byGapDesc = (a: RetentionProductGap, b: RetentionProductGap) => b.gap - a.gap || a.productId - b.productId;

/** この客の品目の差（主に売る品目＋売った品目・無ければ全部）。差の大きい順 */
export function customerRows(hint: RetentionOrderHint): RetentionProductGap[] {
  const gaps = hint.gaps ?? [];
  const focus = new Set(hint.focusProductIds ?? []);
  const sold = new Set(hint.soldProducts ?? []);
  const own = gaps.filter(g => focus.has(g.productId) || sold.has(g.productName));
  return [...(own.length > 0 ? own : gaps)].sort(byGapDesc);
}

export function resolveOrderHint(input: OrderHintInput): OrderHintView {
  if (!input.allowed) return { kind: 'none' };
  if (input.loading) return { kind: 'loading' };
  const hint = input.hint;
  if (!hint || !hint.watched) return { kind: 'none' };
  const gaps = hint.gaps ?? [];
  if (gaps.length === 0) return { kind: 'noPrice' };

  const rows = customerRows(hint);
  const ids = new Set<number>();
  const names = new Set<string>();
  for (const l of input.lines) {
    if (l.productId != null) ids.add(l.productId);
    const n = l.productName?.trim();
    if (n) names.add(n);
  }
  const onSlip = gaps.filter(g => ids.has(g.productId) || names.has(g.productName)).sort(byGapDesc);
  const pick = onSlip[0] ?? rows[0];
  // 行に出した品目が表に無い（伝票の品目がこの客のいつもの品目でない）ときは表の頭に足す（same でも同じ・行の品目を表で確かめられるように）
  const table = rows.some(r => r.productId === pick.productId) ? rows : [pick, ...rows];
  if (!isCheaper(pick.gap)) return { kind: 'same', productName: pick.productName, rows: table };

  const g = gapText(pick.gap);
  const staleDay = pick.competitorSource !== 'REPORTED' && pick.competitorDay && pick.competitorDay < hint.today
    ? pick.competitorDay : null;
  return {
    kind: 'lower', row: pick, gapLabel: g.kind === 'cheaper' ? g.text : '', reported: pick.competitorSource === 'REPORTED', staleDay,
    rows: table, more: table.length - 1,
  };
}

/** E の言い方: 昨日なら「昨日」、それより前なら M/D */
export function staleDayLabel(day: string, today: string): { kind: 'yesterday' } | { kind: 'date'; text: string } {
  const d = new Date(`${day}T00:00:00`);
  const t = new Date(`${today}T00:00:00`);
  if (Math.round((t.getTime() - d.getTime()) / 86_400_000) === 1) return { kind: 'yesterday' };
  return { kind: 'date', text: `${d.getMonth() + 1}/${d.getDate()}` };
}

/**
 * Escape を差の表が受けてよいか。焦点が表の外の別の浮き層（商品選択の全画面窓など・position:fixed の祖先を持つ）に
 * 在るなら、その層の Escape なので触らない（PR #1820 指摘: F2 の商品選択を Esc で閉じられなくなる）。
 * 開単頁そのもの（品名の欄など）は fixed の祖先を持たない（1600×900 実測）。
 */
export function focusInOtherOverlay(active: Element | null, own: Element | null): boolean {
  if (!active || (own && own.contains(active))) return false;
  for (let n: Element | null = active; n && n !== document.body; n = n.parentElement) {
    if (n.getAttribute('aria-modal') === 'true' || getComputedStyle(n).position === 'fixed') return true;
  }
  return false;
}
