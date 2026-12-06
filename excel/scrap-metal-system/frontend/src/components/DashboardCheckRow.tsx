import { useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useI18n } from '../i18n/useI18n';
import { buildHistoryUrl } from '../utils/historyLinks';
import { CHECK_NAME_KEY, findingsOf, type DashboardCheckKey, type DashboardCheckValues } from '../utils/dashboardChecks';
import LoadCheckFailed from './ui/LoadCheckFailed';

/**
 * 首頁の「確認できませんでした」の 1 行（稿 E ③）。失敗が無ければ何も描かない。
 * 再確認すると同じ場所で 確認中… → ✓ 問題なし／「買掛 2 件 期限切れ ［開く］」／また失敗 へ換わり、頁を離れるまで残る。
 * 最初の高さを覚えて保つ＝字が短くなっても下を動かさない（裁定 111）。
 */
export default function DashboardCheckRow({ failed, recheck, onRetry }: {
  failed: DashboardCheckKey[];
  recheck: { running: boolean; values: Partial<DashboardCheckValues> | null };
  onRetry: () => void;
}) {
  const { t, locale } = useI18n();
  const navigate = useNavigate();
  const box = useRef<HTMLDivElement>(null);
  const [minHeight, setMinHeight] = useState<number | undefined>(undefined);
  const hasResult = recheck.running || recheck.values != null;
  const show = failed.length > 0 || hasResult;
  useLayoutEffect(() => {
    if (show && minHeight === undefined && box.current) setMinHeight(box.current.offsetHeight);
  }, [show, minHeight]);
  if (!show) return null;

  const names = failed.map(k => t(CHECK_NAME_KEY[k])).join('・');
  const findings = findingsOf(recheck.values ?? {}, buildHistoryUrl({ queue: 'open' }));
  let body;
  if (recheck.running) {
    body = (
      <p role="status" className="flex h-full min-h-10 items-center rounded-lg bg-surface-alt px-3 text-sm text-content-secondary">
        {t('ui.loadNotice.checking')}
      </p>
    );
  } else if (failed.length > 0) {
    body = <LoadCheckFailed testId="dashboard-check-failed" message={t('dashboard.checks.failed', { names })} onRetry={onRetry} />;
  } else if (findings.length === 0) {
    body = (
      <p role="status" className="flex h-full min-h-10 items-center rounded-lg bg-emerald-50 px-3 text-sm text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200">
        {t('ui.loadNotice.ok')}
      </p>
    );
  } else {
    body = (
      <div role="status" className="flex h-full min-h-10 items-center gap-4 overflow-x-auto whitespace-nowrap rounded-lg border border-line bg-surface-card px-3 text-sm text-content">
        {findings.map(f => (
          <span key={f.labelKey} className="inline-flex shrink-0 items-center gap-2">
            {t(f.labelKey, f.amount != null ? { amount: f.amount.toLocaleString(locale) } : f.count != null ? { count: f.count } : undefined)}
            <button type="button" onClick={() => navigate(f.to)} className="system-action font-semibold text-blue-600 dark:text-blue-400 hover:underline">
              {t('dashboard.checks.open')}
            </button>
          </span>
        ))}
      </div>
    );
  }
  return <div ref={box} data-testid="dashboard-check-row" style={{ minHeight }}>{body}</div>;
}
