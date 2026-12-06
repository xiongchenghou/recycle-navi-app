import type { DailyCashSummary } from '../types';
import type { BalanceStrip } from './cashBalanceStrip';
import type { TranslateParams, TranslationKey } from '../i18n';

type CashDayStatusT = (key: TranslationKey, params?: TranslateParams) => string;

/**
 * 締めステータス帯（DayStatusBar）の判定。
 *
 * 設計: docs/DESIGN-cash-page-redesign.md §2-2
 *
 * - 評価順は既存 DifferenceWarning と同じく stale を先に見る
 *   （cashCount.expectedTotal !== summary.expectedRemaining で stale）
 * - closed の difference は strip.kind === 'no-baseline' のとき null
 *   （初回点鈔当日 — 比べる相手の繰越がまだ無いため差額を出さない）
 */

export type CashDayStatus =
  | { kind: 'range' }
  | { kind: 'open' }
  | { kind: 'closed-stale'; closedAt: string; savedExpected: number; currentExpected: number }
  | {
      kind: 'closed';
      closedAt: string;
      closedBy: string;
      counted: number;
      expected: number;
      /** null = 初回点鈔当日（差額を出さない） */
      difference: number | null;
    };

export function deriveDayStatus(
  summary: DailyCashSummary | null,
  isRangeMode: boolean,
  strip: BalanceStrip | null
): CashDayStatus | null {
  if (summary == null) return null;
  if (isRangeMode) return { kind: 'range' };

  const cc = summary.cashCount;
  if (!cc) return { kind: 'open' };

  // stale を先に判定 — 締めた後に伝票・費用が動いた
  if (cc.expectedTotal !== summary.expectedRemaining) {
    return {
      kind: 'closed-stale',
      closedAt: cc.closedAt,
      savedExpected: cc.expectedTotal,
      currentExpected: summary.expectedRemaining,
    };
  }

  return {
    kind: 'closed',
    closedAt: cc.closedAt,
    closedBy: cc.closedBy,
    counted: cc.countedTotal,
    expected: cc.expectedTotal,
    difference: strip?.kind === 'no-baseline' ? null : cc.difference,
  };
}

/** 「次にやること」1件。target は onGo() の遷移先 */
export interface NextAction {
  id: string;
  label: string;
  target: 'deposit' | 'settlement';
}

/**
 * 「次にやること」の候補列。呼び出し側は最大 2 件表示 + 「他 N 件」。
 *
 * totalDeposits === 0 はヒューリスティック — 数字の出し方には一切影響させず、
 * ヒントの表示だけに使う（残高の名前は deriveBalanceStrip の規則だけで決まる）。
 */
export function buildNextActions(
  summary: DailyCashSummary | null,
  strip: BalanceStrip | null,
  status: CashDayStatus | null,
  t: CashDayStatusT
): NextAction[] {
  if (!summary || !status || status.kind === 'range') return [];

  const actions: NextAction[] = [];

  if (strip?.kind === 'no-baseline' && !summary.cashCount) {
    actions.push({
      id: 'no-baseline',
      label: t('ledgerTab.dayStatus.action.noBaseline'),
      target: 'settlement',
    });
  }
  // 「朝の入金が0件」は催促しない — 昨日の残りは繰越が自動で引き継ぐので、
  // 補充が無い朝はそれが正常（大王の運用定義 2026-08-07）。かつてはここで
  // 毎朝「朝の入金が1件も記録されていません」と誤った宿題を出していた
  if (summary.prevCloseWarning) {
    actions.push({
      id: 'prev-close',
      label: t('ledgerTab.dayStatus.action.prevClose'),
      target: 'settlement',
    });
  }
  if (status.kind === 'closed-stale') {
    actions.push({
      id: 'stale',
      label: t('ledgerTab.dayStatus.action.stale'),
      target: 'settlement',
    });
  }
  if (status.kind === 'open') {
    actions.push({
      id: 'not-closed',
      label: t('ledgerTab.dayStatus.action.notClosed'),
      target: 'settlement',
    });
  }
  return actions;
}
