import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import type { CashDailyApi } from '../../api/cashDaily';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import type { DayChangeArea, DayChangeItem, DayChanges } from '../../types/cashDaily';
import { DAY_CHANGE_FILTERS, dayChangeCounts, filterDayChanges, isCloseBoundary, moveDirection, showExpectedDelta, type DayChangeFilter } from '../../utils/cashChanges';
import { signedYen, yen } from '../../utils/cashDaily';
import { clockTime } from '../../utils/cashDailyPage';

const CHIP: Record<DayChangeArea, string> = {
  OPENING: 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300',
  REPLENISH: 'bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300',
  LEDGER: 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
  EXPENSE: 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
  SETTLE: 'bg-surface-alt text-content',
};
const DOT: Record<DayChangeArea, string> = {
  OPENING: 'border-blue-600', REPLENISH: 'border-blue-600', LEDGER: 'border-amber-600', EXPENSE: 'border-amber-600',
  SETTLE: 'border-content bg-content',
};

/**
 * 今日の変更（v3 ⑥・見るだけ）。大王 2026-10-18 草稿 案A: ページ最下部の折りたたみ、
 * 時刻・種類・取消の印・何をしたか・人・前→後・理由・あるべき残高 ±（式に入る行だけ）。最初の精算の後に赤い破線。
 * 🔴 v4（大王 2026-10-20「今日改动折一行」）: 差額があっても<b>最初は畳んだ一行</b>（10-18 の「差額があれば開く」を置き換え）。押せば開く。
 * 伝票ごとの通常の記入は出さない（サーバが返さない）。ここでは何も直せない。
 */
export default function CashChangeTimeline({ api, date, refreshKey }: {
  api: CashDailyApi; date: string; refreshKey: unknown;
}) {
  const { t } = useI18n();
  const [data, setData] = useState<DayChanges | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState<DayChangeFilter>('all');
  const [open, setOpen] = useState(false);
  const seq = useRef(0);

  const load = useCallback(() => {
    const mine = ++seq.current;
    api.getDayChanges(date)
      .then(res => { if (mine === seq.current) { setData(res); setFailed(false); } })
      .catch(() => { if (mine === seq.current) setFailed(true); });
  }, [api, date]);

  useEffect(() => { setOpen(false); setFilter('all'); setData(null); }, [date]);
  useEffect(() => { load(); }, [load, refreshKey]);

  const items = data?.items ?? [];
  const counts = dayChangeCounts(items);
  const shown = filterDayChanges(items, filter);

  const what = (it: DayChangeItem) => {
    const before = it.before !== null ? yen(it.before) : null;
    const after = it.after !== null ? yen(it.after) : it.amount !== null ? yen(it.amount) : null;
    const prefix = it.area === 'LEDGER' && it.slipNo ? `${t('cashDaily.changes.slip', { no: it.slipNo })} `
      : it.area === 'EXPENSE' && it.label ? `${it.label} `
      : it.area === 'REPLENISH' && it.label ? `${t('cashDaily.changes.movedTo', { date: it.label })} ` : '';
    const move = moveDirection(it);
    if (move) {
      const day = `${Number(move.date.slice(5, 7))}/${Number(move.date.slice(8, 10))}`;
      return <>{prefix}{yen(it.amount ?? it.before ?? it.after ?? 0)} <b>{t(move.dir === 'to' ? 'cashDaily.changes.movedTo' : 'cashDaily.changes.movedFrom', { date: day })}</b></>;
    }
    if (it.area === 'SETTLE') return it.difference !== null ? t('cashDaily.changes.difference', { amount: signedYen(it.difference) }) : '';
    if (before !== null && after !== null && !it.removal) {
      return <>{prefix}<s className="text-content-secondary">{before}</s> → {after}</>;
    }
    return `${prefix}${before ?? after ?? ''}`;
  };

  return (
    <details open={open} onToggle={e => {
      const now = (e.currentTarget as HTMLDetailsElement).open;
      if (now && !open) load();                // 開いたときに読み直す（初期資金の入力中の保存は他の再読込を起こさない）
      setOpen(now);
    }}
      className="rounded-xl border border-line bg-surface-card" data-testid="cash-changes">
      <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 px-3 py-2.5" data-testid="cash-changes-summary">
        <span aria-hidden="true" className={`inline-block w-3 text-content-secondary transition-transform motion-reduce:transition-none ${open ? 'rotate-90' : ''}`}>›</span>
        <h2 className="text-[15px] font-bold text-content">{t('cashDaily.changes.title')}</h2>
        {data && (
          <span className="text-xs tabular-nums text-content-secondary" data-testid="cash-changes-count">
            {counts.afterClose > 0
              ? t('cashDaily.changes.countWithAfter', { count: counts.total, after: counts.afterClose })
              : t('cashDaily.changes.count', { count: counts.total })}
          </span>
        )}
        <span className="text-xs text-content-secondary" data-testid="cash-changes-hint">{t('cashDaily.changes.hint')}</span>
      </summary>
      <div className="flex flex-col gap-2 px-3 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div role="group" aria-label={t('cashDaily.changes.filterLabel')} className="inline-flex flex-wrap rounded-lg bg-surface-alt p-0.5">
            {DAY_CHANGE_FILTERS.map(f => (
              <button key={f} type="button" aria-pressed={filter === f} onClick={() => setFilter(f)} data-testid={`cash-changes-filter-${f}`}
                className={`min-h-8 rounded-md px-3 text-[13px] ${filter === f ? 'bg-surface-card font-bold text-content shadow-sm' : 'text-content-secondary'}`}>
                {t(`cashDaily.changes.filter.${f}` as TranslationKey)}
              </button>
            ))}
          </div>
          <span className="rounded-md border border-line px-1.5 py-0.5 text-[11px] text-content-secondary">{t('cashDaily.changes.readOnly')}</span>
        </div>

        {failed ? (
          <p role="status" data-testid="cash-changes-error" className="flex flex-wrap items-center gap-2 text-xs font-semibold text-amber-800 dark:text-amber-200">
            <span className="flex-1">{t('cashDaily.changes.loadFailed')}</span>
            <button type="button" onClick={load} data-testid="cash-changes-retry" className="h-8 rounded-lg border border-amber-600 px-2">{t('cashDaily.retry')}</button>
          </p>
        ) : !data ? (
          <p className="text-xs text-content-secondary" role="status">{t('cashDaily.loading')}</p>
        ) : shown.length === 0 ? (
          <p data-testid="cash-changes-empty" className="rounded-lg border border-dashed border-line px-2 py-5 text-center text-sm text-content-secondary">
            {items.length === 0 ? t('cashDaily.changes.none') : t('cashDaily.changes.noneFiltered')}
          </p>
        ) : (
          <ol className="relative flex flex-col" data-testid="cash-changes-list">
            <span aria-hidden="true" className="absolute bottom-1.5 left-[52px] top-1.5 w-0.5 bg-line" />
            {shown.map((it, i) => (
              <Fragment key={`${it.at}-${it.kind}-${i}`}>
                <li data-testid="cash-change" data-kind={it.kind} data-after-close={it.afterClose || undefined}
                  className={`relative grid grid-cols-[44px_18px_minmax(0,1fr)] gap-x-2 py-2 ${it.afterClose ? 'rounded-lg bg-gradient-to-r from-red-50 to-transparent dark:from-red-950/40' : ''}`}>
                  <span className="pt-px text-right text-[13px] font-bold tabular-nums text-content">{clockTime(it.at)}</span>
                  <span aria-hidden="true" className={`relative z-[1] ml-px mt-1 h-3 w-3 rounded-full border-[2.5px] bg-surface-card ${DOT[it.area]}`} />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-1.5">
                      <span className={`whitespace-nowrap rounded px-1.5 text-[11px] font-semibold ${CHIP[it.area]}`}>{t(`cashDaily.changes.area.${it.area}` as TranslationKey)}</span>
                      {it.removal && <span className="whitespace-nowrap rounded bg-red-50 px-1.5 text-[11px] font-semibold text-red-700 dark:bg-red-950/40 dark:text-red-300" data-testid="cash-change-removal">{t('cashDaily.changes.removal')}</span>}
                      <span className="font-semibold text-content">{t(`cashDaily.changes.kind.${it.kind}` as TranslationKey)}</span>
                      {it.by && <span className="text-xs text-content-secondary">{it.by}</span>}
                    </div>
                    <div className="mt-0.5 text-[13px] tabular-nums text-content" data-testid="cash-change-what">{what(it)}</div>
                    {it.reason && (
                      <div data-no-jump="initial" className="mt-1 inline-block max-w-full rounded-md bg-surface-alt px-2 py-0.5 text-xs text-content" data-testid="cash-change-reason">
                        <span className="mr-2 text-content-secondary">{t('cashDaily.changes.reason')}</span>{it.reason}
                      </div>
                    )}
                    {showExpectedDelta(it) && (
                      <div data-testid="cash-change-delta"
                        className={`mt-1 text-xs font-semibold tabular-nums ${it.expectedDelta > 0 ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}>
                        {t('cashDaily.changes.delta', { amount: signedYen(it.expectedDelta) })}
                      </div>
                    )}
                  </div>
                </li>
                {isCloseBoundary(it, filter) && (
                  <li data-testid="cash-changes-boundary" className="my-1.5 flex items-center gap-2 text-xs font-bold text-red-700 before:h-0 before:flex-1 before:border-t-2 before:border-dashed before:border-red-600 after:h-0 after:flex-1 after:border-t-2 after:border-dashed after:border-red-600 dark:text-red-300">
                    {t('cashDaily.changes.boundary', { count: counts.afterClose })}
                  </li>
                )}
              </Fragment>
            ))}
          </ol>
        )}
        <p className="text-xs text-content-secondary">{t('cashDaily.changes.foot')}</p>
      </div>
    </details>
  );
}
