import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import {
  dayCellState, isoDay, monthLayout, shiftMonth, yearSubLabel, type DayCellContext,
} from '../../utils/dateInput';

export type DatePanelView = 'day' | 'month' | 'year';

export interface DatePanelProps extends Omit<DayCellContext, 'today'> {
  today: string;
  view: DatePanelView;
  y: number;
  m: number;
  yearPage: number;
  /** 2 か月を並べる（期間・広い幅） */
  twoMonths: boolean;
  selectedMonth?: string;
  selectedYear?: number | null;
  /** 脚の説明の席（予約済み・出ても消えても高さが変わらない） */
  hint: string;
  hintIsError: boolean;
  showToday: boolean;
  showNow: boolean;
  showClear: boolean;
  /** 提示も釦も一切出さない盤（MonthButton）。予約の席ごと描かない */
  noFooter?: boolean;
  /** 日付＋時刻 */
  time?: { hour: number; minute: number } | null;
  onPickDay: (day: string) => void;
  onPickMonth: (m: number) => void;
  onPickYear: (y: number) => void;
  onPickTime?: (part: 'hour' | 'minute', value: number) => void;
  onNav: (dir: 1 | -1) => void;
  onTitle: () => void;
  onToday: () => void;
  onNow: () => void;
  onClear: () => void;
  onHover: (day: string) => void;
}

const NAV_CLASS = 'flex h-7 w-7 items-center justify-center rounded-lg text-base leading-none text-content-secondary hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-30';
const LINK_CLASS = 'rounded-md px-2 py-1 text-[13px] text-blue-700 hover:bg-blue-500/10 disabled:cursor-not-allowed disabled:opacity-40 dark:text-blue-300';
const FOCUS_RING = 'focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-500';

function monthTitle(t: ReturnType<typeof useI18n>['t'], locale: string, y: number, m: number): string {
  const long = new Intl.DateTimeFormat(locale, { month: 'long' }).format(new Date(2000, m - 1, 1));
  return t('dateField.monthTitle', { y, m, long });
}

function DayGrid(p: DatePanelProps & { gridY: number; gridM: number }) {
  const { t } = useI18n();
  const { gridY: y, gridM: m } = p;
  const layout = monthLayout(y, m);
  return (
    <div role="grid" className="grid grid-cols-7 auto-rows-[32px] max-md:auto-rows-[36px]">
      {[0, 1, 2, 3, 4, 5, 6].map(i => (
        <div key={i} role="columnheader" className={`text-center text-[11px] leading-8 max-md:leading-9 ${i === 0 ? 'text-red-600 dark:text-red-400' : 'text-content-tertiary'}`}>
          {t(`dateField.wd.${i}` as TranslationKey)}
        </div>
      ))}
      {Array.from({ length: layout.leading }, (_, i) => <span key={`l${i}`} />)}
      {Array.from({ length: layout.days }, (_, i) => {
        const d = i + 1;
        const day = isoDay(y, m, d);
        const c = dayCellState(day, p);
        const sunday = (layout.leading + i) % 7 === 0;
        const rounded = c.inRange ? 'rounded-none'
          : c.edgeStart ? 'rounded-l-lg rounded-r-none'
          : c.edgeEnd ? 'rounded-r-lg rounded-l-none' : 'rounded-lg';
        const tone = c.selected ? 'bg-blue-600 font-semibold text-white'
          : c.inRange ? 'bg-blue-500/15 text-content hover:bg-blue-500/25'
          : c.disabled ? 'text-content-tertiary opacity-40'
          : `${sunday ? 'text-red-600 dark:text-red-400' : 'text-content'} hover:bg-surface-hover`;
        return (
          <button
            key={day}
            type="button"
            data-day={day}
            tabIndex={-1}
            disabled={c.disabled}
            aria-pressed={c.selected}
            aria-current={c.today ? 'date' : undefined}
            onClick={() => p.onPickDay(day)}
            onMouseEnter={() => p.onHover(day)}
            className={`min-w-0 p-0 text-[13px] tabular-nums disabled:cursor-not-allowed ${rounded} ${tone} ${c.today && !c.selected ? 'ring-1 ring-inset ring-blue-500/60' : ''} ${FOCUS_RING}`}
          >
            {d}
          </button>
        );
      })}
      {Array.from({ length: layout.trailing }, (_, i) => <span key={`t${i}`} />)}
    </div>
  );
}

function CellGrid({ children }: { children: React.ReactNode }) {
  return <div className="grid h-full grid-cols-4 grid-rows-3 gap-1">{children}</div>;
}

const cellClass = (selected: boolean, today: boolean) =>
  `rounded-lg p-0.5 text-[13px] leading-tight tabular-nums disabled:cursor-not-allowed disabled:opacity-40 ${selected ? 'bg-blue-600 font-semibold text-white' : 'text-content hover:bg-surface-hover'} ${today && !selected ? 'ring-1 ring-inset ring-blue-500/60' : ''} ${FOCUS_RING}`;

function Head({ title, onTitle, prev, next, onNav }: {
  title: string;
  onTitle?: () => void;
  /** null = 席だけ取って隠す（2 か月の内側） */
  prev: { disabled: boolean } | null;
  next: { disabled: boolean } | null;
  onNav: (dir: 1 | -1) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mb-0.5 flex h-8 items-center justify-between">
      {prev
        ? <button type="button" data-panel-nav="-1" className={NAV_CLASS} aria-label={t('dateField.prev')} disabled={prev.disabled} onClick={() => onNav(-1)}>‹</button>
        : <span className="h-7 w-7" />}
      {onTitle
        ? <button type="button" className="rounded-lg px-2 py-1 text-sm font-semibold text-content hover:bg-surface-hover" onClick={onTitle}>{title}</button>
        : <span className="px-2 py-1 text-sm font-semibold text-content">{title}</span>}
      {next
        ? <button type="button" data-panel-nav="1" className={NAV_CLASS} aria-label={t('dateField.next')} disabled={next.disabled} onClick={() => onNav(1)}>›</button>
        : <span className="h-7 w-7" />}
    </div>
  );
}

function SingleBody(p: DatePanelProps) {
  const { t, locale } = useI18n();
  const { min, max, y, m, today } = p;
  if (p.view === 'year') {
    const y0 = p.yearPage;
    const maxY = max ? Number(max.slice(0, 4)) : 9999;
    const minY = min ? Number(min.slice(0, 4)) : 1868;
    return (
      <>
        <Head title={`${y0} – ${y0 + 11}`} prev={{ disabled: y0 - 1 < minY }} next={{ disabled: y0 + 12 > maxY }} onNav={p.onNav} />
        <div className="h-[224px] max-md:h-[252px]">
          <CellGrid>
            {Array.from({ length: 12 }, (_, i) => {
              const year = y0 + i;
              const sub = yearSubLabel(year, locale);
              const selected = p.selectedYear === year;
              return (
                <button key={year} type="button" data-year={year} tabIndex={-1} disabled={year > maxY || year < minY}
                  onClick={() => p.onPickYear(year)} className={cellClass(selected, String(year) === today.slice(0, 4))}>
                  {year}
                  {sub && <small className={`block text-[10px] ${selected ? 'text-white' : 'text-content-tertiary'}`}>{sub}</small>}
                </button>
              );
            })}
          </CellGrid>
        </div>
      </>
    );
  }
  if (p.view === 'month') {
    const maxM = max ? max.slice(0, 7) : '';
    const minM = min ? min.slice(0, 7) : '';
    return (
      <>
        <Head
          title={t('dateField.yearTitle', { y })}
          onTitle={p.onTitle}
          prev={{ disabled: !!minM && `${y - 1}-12` < minM }}
          next={{ disabled: !!maxM && `${y + 1}-01` > maxM }}
          onNav={p.onNav}
        />
        <div data-panel-year={y} className="h-[224px] max-md:h-[252px]">
          <CellGrid>
            {Array.from({ length: 12 }, (_, i) => {
              const month = i + 1;
              const key = `${y}-${String(month).padStart(2, '0')}`;
              return (
                <button key={month} type="button" data-month={month} tabIndex={-1} aria-pressed={p.selectedMonth === key}
                  disabled={(!!maxM && key > maxM) || (!!minM && key < minM)}
                  onClick={() => p.onPickMonth(month)}
                  className={cellClass(p.selectedMonth === key, key === today.slice(0, 7))}>
                  {t(`dateField.mon.${month}` as TranslationKey)}
                </button>
              );
            })}
          </CellGrid>
        </div>
      </>
    );
  }
  const last = isoDay(y, m, new Date(y, m, 0).getDate());
  return (
    <>
      <Head
        title={monthTitle(t, locale, y, m)}
        onTitle={p.onTitle}
        prev={{ disabled: !!min && isoDay(y, m, 1) <= min }}
        next={{ disabled: !!max && last >= max }}
        onNav={p.onNav}
      />
      <DayGrid {...p} gridY={y} gridM={m} />
    </>
  );
}

function RangeBody(p: DatePanelProps) {
  const { t, locale } = useI18n();
  const { y, m, min, max } = p;
  const lastOfLeft = isoDay(y, m, new Date(y, m, 0).getDate());
  const prev = { disabled: !!min && lastOfLeft < min };
  if (!p.twoMonths) {
    return (
      <div>
        <Head title={monthTitle(t, locale, y, m)} prev={prev} next={{ disabled: !!max && lastOfLeft >= max }} onNav={p.onNav} />
        <DayGrid {...p} gridY={y} gridM={m} />
      </div>
    );
  }
  const right = shiftMonth(y, m, 1);
  return (
    <div className="flex gap-3">
      <div className="min-w-0 flex-1">
        <Head title={monthTitle(t, locale, y, m)} prev={prev} next={null} onNav={p.onNav} />
        <DayGrid {...p} gridY={y} gridM={m} />
      </div>
      <div className="min-w-0 flex-1">
        <Head title={monthTitle(t, locale, right.y, right.m)} prev={null} next={{ disabled: !!max && isoDay(right.y, right.m, 1) > max }} onNav={p.onNav} />
        <DayGrid {...p} gridY={right.y} gridM={right.m} />
      </div>
    </div>
  );
}

function TimeColumns({ time, onPick }: { time: { hour: number; minute: number } | null; onPick: (part: 'hour' | 'minute', v: number) => void }) {
  const { t } = useI18n();
  const column = (part: 'hour' | 'minute', count: number, selected: number | undefined, label: string) => (
    <div className="flex w-10 flex-col max-md:w-auto max-md:flex-1">
      <h5 className="m-0 h-[34px] text-center text-[11px] font-semibold leading-8 text-content-tertiary max-md:h-6 max-md:leading-6">{label}</h5>
      <div className="grid h-[216px] content-start gap-px overflow-y-auto max-md:h-[120px]">
        {Array.from({ length: count }, (_, i) => (
          <button key={i} type="button" tabIndex={-1} data-time-part={part} data-time-value={i} aria-pressed={selected === i}
            onClick={() => onPick(part, i)}
            className={`h-7 rounded-md text-[13px] tabular-nums ${selected === i ? 'bg-blue-600 font-semibold text-white' : 'text-content hover:bg-surface-hover'} ${FOCUS_RING}`}>
            {String(i).padStart(2, '0')}
          </button>
        ))}
      </div>
    </div>
  );
  return (
    <div className="flex flex-none gap-1 max-md:w-full max-md:justify-center">
      {column('hour', 24, time?.hour, t('dateField.hour'))}
      {column('minute', 60, time?.minute, t('dateField.minute'))}
    </div>
  );
}

/**
 * 日付欄の浮き層の中身（日歴・月盤・年盤・時刻の列）。入力欄を持たない —— 状態は `DateField` が持つ。
 * 段数も脚の席も固定なので、月をめくっても説明が出ても高さは変わらない（裁定 111）。
 */
export default function DatePanel(p: DatePanelProps) {
  const { t } = useI18n();
  const isRange = !!p.range;
  return (
    <>
      {isRange ? <RangeBody {...p} /> : p.time !== undefined && p.onPickTime ? (
        <div className="flex flex-wrap gap-2.5">
          <div className="min-w-0 flex-1 basis-[250px]"><SingleBody {...p} /></div>
          <TimeColumns time={p.time} onPick={p.onPickTime} />
        </div>
      ) : <SingleBody {...p} />}
      {!p.noFooter && (
        <div className="mt-2 border-t border-line pt-1.5">
          <div data-testid="date-panel-hint" className={`min-h-[18px] text-[11.5px] leading-[18px] ${p.hintIsError ? 'text-red-600 dark:text-red-400' : 'text-content-tertiary'}`}>{p.hint}</div>
          <div className="flex min-h-[26px] justify-end gap-0.5">
            {p.showToday && <button type="button" className={LINK_CLASS} disabled={!!((p.max && p.today > p.max) || (p.min && p.today < p.min))} onClick={p.onToday}>{t('dateField.today')}</button>}
            {p.showNow && <button type="button" className={LINK_CLASS} onClick={p.onNow}>{t('dateField.now')}</button>}
            {p.showClear && <button type="button" className={LINK_CLASS} onClick={p.onClear}>{t('dateField.clear')}</button>}
          </div>
        </div>
      )}
    </>
  );
}
