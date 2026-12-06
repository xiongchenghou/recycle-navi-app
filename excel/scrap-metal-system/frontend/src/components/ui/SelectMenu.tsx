import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { twMerge } from 'tailwind-merge';
import { useLayer } from '../../hooks/useLayer';
import { isTopLayer } from '../../utils/layerStack';
import { useI18n } from '../../i18n/useI18n';
import { filterMenuOptions, nextEnabledIndex, SEARCH_THRESHOLD } from '../../utils/selectMenuOptions';

export interface SelectMenuOption<V extends string | number> {
  value: V;
  label: string;
  /** 一覧には出すが押せない（矢印でも飛ばす）。今の値がこれでも勝手に替えない */
  disabled?: boolean;
  /** 名前の右に添える小さな札（押せない理由など）。釦にも同じ札を出す */
  hint?: string;
  /** 名前に現れない検索語（読み・コードなど） */
  search?: string;
}

interface Props<V extends string | number> {
  value: V;
  options: readonly SelectMenuOption<V>[];
  onChange: (value: V) => void;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  id?: string;
  disabled?: boolean;
  testId?: string;
  title?: string;
  /** 釦の幅など（既定は中身なり・最小 8rem）。同じ種類の指定は呼び出し側が勝つ */
  className?: string;
  /** 外枠の class。`contents` にすると釦が親の flex／grid の直接の子として並ぶ */
  rootClassName?: string;
  /** 録画の再生のような常に暗い面の上で使う */
  dark?: boolean;
  /** 値がどの選択肢にも当たらないときの薄い文言 */
  placeholder?: string;
  /** 選んだ物で字が変わっても幅を変えない（いちばん長い名前で席を取る・裁定 111） */
  reserveWidth?: boolean;
  /** 「選んだら実行」の釦（字は placeholder のまま・印なし） */
  action?: boolean;
  onTriggerKeyDown?: (e: KeyboardEvent<HTMLButtonElement>) => void;
}

const LIST_MAX_PX = 288;
const OPTION_PX = 36;
const SEARCH_PX = 44;
const GAP_PX = 4;
const EDGE_PX = 8;
/** 席取りで字を並べる上限（これより長い一覧は呼び出し側の幅に任せる） */
const RESERVE_MAX_OPTIONS = 300;

/**
 * 原生 `<select>` の置き換え（/evolve v1 F1・大王 11-01「原生下拉＝没用心」・草稿 Q5H12HDiUehjaxayZPRVqz）。
 * 釦＋浮き層の一覧。浮き層は body 直下の fixed —— 弹窗の滚动区（overflow）や transform の中でも裁たれず、周りも動かさない（裁定 111）。
 * 下に入り切らなければ上へ開き、外側が滚动したら閉じる（釦から離れて浮いたままにしない）。
 * 9 項目以上は検索欄が出る（名前・読み・コード。全半角・片平仮名・空白は問わない）。
 * Escape は層の帳簿（`utils/layerStack`）で最前面のときだけ閉じる — 弹窗の中で使っても 1 段だけ閉じる。
 * 日本語入力の組字中の Enter／Esc は確定に使われるので、ここでは何もしない。
 */
export default function SelectMenu<V extends string | number>({
  value, options, onChange, ariaLabel, ariaLabelledBy, id, disabled, testId, title, className, rootClassName, dark, placeholder, reserveWidth, action, onTriggerKeyDown,
}: Props<V>) {
  const { t } = useI18n();
  const uid = useId();
  const token = `select-menu:${uid}`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [query, setQuery] = useState('');
  const [place, setPlace] = useState<CSSProperties>({});
  const btn = useRef<HTMLButtonElement>(null);
  const float = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const search = useRef<HTMLInputElement>(null);
  useLayer(token, open);

  const current = action ? undefined : options.find(o => o.value === value);
  const searchable = options.length > SEARCH_THRESHOLD;
  const shown = useMemo(() => filterMenuOptions(options, searchable ? query : ''), [options, query, searchable]);

  const openList = () => {
    if (disabled) return;
    setQuery('');
    setActive(Math.max(0, options.findIndex(o => o.value === value)));
    const r = btn.current?.getBoundingClientRect();
    if (r) {
      const extra = searchable ? SEARCH_PX : 0;
      const want = Math.min(LIST_MAX_PX, options.length * OPTION_PX + 10) + extra;
      const below = window.innerHeight - r.bottom - GAP_PX - EDGE_PX;
      const above = r.top - GAP_PX - EDGE_PX;
      const up = below < want && above > below;
      const vw = document.documentElement.clientWidth || window.innerWidth;
      setPlace({
        position: 'fixed', minWidth: r.width,
        // 右端で窓からはみ出さない。右半分の釦は右を基準に左へ伸ばす（長い名前は行の中で「…」に畳む）
        ...(r.left > vw / 2
          ? { right: Math.max(EDGE_PX, vw - r.right), maxWidth: vw - EDGE_PX * 2 }
          : { left: r.left, maxWidth: vw - r.left - EDGE_PX }),
        maxHeight: Math.max(OPTION_PX * 2 + extra, Math.min(LIST_MAX_PX + extra, up ? above : below)),
        ...(up ? { bottom: window.innerHeight - r.top + GAP_PX } : { top: r.bottom + GAP_PX }),
      });
    }
    setOpen(true);
  };
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) btn.current?.focus({ preventScroll: true });
  };
  const choose = (o: SelectMenuOption<V>) => {
    if (o.disabled) return;
    close();
    if (o.value !== value || action) onChange(o.value);
  };

  useEffect(() => {
    if (!open) return;
    (search.current ?? list.current)?.focus({ preventScroll: true });
  }, [open]);

  // 今の項目を見える所へ（開いた直後も、矢印で動かしたときも）
  useLayoutEffect(() => {
    if (!open) return;
    document.getElementById(`${uid}-opt-${active}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [open, active, uid]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: Event) => {
      const n = e.target as Node;
      if (!btn.current?.contains(n) && !float.current?.contains(n)) setOpen(false);
    };
    // 外側の滚动・窓の大きさが変わったら閉じる（fixed の浮き層が釦から離れて残らないように）。一覧の中の滚动は除く
    const onScroll = (e: Event) => { const n = e.target; if (!(n instanceof Node) || !float.current?.contains(n)) setOpen(false); };
    const onResize = () => setOpen(false);
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [open]);

  const move = (dir: 1 | -1) => {
    setActive(prev => {
      const pos = shown.findIndex(x => x.index === prev);
      const seen = shown.map(x => x.option);
      const next = nextEnabledIndex(seen, pos, dir);
      return next >= 0 ? shown[next].index : prev;
    });
  };

  const onListKey = (e: KeyboardEvent) => {
    e.stopPropagation(); // 浮き層は body 直下でも React の上では釦の子なので、弹窗や行の鍵盤操作へ漏らさない
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === 'Escape') {
      if (!isTopLayer(token)) return;
      close();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Enter' || (e.key === ' ' && !searchable)) {
      e.preventDefault();
      const hit = shown.find(x => x.index === active) ?? shown.find(x => !x.option.disabled);
      if (hit) choose(hit.option);
    } else if (e.key === 'Tab') {
      close(); // 釦へ戻してから既定の動きに任せる（次の欄へ進む）
    }
  };

  // 光標の居る要素が今の項目を指す（検索欄があれば検索欄。絞り込みで消えた項目は指さない）
  const activeId = shown.some(x => x.index === active) ? `${uid}-opt-${active}` : undefined;
  const reserving = reserveWidth && options.length <= RESERVE_MAX_OPTIONS;
  const base = `inline-flex h-9 min-w-[8rem] items-center justify-between gap-2 rounded-lg border px-3 text-left text-sm shadow-sm ${dark ? 'border-gray-600 bg-gray-800 text-gray-100' : 'border-line bg-surface-card text-content'} transition-colors hover:border-blue-500/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50 disabled:cursor-not-allowed disabled:opacity-50`;

  return (
    <div className={rootClassName ?? 'relative inline-block'}>
      <button
        ref={btn}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${uid}-list`}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy}
        title={title}
        disabled={disabled}
        data-testid={testId}
        data-value={String(value)}
        value={String(value)}
        onClick={() => (open ? setOpen(false) : openList())}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopPropagation(); openList(); return; }
          onTriggerKeyDown?.(e);
        }}
        className={twMerge(base, className)}
      >
        <span className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)]">
          <span className={`truncate [grid-area:1/1] ${current || action ? '' : 'text-content-tertiary'}`}>{current?.label ?? placeholder ?? ''}</span>
          {reserving && options.map(o => (
            <span key={String(o.value)} aria-hidden="true" data-reserve={o.label} className="invisible h-0 whitespace-nowrap [grid-area:1/1] before:content-[attr(data-reserve)]" />
          ))}
        </span>
        {current?.hint && <span className={`ml-auto flex-none text-xs ${dark ? 'text-gray-400' : 'text-content-tertiary'}`}>{current.hint}</span>}
        <svg aria-hidden="true" className={`h-4 w-4 flex-none text-content-tertiary transition-transform ${open ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor">
          <path fillRule="evenodd" d="M5.23 7.21a.75.75 0 011.06.02L10 11.06l3.71-3.83a.75.75 0 111.08 1.04l-4.25 4.39a.75.75 0 01-1.08 0L5.21 8.27a.75.75 0 01.02-1.06z" clipRule="evenodd" />
        </svg>
      </button>
      {open && createPortal(
        // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- 鍵盤は浮き層全体で受ける
        <div
          ref={float}
          style={place}
          data-select-float=""
          onKeyDown={onListKey}
          onMouseDown={e => e.stopPropagation()}
          onClick={e => e.stopPropagation()}
          className={`z-[10001] flex flex-col overflow-hidden rounded-xl border shadow-lg ${dark ? 'border-gray-600 bg-gray-800' : 'border-line bg-surface-card'}`}
        >
          {searchable && (
            <div className="flex-none p-1 pb-0">
              <input
                ref={search}
                type="text"
                role="combobox"
                aria-autocomplete="list"
                aria-expanded
                aria-controls={`${uid}-list`}
                aria-activedescendant={activeId}
                value={query}
                placeholder={t('ui.select.search')}
                aria-label={t('ui.select.search')}
                onChange={e => {
                  const q = e.target.value;
                  setQuery(q);
                  const first = filterMenuOptions(options, q).find(x => !x.option.disabled);
                  if (first) setActive(first.index);
                }}
                className={`h-9 w-full rounded-lg border px-2.5 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500/50 ${dark ? 'border-gray-600 bg-gray-900 text-gray-100' : 'border-line bg-surface-input text-content'}`}
              />
            </div>
          )}
          <ul
            ref={list}
            id={`${uid}-list`}
            role="listbox"
            tabIndex={-1}
            aria-label={ariaLabel}
            aria-labelledby={ariaLabelledBy}
            aria-activedescendant={searchable ? undefined : activeId}
            className="min-h-0 flex-1 overflow-auto p-1 focus:outline-none"
          >
            {shown.length === 0 && (
              <li role="presentation" className="px-3 py-2 text-sm text-content-tertiary">{t('ui.select.noMatch')}</li>
            )}
            {shown.map(({ option: o, index: i }) => {
              const selected = !action && o.value === value;
              return (
                // eslint-disable-next-line jsx-a11y/click-events-have-key-events -- キーは浮き層の onKeyDown が持つ
                <li
                  key={String(o.value)}
                  id={`${uid}-opt-${i}`}
                  role="option"
                  data-value={String(o.value)}
                  aria-selected={selected}
                  aria-disabled={o.disabled || undefined}
                  onMouseEnter={() => { if (!o.disabled) setActive(i); }}
                  onMouseDown={(e) => { e.preventDefault(); }}
                  onClick={() => choose(o)}
                  className={`flex min-h-9 items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-sm ${o.disabled ? 'cursor-not-allowed' : 'cursor-pointer'} ${i === active && !o.disabled ? (dark ? 'bg-gray-700' : 'bg-surface-hover') : ''} ${o.disabled ? (dark ? 'text-gray-400' : 'text-content-tertiary') : selected ? (dark ? 'font-semibold text-sky-300' : 'font-semibold text-blue-700 dark:text-blue-300') : (dark ? 'text-gray-100' : 'text-content')}`}
                >
                  {!action && <span aria-hidden="true" className="w-4 flex-none">{selected ? '✓' : ''}</span>}
                  <span className="min-w-0 truncate">{o.label}</span>
                  {o.hint && <span className="ml-auto flex-none pl-4 text-xs">{o.hint}</span>}
                </li>
              );
            })}
          </ul>
        </div>,
        document.body,
      )}
    </div>
  );
}
