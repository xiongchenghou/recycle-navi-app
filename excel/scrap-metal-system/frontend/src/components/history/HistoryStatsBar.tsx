import { Fragment } from 'react';
import { useI18n } from '../../i18n/useI18n';
import Skeleton from '../ui/Skeleton';
import { buildStatItems, type HistoryConditionState, type HistoryStatItem, type SlipSearchSummary } from '../../utils/historySearchBar';

interface Props {
  /** 一覧の件数（読み直している間も前の値）。まだ分からないとき（初回の読み込み中・失敗）は null で、0 件とは言わない */
  total: number | null;
  summary: SlipSearchSummary | null;
  loading: boolean;
  failed: boolean;
  conditions: HistoryConditionState;
  onRetry: () => void;
  onApply: (patch: HistoryStatItem['patch']) => void;
}

/**
 * 統計条（高さ固定 40px・裁定 111）。今の条件で全部の結果を数え、押すと一覧がその数字になる。
 * 読み直している間は前の数字を薄く残す（骨架で点滅させない）。
 */
export default function HistoryStatsBar({ total, summary, loading, failed, conditions, onRetry, onApply }: Props) {
  const { t } = useI18n();
  const items = summary ? buildStatItems(summary, conditions) : [];
  const groups = (['type', 'status', 'pay', 'id', 'operator'] as const)
    .map((group) => items.filter((it) => it.group === group))
    .filter((list) => list.length > 0);

  return (
    <div
      data-testid="history-stats"
      aria-busy={loading || undefined}
      style={{ scrollbarWidth: 'none' }}
      className="system-panel mb-3 flex h-10 items-center gap-0.5 overflow-x-auto whitespace-nowrap rounded-b-xl rounded-t-none border border-line bg-surface-card px-2.5 text-[13px] tabular-nums shadow-sm"
    >
      <span data-testid="history-stats-total" className="flex-none px-2 font-bold text-content">
        {t('history.bar.stat.total', { count: total === null ? '—' : total.toLocaleString() })}
      </span>
      {failed && !summary && (
        <span role="status" data-no-jump="replace" className="flex flex-none items-center gap-2 pl-2 text-content-secondary">
          {t('history.summaryFailed')}
          <button type="button" onClick={onRetry} className="system-action rounded-md px-2 py-0.5 text-blue-600 hover:bg-surface-hover">
            {t('history.summaryRetry')}
          </button>
        </span>
      )}
      {!failed && !summary && (
        <span role="status" data-no-jump="replace" className="flex flex-none items-center gap-2 pl-2">
          <span className="sr-only">{t('history.summaryLoading')}</span>
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-4 w-32" />
          <Skeleton className="h-4 w-48" />
        </span>
      )}
      {summary && (
        <span className={`flex items-center gap-0.5 transition-opacity ${loading ? 'opacity-50' : ''}`}>
          {groups.map((list) => (
            <Fragment key={list[0].group}>
              <span className="mx-1 h-[18px] w-px flex-none bg-line" aria-hidden />
              {list.map((it) => (
                <button
                  key={it.key}
                  type="button"
                  disabled={it.disabled}
                  aria-pressed={it.on}
                  data-testid={`history-stat-${it.key}`}
                  onClick={() => onApply(it.patch)}
                  className={`system-action h-[30px] flex-none rounded-[7px] px-2 ${it.on
                    ? 'bg-blue-600 text-white'
                    : it.disabled
                      ? 'cursor-default text-content-tertiary'
                      : 'text-content hover:bg-surface-hover'}`}
                >
                  {it.name ?? (it.labelKey ? t(it.labelKey) : '')} <b className="font-semibold">{it.count.toLocaleString()}</b>
                  {it.amount !== undefined && <span className="ml-1">¥{Number(it.amount).toLocaleString()}</span>}
                </button>
              ))}
            </Fragment>
          ))}
          {summary.candidatesTruncated && (
            <span data-testid="history-stats-truncated" className="ml-2 flex-none text-xs text-amber-700 dark:text-amber-400">
              {t('history.bar.stat.truncated')}
            </span>
          )}
        </span>
      )}
    </div>
  );
}
