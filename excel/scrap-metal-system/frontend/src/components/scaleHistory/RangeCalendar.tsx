import { useState } from 'react';
import { useI18n } from '../../i18n/useI18n';

const pad2 = (n: number) => String(n).padStart(2, '0');

interface Props {
  today: string;
  recordStart: string | null;
  from: string | null;
  to: string | null;
  onPick: (from: string, to: string) => void;
}

/** 範囲カレンダー。1 回目で始まり、2 回目で終わり。「この日だけ」で 1 日。 */
export default function RangeCalendar({ today, recordStart, from, to, onPick }: Props) {
  const { t, locale } = useI18n();
  const [month, setMonth] = useState((from ?? today).slice(0, 7));
  const [first, setFirst] = useState<string | null>(null);
  const [y, m] = month.split('-').map(Number);
  const lead = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const prev = m === 1 ? `${y - 1}-12` : `${y}-${pad2(m - 1)}`;
  const next = m === 12 ? `${y + 1}-01` : `${y}-${pad2(m + 1)}`;
  const a = first ?? from;
  const b = first ? null : to;
  const wd = new Intl.DateTimeFormat(locale, { weekday: 'narrow', timeZone: 'UTC' });
  const press = (d: string) => {
    if (!first) { setFirst(d); return; }
    onPick(d < first ? d : first, d < first ? first : d);
  };
  return (
    <div className="shv-pop" onClick={(e) => e.stopPropagation()}>
      <div className="shv-mh">
        <button type="button" aria-label={t('scaleHistory.cal.prev')} onClick={() => setMonth(prev)}>‹</button>
        <span>{t('scaleHistory.cal.month', { y, m })}</span>
        <button type="button" aria-label={t('scaleHistory.cal.next')} disabled={next > today.slice(0, 7)} onClick={() => setMonth(next)}>›</button>
      </div>
      <div className="shv-gr">
        {Array.from({ length: 7 }, (_, i) => <span key={i}>{wd.format(new Date(Date.UTC(2026, 10, 1 + i)))}</span>)}
        {Array.from({ length: lead }, (_, i) => <span key={`l${i}`} />)}
        {Array.from({ length: days }, (_, i) => {
          const d = `${y}-${pad2(m)}-${pad2(i + 1)}`;
          const on = d === a || d === b;
          const inside = !!(a && b && d > a && d < b);
          const old = !!(recordStart && d < recordStart);
          return (
            <button type="button" key={d} disabled={d > today} className={`${on ? 'on' : inside ? 'in' : ''} ${old ? 'old' : ''}`} onClick={() => press(d)}>
              {i + 1}
            </button>
          );
        })}
      </div>
      <p>
        {first ? (
          <>
            <span>{t('scaleHistory.cal.pickEnd', { day: `${Number(first.slice(5, 7))}/${Number(first.slice(8))}` })}</span>
            <button type="button" onClick={() => onPick(first, first)}>{t('scaleHistory.cal.oneDay')}</button>
          </>
        ) : <span>{t('scaleHistory.cal.pickStart')}</span>}
      </p>
    </div>
  );
}
