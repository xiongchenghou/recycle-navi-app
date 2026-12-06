import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  operatorAdminApi,
  type ChangeEventsResponse,
  type LoginEventsResponse,
} from '../../api/operators';
import { useI18n } from '../../i18n/useI18n';
import { Skeleton } from '../ui';
import LoadFailedPanel from '../ui/LoadFailedPanel';
import Segmented from '../ui/Segmented';
import {
  changeActionLabel,
  changeDetail,
  filterChangeEvents,
  formatStamp,
  loginResultLabel,
  loginResultTone,
  newDeviceSummaryKey,
  recordsSinceLabel,
  type ResultTone,
} from '../../utils/operatorAdmin';

/**
 * ログイン記録・変更の記録（裁定 305〔仮番〕・D 稿 ⑦⑧）。
 * 読めなかったときは「0 件」と言わない（記録が消えたわけではない）。
 */

const TONE: Record<ResultTone, string> = {
  ok: 'text-content-secondary',
  ng: 'accent-red font-semibold',
  lock: 'accent-amber font-semibold',
  out: 'text-content-tertiary',
};

type Period = 1 | 7 | 30;
type ResultFilter = 'all' | 'failures';

export function LoginRecordsTab({ lockedPeople, operator, onClearOperator }: {
  /** 一覧と同じ便で取った「いま締め出し中の人数」 */
  lockedPeople: number;
  /** 詳細の「この人の記録」から来たとき＝その人だけ。札の ✕ で全員へ戻す */
  operator?: { id: number; name: string } | null;
  onClearOperator?: () => void;
}) {
  const operatorId = operator?.id ?? null;
  const { t } = useI18n();
  const [days, setDays] = useState<Period>(7);
  const [filter, setFilter] = useState<ResultFilter>('all');
  const [data, setData] = useState<LoginEventsResponse | null>(null);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    operatorAdminApi.loginEvents({ days, failuresOnly: filter === 'failures', operatorId: operatorId ?? undefined })
      .then(res => setData(res.data))
      .catch(() => setFailed(true));
  }, [days, filter, operatorId]);
  useEffect(() => { load(); }, [load]);

  const summary = data?.summary;
  const slackKey = summary ? newDeviceSummaryKey(summary.newDevices, summary.newDevicesNotified) : null;

  return (
    <div className="space-y-3" data-testid="operator-logins-tab">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<`${Period}`>
          value={`${days}` as `${Period}`}
          ariaLabel={t('operators.logins.period.aria')}
          testId="operator-logins-period"
          options={[
            { value: '1', label: t('operators.logins.period.1') },
            { value: '7', label: t('operators.logins.period.7') },
            { value: '30', label: t('operators.logins.period.30') },
          ]}
          onChange={v => setDays(Number(v) as Period)}
        />
        <Segmented<ResultFilter>
          value={filter}
          ariaLabel={t('operators.logins.filter.aria')}
          testId="operator-logins-filter"
          options={[
            { value: 'all', label: t('operators.logins.filter.all') },
            { value: 'failures', label: t('operators.logins.filter.failures') },
          ]}
          onChange={setFilter}
        />
        {operator && (
          <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/10 py-0.5 pl-3 pr-1 text-xs font-medium text-blue-700 dark:text-blue-300"
            data-testid="operator-logins-person">
            {t('operators.logins.onlyPerson', { name: operator.name })}
            {onClearOperator && (
              <button type="button" onClick={onClearOperator} aria-label={t('operators.logins.showEveryone')}
                data-testid="operator-logins-person-clear"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-blue-500/15 max-md:h-touch max-md:w-touch">
                <span aria-hidden="true">✕</span>
              </button>
            )}
          </span>
        )}
      </div>

      {/* 摘要は高さを先に取る（読み込み前後で表が動かない・111） */}
      <div className="flex min-h-[2.25rem] flex-wrap items-center gap-x-5 gap-y-1 text-sm" data-testid="operator-logins-summary">
        {summary && <>
          <span className="text-content-secondary">{t('operators.logins.sum.success')} <b className="tabular-nums text-content">{summary.success}</b></span>
          <span className="text-content-secondary">{t('operators.logins.sum.failed')} <b className={`tabular-nums ${summary.failed > 0 ? 'accent-red' : 'text-content'}`}>{summary.failed}</b></span>
          <span className="text-content-secondary">{t('operators.logins.sum.locked')} <b className={`tabular-nums ${lockedPeople > 0 ? 'accent-amber' : 'text-content'}`}>{t('operators.logins.sum.lockedUnit', { n: lockedPeople })}</b></span>
          <span className="text-content-secondary">
            {t('operators.logins.sum.newDevices')} <b className="tabular-nums text-content">{summary.newDevices}</b>
            {slackKey && <span className="ml-1 text-xs text-content-tertiary">{t(slackKey)}</span>}
          </span>
        </>}
      </div>

      {failed && !data ? (
        <LoadFailedPanel onRetry={load} message={t('operators.records.loadFailed')} testId="operator-logins-failed" />
      ) : !data ? (
        <div className="space-y-2" aria-busy="true">{[1, 2, 3].map(i => <Skeleton key={i} className="h-10 rounded-lg" />)}</div>
      ) : data.events.length === 0 ? (
        <p className="py-10 text-center text-sm text-content-tertiary" data-testid="operator-logins-empty">{t(filter === 'failures' ? 'operators.logins.emptyFailures' : 'operators.logins.empty')}</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface-card">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-surface-alt text-xs text-content-tertiary">
              <tr>
                <th className="px-3 py-2 text-left font-medium">{t('operators.logins.col.time')}</th>
                <th className="px-3 py-2 text-left font-medium">{t('operators.logins.col.operator')}</th>
                <th className="px-3 py-2 text-left font-medium">{t('operators.logins.col.result')}</th>
                <th className="px-3 py-2 text-left font-medium">{t('operators.logins.col.device')}</th>
                <th className="px-3 py-2 text-left font-medium">{t('operators.logins.col.ip')}</th>
              </tr>
            </thead>
            <tbody>
              {data.events.map(e => (
                <tr key={e.id} className="border-t border-line" data-testid="operator-login-row">
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-content-secondary">{formatStamp(e.occurredAt)}</td>
                  <td className="px-3 py-2 text-content">{e.operatorName ?? t('operators.logins.unknownOperator')}</td>
                  <td className={`px-3 py-2 ${TONE[loginResultTone(e.result)]}`}>
                    {loginResultLabel(e, t)}
                    {e.result === 'FORCED_LOGOUT' && e.actorName && <span className="ml-1 text-xs">{t('operators.logins.byActor', { name: e.actorName })}</span>}
                  </td>
                  <td className="px-3 py-2 text-content-secondary">
                    {e.device ?? '—'}
                    {e.newDevice && <span data-no-jump="initial" className="ml-1.5 rounded bg-amber-500/15 px-1 text-[11px] font-semibold accent-amber">{t('operators.detail.newDevice')}</span>}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs text-content-tertiary">{e.ip ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-[11px] text-content-tertiary">
        {t('operators.logins.retention')} {data && recordsSinceLabel(data.since, t)}
      </p>
    </div>
  );
}

export function ChangeRecordsTab({ operator, onClearOperator }: {
  /** 詳細の「この人の記録」から来たとき＝その人だけを ID で取る（ID を後から変えた人の旧い記録も入る・全員の最新 500 件に埋もれない） */
  operator?: { id: number; name: string } | null;
  onClearOperator?: () => void;
} = {}) {
  const operatorId = operator?.id ?? null;
  const { t } = useI18n();
  const [data, setData] = useState<ChangeEventsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');

  const load = useCallback(() => {
    setFailed(false);
    operatorAdminApi.changeEvents({ limit: 500, operatorId: operatorId ?? undefined })
      .then(res => setData(res.data))
      .catch(() => setFailed(true));
  }, [operatorId]);
  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => filterChangeEvents(data?.events ?? [], query), [data, query]);

  return (
    <div className="space-y-3" data-testid="operator-changes-tab">
      <div className="flex flex-wrap items-center gap-3">
        <input
          type="search"
          value={query}
          onChange={e => setQuery(e.target.value)}
          placeholder={t('operators.changes.search')}
          aria-label={t('operators.changes.search')}
          data-testid="operator-changes-search"
          className="system-field w-full max-w-xs rounded-lg border border-line bg-surface-card px-3 py-2 text-sm text-content max-md:min-h-touch"
        />
        {operator && (
          <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/10 py-0.5 pl-3 pr-1 text-xs font-medium text-blue-700 dark:text-blue-300"
            data-testid="operator-changes-person">
            {t('operators.logins.onlyPerson', { name: operator.name })}
            {onClearOperator && (
              <button type="button" onClick={onClearOperator} aria-label={t('operators.logins.showEveryone')}
                data-testid="operator-changes-person-clear"
                className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-blue-500/15 max-md:h-touch max-md:w-touch">
                <span aria-hidden="true">✕</span>
              </button>
            )}
          </span>
        )}
        <span className="text-xs text-content-tertiary">{t('operators.changes.note')}</span>
      </div>
      {failed && !data ? (
        <LoadFailedPanel onRetry={load} message={t('operators.records.loadFailed')} testId="operator-changes-failed" />
      ) : !data ? (
        <div className="space-y-2" aria-busy="true">{[1, 2, 3].map(i => <Skeleton key={i} className="h-10 rounded-lg" />)}</div>
      ) : rows.length === 0 ? (
        <p className="py-10 text-center text-sm text-content-tertiary" data-testid="operator-changes-empty">
          {data.events.length === 0 ? t('operators.changes.empty') : t('operators.changes.noMatch', { q: query })}
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface-card">
          <table className="w-full min-w-[640px] text-sm">
            <thead className="bg-surface-alt text-xs text-content-tertiary">
              <tr>
                <th className="px-3 py-2 text-left font-medium">{t('operators.changes.col.time')}</th>
                <th className="px-3 py-2 text-left font-medium">{t('operators.changes.col.actor')}</th>
                <th className="px-3 py-2 text-left font-medium">{t('operators.changes.col.target')}</th>
                <th className="px-3 py-2 text-left font-medium">{t('operators.changes.col.action')}</th>
                <th className="px-3 py-2 text-left font-medium">{t('operators.changes.col.detail')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(e => (
                <tr key={e.id} className="border-t border-line" data-testid="operator-change-row">
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums text-content-secondary">{formatStamp(e.occurredAt)}</td>
                  <td className="px-3 py-2 text-content">{e.actorName ?? '—'}</td>
                  <td className="px-3 py-2 text-content">{e.targetName ?? '—'}</td>
                  <td className="px-3 py-2 font-medium text-content">{changeActionLabel(e.action, t)}</td>
                  <td className="px-3 py-2 text-content-secondary">{changeDetail(e, t) || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {data && <p className="text-[11px] text-content-tertiary">{recordsSinceLabel(data.since, t)}</p>}
    </div>
  );
}
