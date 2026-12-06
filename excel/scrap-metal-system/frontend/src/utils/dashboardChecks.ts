import type { TranslationKey } from '../i18n/types';
import type { PayableSummary, SyncHealthSummary } from '../types';
import type { ReceivableSummary } from '../api/payments';
import type { PriceAlert } from '../api/marketPrices';
import { shouldShowPayLaterBanner, type PayLaterSummary } from './payLater';

/** 首頁の横幅の出す・出さないを決める要求（等齐して一度に画く・裁定 111 ④・稿 E ③） */
export interface DashboardCheckValues {
  payable: PayableSummary | null;
  receivable: ReceivableSummary | null;
  payLater: PayLaterSummary | null;
  printFailed: number;
  sync: SyncHealthSummary | null;
  alerts: PriceAlert[];
}
export type DashboardCheckKey = keyof DashboardCheckValues;

export const EMPTY_CHECKS: DashboardCheckValues = { payable: null, receivable: null, payLater: null, printFailed: 0, sync: null, alerts: [] };

export const CHECK_NAME_KEY: Record<DashboardCheckKey, TranslationKey> = {
  payable: 'dashboard.checks.name.payable',
  receivable: 'dashboard.checks.name.receivable',
  payLater: 'dashboard.checks.name.payLater',
  printFailed: 'dashboard.checks.name.printFailed',
  sync: 'dashboard.checks.name.sync',
  alerts: 'dashboard.checks.name.alerts',
};

/** 同期の横幅を出すか（通常の横幅と再確認の結果で口径を割らない） */
export function needsSyncBanner(s: SyncHealthSummary | null): boolean {
  return s != null && (s.todayStatus !== 'OK' || s.unresolvedAlertDays > 0);
}

export interface CheckFinding {
  key: DashboardCheckKey;
  labelKey: TranslationKey;
  count?: number;
  /** 売掛の未回収は元の横幅と同じく金額で言う（表示の桁区切りは画面の言語で） */
  amount?: number;
  to: string;
}

/**
 * 再確認で読めた値のうち、人が動くべきもの。空なら「✓ 問題なし」。
 * 元の横幅が出る値（買掛 `shouldShowPayableBanner`・売掛 `openTotal > 0`）で空にしない
 * —— 再確認の値は横幅へ差し込まない（裁定 111）ので、ここで黙るとその場のどこにも出ない。
 * 元伝票を失った債務は未払の集計の外（後端 `findDetachedOpen`）なので、期限切れがあっても別に言う。
 */
export function findingsOf(v: Partial<DashboardCheckValues>, printQueueUrl: string): CheckFinding[] {
  const out: CheckFinding[] = [];
  if (v.payable && v.payable.overdueCount > 0) out.push({ key: 'payable', labelKey: 'dashboard.checks.found.payableOverdue', count: v.payable.overdueCount, to: '/payables' });
  else if (v.payable && v.payable.dueTodayCount > 0) out.push({ key: 'payable', labelKey: 'dashboard.checks.found.payableDue', count: v.payable.dueTodayCount, to: '/payables' });
  else if (v.payable && v.payable.unpaidCount + v.payable.partialCount > 0) out.push({ key: 'payable', labelKey: 'dashboard.checks.found.payableOpen', count: v.payable.unpaidCount + v.payable.partialCount, to: '/payables' });
  if ((v.payable?.detachedCount ?? 0) > 0) out.push({ key: 'payable', labelKey: 'dashboard.checks.found.payableDetached', count: v.payable!.detachedCount, to: '/payables' });
  if (v.receivable && v.receivable.overdueCount > 0) out.push({ key: 'receivable', labelKey: 'dashboard.checks.found.receivable', count: v.receivable.overdueCount, to: '/receivables' });
  else if (v.receivable && v.receivable.openTotal > 0) out.push({ key: 'receivable', labelKey: 'dashboard.checks.found.receivableOpen', amount: v.receivable.openTotal, to: '/receivables' });
  if (shouldShowPayLaterBanner(v.payLater)) out.push({ key: 'payLater', labelKey: 'dashboard.checks.found.payLater', count: v.payLater!.dueToday + v.payLater!.overdue, to: '/pay-later' });
  if ((v.printFailed ?? 0) > 0) out.push({ key: 'printFailed', labelKey: 'dashboard.checks.found.printFailed', count: v.printFailed, to: printQueueUrl });
  if (needsSyncBanner(v.sync ?? null)) out.push({ key: 'sync', labelKey: 'dashboard.checks.found.sync', to: '/sync-health' });
  if ((v.alerts?.length ?? 0) > 0) out.push({ key: 'alerts', labelKey: 'dashboard.checks.found.alerts', count: v.alerts!.length, to: '/products' });
  return out;
}
