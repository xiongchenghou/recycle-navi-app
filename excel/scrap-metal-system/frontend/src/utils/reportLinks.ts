/**
 * ホーム「詳しく」→ 統計レポートの入口（首页改版 D 草稿 DWEqpf2Bcgwf6Q75UatJiv）。
 * 選んだ期間を持ったまま開く: `/reports?tab=daily&from=YYYY-MM-DD&to=YYYY-MM-DD`。
 * 読めない値は黙って既定（今日・今月）へ落とす（壊れた URL で頁を落とさない）。
 */

export type ReportTab = 'daily' | 'monthly' | 'customer' | 'margin' | 'copper';
export const REPORT_TABS: ReportTab[] = ['daily', 'monthly', 'customer', 'margin', 'copper'];

const ISO = /^\d{4}-\d{2}-\d{2}$/;

export function buildReportUrl(tab: ReportTab, range: { from?: string; to?: string }): string {
  const q = new URLSearchParams({ tab });
  if (range.from) q.set('from', range.from);
  if (range.to) q.set('to', range.to);
  return `/reports?${q.toString()}`;
}

export function readReportLinkParams(params: URLSearchParams, defaults: { today: string; monthStart: string }) {
  const rawTab = params.get('tab');
  const tab: ReportTab = REPORT_TABS.includes(rawTab as ReportTab) ? (rawTab as ReportTab) : 'daily';
  const rawFrom = params.get('from');
  const rawTo = params.get('to');
  const from = rawFrom && ISO.test(rawFrom) ? rawFrom : null;
  const to = rawTo && ISO.test(rawTo) ? rawTo : null;
  // 日別は 1 日だけ: 期間の終わり（今日を含む期間なら今日）
  const date = to ?? from ?? defaults.today;
  // 月別は期間の終わりの月
  const anchor = to ?? from ?? defaults.today;
  return {
    tab,
    date,
    year: Number(anchor.slice(0, 4)),
    month: Number(anchor.slice(5, 7)),
    from: from ?? defaults.monthStart,
    to: to ?? defaults.today,
  };
}
