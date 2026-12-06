import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import type { LedgerRange } from '../../utils/ledgerRange';

/**
 * 出納帳の日付ボタン＋自前の日歴／月盤（裁定 178〔仮番〕）。
 *
 * <p>以前は浏览器原生の `type=date` / `type=month` だった。Windows の柜台 PC では灰色の小さな枠と
 * 系統の日歴が出て、系統のほかの画面と揃わない（大王 11-01「原生控件＝没用心」）。
 * ここでは押すと<b>浮き層</b>で日歴（日モード）か 12 か月の盤（月モード）を出す —
 * 浮き層なので開いても表は 1px も動かない（裁定 111）。未来の日・月は灰色で選べない。</p>
 *
 * <p>選んだ値は `YYYY-MM-DD`／`YYYY-MM` の文字列で返す。期間の解釈は呼び出し側
 * （`parseLedgerRange`）がする — ここで LedgerRange を組み立てない（口径を二か所に持たない）。</p>
 */
export function LedgerDatePicker({
  range,
  today,
  onPickDay,
  onPickMonth,
}: {
  range: LedgerRange;
  /** JST の今日 `YYYY-MM-DD` */
  today: string;
  onPickDay: (ymd: string) => void;
  onPickMonth: (ym: string) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [ty, tm] = [Number(today.slice(0, 4)), Number(today.slice(5, 7))];
  const [curY, curM, curD] = range.dateFrom.split('-').map(Number);
  // 日歴で見ている月（開くたびに選んでいる日の月から）
  const [view, setView] = useState<{ y: number; m: number }>({ y: curY, m: curM });

  useEffect(() => {
    if (!open) return;
    setView({ y: curY, m: curM });
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
    // 開いた瞬間だけ見る月を合わせる（開いたまま月を送るのを妨げない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const wd = (i: number) => t(`ledger.book.wd.${i}` as TranslationKey);
  const label = range.mode === 'day'
    ? t('ledger.book.dateLabel', { m: curM, d: curD, wd: wd(new Date(curY, curM - 1, curD).getDay()) })
    : t('ledger.book.monthLabel', { y: curY, m: curM });

  const pad = (n: number) => String(n).padStart(2, '0');
  const shiftView = (delta: number) => setView((v) => {
    if (range.mode === 'month') return { y: v.y + delta, m: v.m };
    const d = new Date(v.y, v.m - 1 + delta, 1);
    return { y: d.getFullYear(), m: d.getMonth() + 1 };
  });
  const canViewNext = range.mode === 'month' ? view.y < ty : view.y < ty || (view.y === ty && view.m < tm);

  const cellBase = 'system-action system-action--inline h-8 rounded-md text-sm tabular-nums transition-colors disabled:opacity-30 disabled:cursor-not-allowed';

  let body: React.ReactNode;
  if (range.mode === 'day') {
    const first = new Date(view.y, view.m - 1, 1).getDay();
    const days = new Date(view.y, view.m, 0).getDate();
    const cells: React.ReactNode[] = [];
    for (let i = 0; i < first; i++) cells.push(<span key={`b${i}`} />);
    for (let d = 1; d <= days; d++) {
      const ymd = `${view.y}-${pad(view.m)}-${pad(d)}`;
      const selected = ymd === range.dateFrom;
      const isToday = ymd === today;
      cells.push(
        <button
          key={ymd}
          type="button"
          disabled={ymd > today}
          aria-pressed={selected}
          onClick={() => { setOpen(false); onPickDay(ymd); }}
          className={`${cellBase} ${selected ? 'accent-blue-bg accent-blue font-bold ring-1 ring-inset ring-current' : 'text-content hover:bg-surface-hover'} ${isToday && !selected ? 'ring-1 ring-inset ring-blue-500' : ''}`}
        >
          {d}
        </button>
      );
    }
    body = (
      <>
        <div className="grid grid-cols-7 gap-0.5 text-center text-[11px] text-content-tertiary mb-1">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => <span key={i}>{wd(i)}</span>)}
        </div>
        <div className="grid grid-cols-7 gap-0.5">{cells}</div>
        <div className="mt-2 flex justify-end">
          <button
            type="button"
            onClick={() => { setOpen(false); onPickDay(today); }}
            className="system-action system-action--inline h-8 px-3 rounded-md border border-line text-xs font-semibold text-content-secondary hover:bg-surface-hover"
          >
            {t('ledger.book.today')}
          </button>
        </div>
      </>
    );
  } else {
    body = (
      <div className="grid grid-cols-4 gap-1">
        {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => {
          const future = view.y > ty || (view.y === ty && m > tm);
          const selected = view.y === curY && m === curM;
          return (
            <button
              key={m}
              type="button"
              disabled={future}
              aria-pressed={selected}
              onClick={() => { setOpen(false); onPickMonth(`${view.y}-${pad(m)}`); }}
              className={`${cellBase} h-9 ${selected ? 'accent-blue-bg accent-blue font-bold ring-1 ring-inset ring-current' : 'text-content hover:bg-surface-hover'}`}
            >
              {t('ledger.book.monthCell', { m })}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={range.mode === 'day' ? t('ledger.range.pickDate') : t('ledger.range.pickMonth')}
        data-testid="ledger-date-button"
        className="system-action system-action--inline inline-flex h-8 items-center gap-1 rounded-md px-2.5 text-sm font-semibold text-content tabular-nums whitespace-nowrap hover:bg-surface-hover"
      >
        {label}
        <span aria-hidden className="text-[10px] text-content-tertiary">▾</span>
      </button>
      {open && (
        <div
          role="dialog"
          aria-label={range.mode === 'day' ? t('ledger.range.pickDate') : t('ledger.range.pickMonth')}
          data-testid="ledger-date-popover"
          className="absolute left-0 top-full z-40 mt-1 w-[17rem] rounded-xl border border-line bg-surface-card p-3 shadow-lg"
        >
          <div className="mb-2 flex items-center justify-between">
            <button
              type="button"
              onClick={() => shiftView(-1)}
              aria-label={range.mode === 'day' ? t('ledger.range.prevMonth') : t('ledger.book.prevYear')}
              className="system-action system-action--inline h-8 w-8 rounded-md text-content-secondary hover:bg-surface-hover"
            >
              ‹
            </button>
            <span className="text-sm font-semibold text-content tabular-nums">
              {range.mode === 'day' ? t('ledger.book.monthLabel', { y: view.y, m: view.m }) : t('ledger.book.yearLabel', { y: view.y })}
            </span>
            <button
              type="button"
              onClick={() => shiftView(1)}
              disabled={!canViewNext}
              aria-label={range.mode === 'day' ? t('ledger.range.nextMonth') : t('ledger.book.nextYear')}
              className="system-action system-action--inline h-8 w-8 rounded-md text-content-secondary hover:bg-surface-hover disabled:opacity-30"
            >
              ›
            </button>
          </div>
          {body}
        </div>
      )}
    </div>
  );
}
