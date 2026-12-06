import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import { useLayer } from '../../hooks/useLayer';
import { isTopLayer, topLayer } from '../../utils/layerStack';
import { slipApi } from '../../api/slips';
import { useAuthStore } from '../../stores/useAuthStore';
import { localDateStr, useSlipSearchStore } from '../../stores/useSlipSearchStore';
import {
  buildHistoryConditions,
  emptyHistoryConditions,
  historyConditionChips,
  moreConditionCount,
  HISTORY_ID_EVIDENCE_LABELS,
  type HistoryChip,
  type HistoryConditionState,
} from '../../utils/historySearchBar';
import { effectiveDateRange, parseLooseDate, removeQueryKind, type HistoryPeriod } from '../../utils/historySearchQuery';
import { addHistory, clearHistory, getHistory, removeHistory } from '../../utils/searchHistory';

const PERIODS: { value: HistoryPeriod; labelKey: TranslationKey }[] = [
  { value: 'today', labelKey: 'history.range.today' },
  { value: 'yesterday', labelKey: 'history.bar.period.yesterday' },
  { value: 'week', labelKey: 'history.range.week' },
  { value: 'month', labelKey: 'history.range.month' },
  { value: 'lastMonth', labelKey: 'history.bar.period.lastMonth' },
  { value: 'all', labelKey: 'history.range.all' },
  { value: 'custom', labelKey: 'history.bar.period.custom' },
];

const RECENT_MAX = 5;

/** 最近の検索の置き場は人ごと（同じ端末を共有しても他人の語が出ない） */
export function recentSearchKey(operatorId: number | null | undefined): string {
  return `search_history_slips:${operatorId ?? 'anon'}`;
}

interface Props {
  input: string;
  /** composing は変換の途中か。途中の字は検索に回さない */
  onInput: (value: string, composing: boolean) => void;
  /** Enter（確定した語は最近の検索へ）。Promise が解けるまで何もしない */
  onSubmit: () => void;
  /** 札の × などで箱の語を置き換えた（すぐ読み直す） */
  onQueryReplaced: (query: string) => void;
  onTodayCompleted: () => void;
  todayCompletedActive: boolean;
  onClearAll: () => void;
  /** 入力者の選択肢 */
  operators: { id: number; name: string }[];
  paymentLabel: (method: string) => string;
}

/**
 * 取引履歴の検索バー（裁定 189〔仮番〕・草稿 3LusefTmAUmjFpBR5P5Pkj）。
 * 1 行目 = 箱・期間・＋条件 / 2 行目 = いま効いている条件の札（高さ固定・裁定 111）。
 * 弹層はどれも重なるだけで周りを動かさない。
 */
export default function HistorySearchBar({
  input, onInput, onSubmit, onQueryReplaced, onTodayCompleted, todayCompletedActive, onClearAll, operators, paymentLabel,
}: Props) {
  const { t } = useI18n();
  const store = useSlipSearchStore();
  const operatorId = useAuthStore((s) => s.operatorId);
  const recentKey = recentSearchKey(operatorId);
  const inputRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const [recentIndex, setRecentIndex] = useState(-1);
  const [popover, setPopover] = useState<'date' | 'conditions' | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const chips = useMemo(
    () => historyConditionChips(store, (k) => t(k), paymentLabel),
    [store, t, paymentLabel],
  );
  const moreCount = moreConditionCount(store);
  const hasActive = store.hasActiveFilters();

  useLayer('history:bar-popover', popover !== null);

  // 「/」で箱へ。入力中・弹窗の上では奪わない
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = document.activeElement as HTMLElement | null;
      if (el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable)) return;
      if (topLayer() !== null) return;
      e.preventDefault();
      inputRef.current?.focus();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  // 弹層の外を押す・Escape で閉じる（最前面のときだけ）
  useEffect(() => {
    if (!popover && !recentOpen) return;
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setPopover(null);
        setRecentOpen(false);
      }
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && popover && isTopLayer('history:bar-popover')) {
        e.stopPropagation();
        setPopover(null);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [popover, recentOpen]);

  const openRecent = () => {
    const list = getHistory(recentKey).slice(0, RECENT_MAX);
    setRecent(list);
    setRecentIndex(-1);
    setRecentOpen(list.length > 0);
  };

  const pickRecent = (term: string) => {
    setRecentOpen(false);
    addHistory(recentKey, term);
    onQueryReplaced(term);
  };

  const handleChange = (value: string) => {
    onInput(value, composing.current);
    if (value) setRecentOpen(false);
    else if (!composing.current) openRecent();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (composing.current || e.nativeEvent.isComposing) return;
    // 上に層が開いている間は箱で受けない（Esc で奥の語を消して、伝票が閉じない形になる）。
    // 自分の＋条件が開いているときの Enter だけは探す（打った語はもう一覧へ効いている）
    const top = topLayer();
    if (top !== null && !(top === 'history:bar-popover' && e.key === 'Enter')) return;
    if (recentOpen && (e.key === 'ArrowDown' || e.key === 'ArrowUp') && recent.length) {
      e.preventDefault();
      setRecentIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + recent.length + (i < 0 && e.key === 'ArrowUp' ? 1 : 0)) % recent.length);
      return;
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (recentOpen && recentIndex >= 0) {
        pickRecent(recent[recentIndex]);
        return;
      }
      setRecentOpen(false);
      onSubmit();
      return;
    }
    if (e.key === 'Escape') {
      if (recentOpen) {
        e.preventDefault();
        e.stopPropagation();
        setRecentOpen(false);
        return;
      }
      if (input) {
        e.preventDefault();
        e.stopPropagation();
        onQueryReplaced('');
      }
      return;
    }
    if (e.key === 'ArrowDown') {
      const row = document.querySelector<HTMLElement>('[data-history-row]');
      if (row) {
        e.preventDefault();
        row.focus();
      }
    }
  };

  const clearChip = (chip: HistoryChip) => {
    if (chip.clear.kind === 'query') {
      onQueryReplaced(removeQueryKind(store.searchQuery, chip.clear.queryKind));
    } else if (chip.clear.kind === 'period') {
      store.setTimeRange('today');
    } else {
      store.setConditions(chip.clear.patch);
    }
  };

  return (
    <div ref={rootRef} data-testid="history-search-bar" className="system-filter-panel relative mb-0 rounded-b-none border-b-0">
      <div className="flex flex-wrap items-center gap-2">
        {/* 箱 */}
        <div className="relative min-w-0 flex-[1_1_300px] max-w-[480px] max-md:max-w-none">
          <input
            ref={inputRef}
            type="text"
            value={input}
            data-testid="history-search-input"
            aria-label={t('history.bar.searchLabel')}
            placeholder={t('history.search.placeholder')}
            autoComplete="off"
            onChange={(e) => handleChange(e.target.value)}
            onCompositionStart={() => { composing.current = true; }}
            onCompositionEnd={(e) => {
              composing.current = false;
              handleChange(e.currentTarget.value);
            }}
            onClick={() => { if (!input && !recentOpen) openRecent(); }}
            onKeyDown={handleKeyDown}
            className="system-field h-10 w-full rounded-[10px] border-[1.5px] border-line bg-surface-input pl-3 pr-9 text-base text-content placeholder:text-content-secondary focus:border-blue-600 focus:outline-none focus:ring-[3px] focus:ring-blue-500/20"
          />
          {input && (
            <button
              type="button"
              aria-label={t('history.bar.clearInput')}
              onClick={() => { onQueryReplaced(''); inputRef.current?.focus(); }}
              className="system-action absolute right-1 top-1 flex h-8 w-8 items-center justify-center rounded-lg text-content-secondary hover:bg-surface-hover"
            >
              ×
            </button>
          )}
          {recentOpen && (
            <div data-testid="history-recent" className="absolute left-0 right-0 top-full z-40 mt-1 overflow-hidden rounded-xl border border-line bg-surface-card shadow-lg">
              <div className="flex h-8 items-center justify-between px-3 text-xs text-content-secondary">
                <span>{t('history.bar.recentTitle')}</span>
                <button
                  type="button"
                  className="system-action text-blue-600"
                  onClick={() => { clearHistory(recentKey); setRecentOpen(false); }}
                >
                  {t('history.bar.recentClear')}
                </button>
              </div>
              <ul role="listbox" aria-label={t('history.bar.recentTitle')}>
                {recent.map((term, i) => (
                  <li key={term} role="option" aria-selected={i === recentIndex}
                    className={`flex h-9 cursor-pointer items-center gap-2 pl-3 pr-1 text-sm text-content hover:bg-surface-hover ${i === recentIndex ? 'bg-surface-hover' : ''}`}
                    onClick={() => pickRecent(term)}
                  >
                    <span className="min-w-0 flex-1 truncate">{term}</span>
                    <button
                      type="button"
                      aria-label={t('searchHistory.removeTerm', { term })}
                      className="system-action flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-content-secondary hover:bg-surface-alt"
                      onClick={(e) => {
                        e.stopPropagation();
                        removeHistory(recentKey, term);
                        const next = recent.filter((x) => x !== term);
                        setRecent(next);
                        setRecentIndex(-1);
                        if (!next.length) setRecentOpen(false);
                      }}
                    >
                      ×
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        {/* 期間と＋条件。弹层は押した釦の真下へ出す（行が折り返しても離れない） */}
        <div className="relative flex max-w-full items-center gap-2">
        <div
          role="radiogroup"
          aria-label={t('history.bar.periodLabel')}
          data-testid="history-period"
          style={{ scrollbarWidth: 'none' }}
          className="inline-flex max-w-full overflow-x-auto rounded-[10px] bg-surface-alt p-[3px]"
        >
          {PERIODS.map((p) => {
            const on = store.timeRange === p.value;
            return (
              <button
                key={p.value}
                type="button"
                role="radio"
                aria-checked={on}
                data-testid={`history-period-${p.value}`}
                onClick={() => {
                  if (p.value === 'custom') {
                    setPopover((v) => (v === 'date' ? null : 'date'));
                    return;
                  }
                  setPopover(null);
                  store.setTimeRange(p.value);
                }}
                className={`system-action h-[34px] shrink-0 whitespace-nowrap rounded-lg px-2.5 text-[13px] ${on
                  ? 'bg-surface-card font-semibold text-blue-600 shadow-sm'
                  : 'text-content hover:text-blue-600'}`}
              >
                {t(p.labelKey)}
              </button>
            );
          })}
        </div>

        {/* ＋条件 */}
        <button
          type="button"
          data-testid="history-conditions-button"
          aria-expanded={popover === 'conditions'}
          onClick={() => setPopover((v) => (v === 'conditions' ? null : 'conditions'))}
          className="system-action inline-flex h-9 shrink-0 items-center whitespace-nowrap rounded-[9px] border border-line bg-surface-card px-3 text-[13px] text-content hover:border-blue-600"
        >
          {t('history.bar.conditions')}
          {moreCount > 0 && (
            <span className="ml-1 inline-block h-[17px] min-w-[17px] rounded-full bg-blue-600 text-center text-[11px] leading-[17px] text-white">{moreCount}</span>
          )}
        </button>
        {popover === 'date' && (
          <HistoryDatePopover onClose={() => setPopover(null)} />
        )}
        {popover === 'conditions' && (
          <HistoryConditionsPopover
            operators={operators}
            paymentLabel={paymentLabel}
            onClose={() => setPopover(null)}
            onBoxAmountRemoved={onQueryReplaced}
          />
        )}
        </div>
      </div>

      {/* 札の行。出ても消えても高さは同じ（裁定 111） */}
      <div className="mt-1.5 flex h-[34px] items-center gap-1.5 text-[12.5px]" data-testid="history-chip-row">
        <div style={{ scrollbarWidth: 'none' }} className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto whitespace-nowrap">
          {chips.length === 0 && <span className="truncate text-content-secondary">{t('history.bar.example')}</span>}
          {chips.map((chip) => (
            <span key={chip.key} data-testid={`history-chip-${chip.key}`} className="inline-flex h-[25px] flex-none items-center rounded-full bg-blue-500/10 pl-2.5 pr-[3px] font-semibold text-blue-600">
              <span className="mr-1 font-normal">{chip.label}</span>
              <span className="max-w-[280px] truncate" title={chip.value}>{chip.value}</span>
              <button
                type="button"
                aria-label={t('history.bar.chipRemove', { label: chip.label })}
                onClick={() => clearChip(chip)}
                className="system-action ml-0.5 flex h-[21px] w-[21px] items-center justify-center rounded-full text-[11px] hover:bg-blue-500/20"
              >
                ×
              </button>
            </span>
          ))}
        </div>
        <div className="flex flex-none items-center gap-1">
          {/* 無いときも席は取っておかず、押す札は右端に固定（消えても左の札は動かない） */}
          {hasActive && (
            <button type="button" onClick={onClearAll} data-testid="history-clear-all" className="system-action h-[25px] whitespace-nowrap px-1 text-blue-600">
              {t('history.bar.clearAll')}
            </button>
          )}
          <button
            type="button"
            onClick={onTodayCompleted}
            aria-pressed={todayCompletedActive}
            title={t('history.todayCompletedHint')}
            className={`system-action h-[25px] whitespace-nowrap rounded-full border px-2.5 ${todayCompletedActive
              ? 'border-blue-500/50 bg-blue-500/10 text-blue-600'
              : 'border-line text-content-secondary hover:text-blue-600'}`}
          >
            {t('history.todayCompleted')}
          </button>
        </div>
      </div>

    </div>
  );
}

// ========== 指定期間 ==========

const WEEK_KEYS: TranslationKey[] = [
  'history.bar.week.sun', 'history.bar.week.mon', 'history.bar.week.tue', 'history.bar.week.wed',
  'history.bar.week.thu', 'history.bar.week.fri', 'history.bar.week.sat',
];

function HistoryDatePopover({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const storeFrom = useSlipSearchStore((s) => s.dateFrom);
  const storeTo = useSlipSearchStore((s) => s.dateTo);
  const setCustomRange = useSlipSearchStore((s) => s.setCustomRange);
  const today = localDateStr();
  const [from, setFrom] = useState(storeFrom);
  const [to, setTo] = useState(storeTo);
  const [error, setError] = useState('');
  /** 暦で次に押すのは終わりの日か */
  const [pickingEnd, setPickingEnd] = useState(false);
  const base = parseLooseDate(to, today) ?? today;
  const [view, setView] = useState({ y: Number(base.slice(0, 4)), m: Number(base.slice(5, 7)) });

  const parsedFrom = parseLooseDate(from, today);
  const parsedTo = parseLooseDate(to, today);

  const apply = () => {
    if (!parsedFrom || !parsedTo) {
      setError(t('history.bar.dateInvalid'));
      return;
    }
    const range = effectiveDateRange(parsedFrom, parsedTo, today);
    if (range.swapped) toast.info(t('history.dateSwapped'));
    setCustomRange(range.from, range.to);
    onClose();
  };

  const pick = (date: string) => {
    setError('');
    if (!pickingEnd) {
      setFrom(date);
      setTo(date);
      setPickingEnd(true);
    } else {
      setTo(date);
      setPickingEnd(false);
    }
  };

  const firstWeekday = new Date(view.y, view.m - 1, 1).getDay();
  const days = new Date(view.y, view.m, 0).getDate();
  const low = parsedFrom && parsedTo && parsedFrom > parsedTo ? parsedTo : parsedFrom;
  const high = parsedFrom && parsedTo && parsedFrom > parsedTo ? parsedFrom : parsedTo;
  const shift = (delta: number) => {
    const d = new Date(view.y, view.m - 1 + delta, 1);
    setView({ y: d.getFullYear(), m: d.getMonth() + 1 });
  };

  return (
    <div data-testid="history-date-popover" className="absolute right-0 top-full z-40 mt-1.5 w-[300px] max-w-[calc(100vw-32px)] rounded-xl border border-line bg-surface-card p-3 shadow-lg max-md:left-0 max-md:right-auto">
      <p className="mb-2 text-xs text-content-secondary">{t('history.bar.dateHint')}</p>
      <div className="grid grid-cols-2 gap-2">
        <input
          aria-label={t('history.bar.dateFrom')}
          data-testid="history-date-from"
          value={from}
          onChange={(e) => { setFrom(e.target.value); setError(''); }}
          onKeyDown={(e) => { if (e.key === 'Enter') apply(); }}
          className="system-field h-9 rounded-lg border border-line bg-surface-input px-2 text-sm text-content"
        />
        <input
          aria-label={t('history.bar.dateTo')}
          data-testid="history-date-to"
          value={to}
          onChange={(e) => { setTo(e.target.value); setError(''); }}
          onKeyDown={(e) => { if (e.key === 'Enter') apply(); }}
          className="system-field h-9 rounded-lg border border-line bg-surface-input px-2 text-sm text-content"
        />
      </div>
      <div className="mt-2 flex items-center justify-between text-sm text-content">
        <button type="button" aria-label={t('history.bar.prevMonth')} onClick={() => shift(-1)} className="system-action h-8 w-8 rounded-lg hover:bg-surface-hover">‹</button>
        <span className="tabular-nums">{view.y}/{String(view.m).padStart(2, '0')}</span>
        <button type="button" aria-label={t('history.bar.nextMonth')} onClick={() => shift(1)} className="system-action h-8 w-8 rounded-lg hover:bg-surface-hover">›</button>
      </div>
      <div className="grid grid-cols-7 text-center text-xs tabular-nums">
        {WEEK_KEYS.map((k) => <span key={k} className="py-1 text-content-secondary">{t(k)}</span>)}
        {Array.from({ length: firstWeekday }).map((_, i) => <span key={`b${i}`} />)}
        {Array.from({ length: days }).map((_, i) => {
          const date = `${view.y}-${String(view.m).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`;
          const edge = date === low || date === high;
          const inside = !!low && !!high && date > low && date < high;
          return (
            <button
              key={date}
              type="button"
              data-date={date}
              onClick={() => pick(date)}
              className={`system-action h-8 rounded-md ${edge ? 'bg-blue-600 font-semibold text-white' : inside ? 'bg-blue-500/10 text-blue-600' : 'text-content hover:bg-surface-hover'}`}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      {/* 読めなかったときの文は席を取っておく（裁定 111） */}
      <p role={error ? 'alert' : undefined} className="mt-1 min-h-[18px] text-xs text-red-600">{error}</p>
      <button
        type="button"
        data-testid="history-date-apply"
        onClick={apply}
        className="system-action mt-1 h-9 w-full rounded-lg bg-blue-600 text-sm font-semibold text-white"
      >
        {t('history.bar.dateApply')}
      </button>
    </div>
  );
}

// ========== ＋条件 ==========

function Pills({ label, options, value, onChange, testId }: {
  label?: ReactNode;
  options: { value: string; label: string }[];
  value: string;
  onChange: (value: string) => void;
  testId?: string;
}) {
  return (
    <div data-testid={testId}>
      {label && <h5 className="mb-1 text-xs font-medium text-content-secondary">{label}</h5>}
      <div className="flex flex-wrap gap-1">
        {options.map((o) => {
          const on = o.value === value;
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              onClick={() => onChange(on ? '' : o.value)}
              className={`system-action h-[30px] whitespace-nowrap rounded-lg border px-2.5 text-[13px] ${on
                ? 'border-blue-600 bg-blue-600 font-semibold text-white'
                : 'border-line bg-surface-card text-content hover:border-blue-600'}`}
            >
              {o.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const ID_OPTIONS = ['THIS_SLIP', 'REUSED', 'ON_FILE', 'NONE', 'CORP_QUICK', 'UNKNOWN'];
const TYPE_OPTIONS = ['PURCHASE', 'SALE', 'SUSPECT'];
const STATUS_OPTIONS: { value: string; labelKey: TranslationKey }[] = [
  { value: 'COMPLETED', labelKey: 'history.statusFilter.completed' },
  { value: 'SAVED', labelKey: 'history.status.saved' },
  { value: 'PRINTED', labelKey: 'history.status.printed' },
  { value: 'LEDGER_CONFIRMED', labelKey: 'history.status.ledger' },
  { value: 'SALE_UNCONFIRMED', labelKey: 'history.status.saleUnaccounted' },
  { value: 'VOID', labelKey: 'history.status.voided' },
];
const PAY_OPTIONS = ['CASH', 'MONTHLY', 'TRANSFER', 'PAY_LATER'];

const digitsOf = (v: string) => v.normalize('NFKC').replace(/[^0-9]/g, '');

function HistoryConditionsPopover({ operators, paymentLabel, onClose, onBoxAmountRemoved }: {
  operators: { id: number; name: string }[];
  paymentLabel: (method: string) => string;
  onClose: () => void;
  onBoxAmountRemoved: (query: string) => void;
}) {
  const { t } = useI18n();
  const store = useSlipSearchStore();
  const [draft, setDraft] = useState({
    idEvidence: store.idEvidence.join(','),
    operatorName: store.operatorName,
    slipType: store.slipType,
    status: store.status,
    paymentMethod: store.paymentMethod,
    itemName: store.itemName,
    min: store.filterAmountMin === null ? '' : String(store.filterAmountMin),
    max: store.filterAmountMax === null ? '' : String(store.filterAmountMax),
    includeTest: store.includeTest,
  });
  const [count, setCount] = useState<number | null>(null);

  /** 下書きを条件の形に。幅が逆なら入れ替える（後端は 400 を返す） */
  const toPatch = (): Partial<HistoryConditionState> => {
    const a = draft.min === '' ? null : Number(draft.min);
    const b = draft.max === '' ? null : Number(draft.max);
    const swap = a !== null && b !== null && a > b;
    return {
      idEvidence: draft.idEvidence ? draft.idEvidence.split(',') : [],
      operatorName: draft.operatorName,
      slipType: draft.slipType,
      status: draft.status,
      paymentMethod: draft.paymentMethod,
      itemName: draft.itemName.trim(),
      filterAmountMin: swap ? b : a,
      filterAmountMax: swap ? a : b,
      includeTest: draft.includeTest,
    };
  };

  // 「この条件で見る（N 件）」の数字。押した先の一覧と同じ条件で数える
  const draftKey = JSON.stringify(draft);
  // 開いたままでも箱の語は打てる（Enter も効く）。下書きの外の条件が変わっても数え直す
  const outerKey = useSlipSearchStore((s) => `${JSON.stringify(buildHistoryConditions(s))}/${s.dateFrom}/${s.dateTo}`);
  useEffect(() => {
    let stale = false;
    setCount(null);
    const timer = setTimeout(() => {
      const s = useSlipSearchStore.getState();
      const patch = toPatch();
      const boxCleared = patch.filterAmountMin !== null || patch.filterAmountMax !== null;
      const { from, to } = effectiveDateRange(s.dateFrom, s.dateTo, localDateStr());
      Promise.resolve()
        .then(() => slipApi.searchPaged({
          ...buildHistoryConditions({
            ...s,
            ...patch,
            ...(boxCleared ? { amountMin: null, amountMax: null } : {}),
          }),
          dateFrom: from, dateTo: to, page: 1, size: 1,
        }))
        .then((res) => { if (!stale) setCount(res.data.total); })
        .catch(() => { if (!stale) setCount(null); });
    }, 250);
    return () => { stale = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 条件が変わったときだけ数え直す
  }, [draftKey, outerKey]);

  const apply = () => {
    const patch = toPatch();
    store.setConditions(patch);
    if ((patch.filterAmountMin !== null || patch.filterAmountMax !== null) && store.amountMin !== null) {
      onBoxAmountRemoved(removeQueryKind(store.searchQuery, 'amount'));
    }
    onClose();
  };

  const clear = () => {
    const e = emptyHistoryConditions();
    setDraft({ idEvidence: '', operatorName: '', slipType: '', status: '', paymentMethod: '', itemName: e.itemName, min: '', max: '', includeTest: false });
  };

  const set = (patch: Partial<typeof draft>) => setDraft((d) => ({ ...d, ...patch }));

  return (
    <div data-testid="history-conditions-popover" className="absolute right-0 top-full z-40 mt-1.5 flex max-h-[min(calc(100vh-190px),680px)] w-[420px] max-md:max-h-[calc(100vh-280px)] max-w-[calc(100vw-32px)] flex-col rounded-xl border border-line bg-surface-card shadow-lg max-md:left-0 max-md:right-auto">
      <div className="flex-1 space-y-3 overflow-y-auto p-3">
        <Pills
          label={t('history.bar.chip.id')}
          testId="history-cond-id"
          value={draft.idEvidence}
          onChange={(v) => set({ idEvidence: v })}
          options={ID_OPTIONS.map((v) => ({ value: v, label: t(HISTORY_ID_EVIDENCE_LABELS[v]) }))}
        />
        {operators.length > 0 && (
          <Pills
            label={t('history.bar.chip.operator')}
            testId="history-cond-operator"
            value={draft.operatorName}
            onChange={(v) => set({ operatorName: v })}
            options={operators.map((o) => ({ value: o.name, label: o.name }))}
          />
        )}
        <Pills
          label={t('history.bar.chip.type')}
          testId="history-cond-type"
          value={draft.slipType}
          onChange={(v) => set({ slipType: v })}
          options={TYPE_OPTIONS.map((v) => ({ value: v, label: t(`history.typeFilter.${v}` as TranslationKey) }))}
        />
        <Pills
          label={t('history.bar.chip.status')}
          testId="history-cond-status"
          value={draft.status}
          onChange={(v) => set({ status: v })}
          options={STATUS_OPTIONS.map((o) => ({ value: o.value, label: t(o.labelKey) }))}
        />
        <Pills
          label={t('history.bar.chip.pay')}
          testId="history-cond-pay"
          value={draft.paymentMethod}
          onChange={(v) => set({ paymentMethod: v })}
          options={PAY_OPTIONS.map((v) => ({ value: v, label: paymentLabel(v) }))}
        />
        <div>
          <h5 className="mb-1 text-xs font-medium text-content-secondary">{t('history.bar.itemAmount')}</h5>
          <input
            data-testid="history-cond-item"
            aria-label={t('history.bar.chip.item')}
            placeholder={t('history.bar.itemPlaceholder')}
            value={draft.itemName}
            onChange={(e) => set({ itemName: e.target.value })}
            className="system-field h-9 w-full rounded-lg border border-line bg-surface-input px-2 text-sm text-content"
          />
          <div className="mt-1.5 grid grid-cols-2 gap-2">
            <input
              data-testid="history-cond-min"
              inputMode="numeric"
              aria-label={t('history.bar.amountMin')}
              placeholder={t('history.bar.amountMin')}
              value={draft.min}
              onChange={(e) => set({ min: digitsOf(e.target.value) })}
              className="system-field h-9 rounded-lg border border-line bg-surface-input px-2 text-sm text-content"
            />
            <input
              data-testid="history-cond-max"
              inputMode="numeric"
              aria-label={t('history.bar.amountMax')}
              placeholder={t('history.bar.amountMax')}
              value={draft.max}
              onChange={(e) => set({ max: digitsOf(e.target.value) })}
              className="system-field h-9 rounded-lg border border-line bg-surface-input px-2 text-sm text-content"
            />
          </div>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={draft.includeTest}
          data-testid="history-cond-test"
          onClick={() => set({ includeTest: !draft.includeTest })}
          className="system-action flex w-full items-center justify-between rounded-lg border border-line px-2.5 py-2 text-[13px] text-content"
        >
          <span>{t('history.bar.includeTest')}</span>
          <span className={`relative h-[18px] w-8 rounded-full transition-colors ${draft.includeTest ? 'bg-blue-600' : 'bg-surface-alt ring-1 ring-line'}`}>
            <span className={`absolute top-[2px] h-[14px] w-[14px] rounded-full bg-white shadow transition-all ${draft.includeTest ? 'left-[16px]' : 'left-[2px]'}`} />
          </span>
        </button>
      </div>
      <div className="flex items-center justify-between gap-2 border-t border-line p-3">
        <button type="button" onClick={clear} data-testid="history-cond-clear" className="system-action h-9 whitespace-nowrap px-1 text-[13px] text-blue-600">
          {t('history.bar.conditionsClear')}
        </button>
        <button type="button" onClick={apply} data-testid="history-cond-apply" className="system-action h-9 min-w-[11rem] whitespace-nowrap rounded-lg bg-blue-600 px-3 text-[13px] font-semibold tabular-nums text-white">
          {count === null ? t('history.bar.conditionsApply') : t('history.bar.conditionsApplyCount', { count: count.toLocaleString() })}
        </button>
      </div>
    </div>
  );
}
