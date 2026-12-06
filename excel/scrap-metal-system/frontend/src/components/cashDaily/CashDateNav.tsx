import { useEffect, useMemo, useRef } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { cashDayNav, cashMonthStrip, dateForMonth } from '../../utils/cashDailyPage';
import MonthButton from '../ui/MonthButton';

/**
 * 日付の移動（旧日結 ②③）: ‹ 前日｜月（押すと月を選べる）｜その月の日付条｜翌日 ›｜今日へ。
 * 未来日へは行けない。選んだ日は条の中で見える位置へ寄せる。判断は utils/cashDailyPage。
 */
export default function CashDateNav({ date, today, onGo }: { date: string; today: string; onGo: (date: string) => void }) {
  const { t, locale } = useI18n();
  const nav = cashDayNav(date, today);
  const strip = useMemo(() => cashMonthStrip(date, today), [date, today]);
  const weekday = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' }), [locale]);
  const monthLabel = useMemo(
    () => new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', timeZone: 'UTC' }).format(new Date(`${date.slice(0, 7)}-01T00:00:00Z`)),
    [date, locale],
  );
  const selectedRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => { selectedRef.current?.scrollIntoView?.({ block: 'nearest', inline: 'center' }); }, [date]);

  const arrow = 'h-10 min-w-10 flex-none rounded-lg border border-line px-2 text-base font-bold text-content hover:bg-surface-alt disabled:cursor-not-allowed disabled:opacity-40';
  return (
    <nav className="flex items-center gap-2 rounded-xl border border-line bg-surface-card px-2 py-1.5" aria-label={t('cashDaily.nav.label')} data-testid="cash-date-nav">
      <button type="button" className={arrow} onClick={() => onGo(nav.prev)} aria-label={t('cashDaily.nav.prev')} data-testid="cash-nav-prev">‹</button>
      <MonthButton
        value={date.slice(0, 7)} max={today.slice(0, 7)} ariaLabel={t('cashDaily.nav.month')} testId="cash-nav-month"
        onChange={m => onGo(dateForMonth(m, today))}
        className="flex-none rounded-lg px-2 py-1 text-sm font-bold text-content hover:bg-surface-alt"
      >
        {monthLabel}
      </MonthButton>
      <div className="flex min-w-0 flex-1 gap-1 overflow-x-auto py-0.5" data-testid="cash-date-strip">
        {strip.map(d => (
          <button
            key={d.date} type="button" disabled={d.future} onClick={() => onGo(d.date)}
            ref={d.selected ? selectedRef : undefined}
            aria-current={d.selected ? 'date' : undefined} data-testid={`cash-day-${d.date}`}
            className={`flex h-11 w-9 flex-none flex-col items-center justify-center rounded-lg text-xs leading-tight disabled:cursor-not-allowed disabled:opacity-30 ${d.selected
              ? 'bg-blue-600 font-extrabold text-white' : 'text-content hover:bg-surface-alt'} ${d.today && !d.selected ? 'ring-2 ring-blue-500' : ''} ${d.weekday === 0 && !d.selected ? 'text-red-600 dark:text-red-300' : ''}`}
          >
            <span className="text-[10px] opacity-80">{weekday.format(new Date(`${d.date}T00:00:00Z`))}</span>
            <span className="text-[13px] tabular-nums">{d.day}</span>
          </button>
        ))}
      </div>
      <button type="button" className={arrow} disabled={!nav.next} onClick={() => nav.next && onGo(nav.next)} aria-label={t('cashDaily.nav.next')} data-testid="cash-nav-next">›</button>
      {!nav.isToday && (
        <button type="button" onClick={() => onGo(today)} data-testid="cash-nav-today"
          className="h-10 flex-none rounded-lg border border-blue-500 px-3 text-sm font-bold text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950/40">{t('cashDaily.nav.today')}</button>
      )}
    </nav>
  );
}
