import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { twMerge } from 'tailwind-merge';
import { useLayer } from '../../hooks/useLayer';
import { placeFloating, yearPageStart, type FloatPlacement } from '../../utils/dateInput';
import { jstToday } from '../../utils/transitionalDeduction';
import DatePanel from './DatePanel';

interface MonthButtonProps {
  /** `YYYY-MM` */
  value: string;
  onChange: (value: string) => void;
  /** `YYYY-MM` */
  min?: string;
  max?: string;
  disabled?: boolean;
  ariaLabel: string;
  testId?: string;
  /** 釦の見た目は呼び出し側のまま（月の名前の字・日歴の絵） */
  className?: string;
  children: ReactNode;
}

type Panel = { view: 'month' | 'year'; y: number; yearPage: number };

/**
 * 月の名前そのものが押せる釦（草稿 Q5H12HDiUehjaxayZPRVqz・裁定 199）。
 * 原生の `type=month` を透明にして重ねていた所の置き換え。字は打たないので入力欄を持たず、
 * 押すと DateField と同じ月盤が浮く（body 直下の fixed＝弹窗で裁たれない・周りは動かない：裁定 111）。
 */
export default function MonthButton({ value, onChange, min, max, disabled, ariaLabel, testId, className, children }: MonthButtonProps) {
  const uid = useId();
  const anchor = useRef<HTMLButtonElement>(null);
  const floating = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [placement, setPlacement] = useState<FloatPlacement | null>(null);
  const pendingFocus = useRef<string | null>(null);
  const today = jstToday();
  const open = !!panel;
  useLayer(`month-button:${uid}`, open);

  const close = useCallback((refocus = false) => {
    setPanel(null);
    setPlacement(null);
    if (refocus) anchor.current?.focus({ preventScroll: true });
  }, []);

  const place = useCallback(() => {
    const el = floating.current;
    const a = anchor.current;
    if (!el || !a) return;
    const vv = window.visualViewport;
    setPlacement(placeFloating(a.getBoundingClientRect(), { width: el.offsetWidth, height: el.offsetHeight }, {
      width: document.documentElement.clientWidth,
      height: vv ? vv.height : window.innerHeight,
    }));
  }, []);
  useLayoutEffect(() => { if (open) place(); }, [open, place]);

  // 置き場所が決まって見えるようになってから光標を入れる（隠れた要素へは focus できない）
  const placed = !!placement;
  useLayoutEffect(() => {
    if (!open || !placed) return;
    const el = floating.current;
    const want = pendingFocus.current;
    pendingFocus.current = null;
    // 翻年で今の枡が消えたら入れ直す（入れ直さないと焦点が body へ落ち、以降の鍵盤が月盤へ届かない）
    if (!want && el?.contains(document.activeElement)) return;
    const cell = (want ? el?.querySelector<HTMLButtonElement>(`button[${want}]:not(:disabled)`) : null)
      ?? el?.querySelector<HTMLButtonElement>('button[aria-pressed="true"]:not(:disabled)')
      ?? el?.querySelector<HTMLButtonElement>('button[data-month]:not(:disabled),button[data-year]:not(:disabled)');
    if (cell) { cell.tabIndex = 0; cell.focus({ preventScroll: true }); }
  }, [open, placed, panel?.view, panel?.y, panel?.yearPage]);

  useEffect(() => {
    if (!open) return;
    const a = anchor.current;
    const mark = a?.getBoundingClientRect();
    const onDown = (e: Event) => {
      const n = e.target as Node;
      if (floating.current?.contains(n) || a?.contains(n)) return;
      close();
    };
    const onScroll = (e: Event) => {
      if (e.target instanceof Node && floating.current?.contains(e.target)) return;
      const r = a?.getBoundingClientRect();
      if (r && mark && (Math.abs(r.left - mark.left) > 1 || Math.abs(r.top - mark.top) > 1)) close();
    };
    const onResize = () => close();
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open, close]);

  const toggle = () => {
    if (disabled) return;
    if (panel) { close(); return; }
    const y = Number((/^\d{4}/.exec(value)?.[0]) ?? today.slice(0, 4));
    setPanel({ view: 'month', y, yearPage: yearPageStart(y) });
  };

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      close(true);
      return;
    }
    if (!/^(Arrow|Page)/.test(e.key)) return;
    e.preventDefault();
    if (e.key === 'PageUp' || e.key === 'PageDown') {
      // 原生の月入力は鍵盤だけで別の年へ行けた。PageUp／PageDown で年（年盤は 12 年）をめくる。全部押せない年へは行かない
      if (!panel) return;
      const dir = e.key === 'PageUp' ? -1 : 1;
      const minY = min ? Number(min.slice(0, 4)) : -Infinity;
      const maxY = max ? Number(max.slice(0, 4)) : Infinity;
      const active = document.activeElement as HTMLElement | null;
      if (panel.view === 'year') {
        const first = panel.yearPage + 12 * dir;
        if (first > maxY || first + 11 < minY) return;
        pendingFocus.current = active?.dataset.year ? `data-year="${Number(active.dataset.year) + 12 * dir}"` : null;
        setPanel({ ...panel, yearPage: first });
      } else {
        const y = panel.y + dir;
        if (y > maxY || y < minY) return;
        pendingFocus.current = active?.dataset.month ? `data-month="${active.dataset.month}"` : null;
        setPanel({ ...panel, y });
      }
      return;
    }
    const cells = Array.from(floating.current?.querySelectorAll<HTMLButtonElement>('button[data-month]:not(:disabled),button[data-year]:not(:disabled)') ?? []);
    const i = cells.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0) return;
    const step = ({ ArrowLeft: -1, ArrowRight: 1, ArrowUp: -4, ArrowDown: 4 } as Record<string, number>)[e.key] ?? 0;
    const n = cells[i + step];
    if (n) { n.tabIndex = 0; n.focus({ preventScroll: true }); }
  };

  return (
    <>
      <button
        ref={anchor}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="dialog"
        aria-expanded={open}
        data-testid={testId}
        data-value={value}
        onClick={toggle}
        className={twMerge('cursor-pointer disabled:cursor-not-allowed disabled:opacity-50', className)}
      >
        {children}
      </button>
      {panel && createPortal(
        // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- 鍵盤は月盤全体で受ける
        <div
          ref={floating}
          role="dialog"
          aria-label={ariaLabel}
          data-testid="date-panel"
          style={{ position: 'fixed', left: placement?.left ?? 0, top: placement?.top ?? 0, visibility: placement ? 'visible' : 'hidden' }}
          onMouseDown={e => { e.preventDefault(); e.stopPropagation(); }}
          onClick={e => e.stopPropagation()}
          onKeyDown={onKeyDown}
          className="z-[10001] w-[272px] max-w-[calc(100vw-16px)] rounded-xl border border-line bg-surface-card p-2.5 text-sm leading-snug text-content shadow-lg"
        >
          <DatePanel
            today={today}
            view={panel.view}
            y={panel.y}
            m={1}
            yearPage={panel.yearPage}
            twoMonths={false}
            min={min}
            max={max}
            selectedMonth={value}
            selectedYear={Number(value.slice(0, 4)) || null}
            hint=""
            hintIsError={false}
            showToday={false}
            showNow={false}
            showClear={false}
            noFooter
            onPickDay={() => undefined}
            onPickMonth={month => {
              const next = `${panel.y}-${String(month).padStart(2, '0')}`;
              close(true);
              if (next !== value) onChange(next);
            }}
            onPickYear={year => setPanel({ ...panel, y: year, view: 'month' })}
            onNav={dir => setPanel(panel.view === 'year' ? { ...panel, yearPage: panel.yearPage + 12 * dir } : { ...panel, y: panel.y + dir })}
            onTitle={() => { if (panel.view === 'month') setPanel({ ...panel, view: 'year', yearPage: yearPageStart(panel.y) }); }}
            onToday={() => undefined}
            onNow={() => undefined}
            onClear={() => undefined}
            onHover={() => undefined}
          />
        </div>,
        document.body,
      )}
    </>
  );
}
