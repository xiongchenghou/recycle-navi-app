import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { cashApi, type LedgerBundle } from '../../api/cashManagement';
import type { CashLedgerEntry, DailyCashSummary } from '../../types';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import { useProgressiveCount } from '../../hooks/useProgressiveCount';
import { hasMoreTabsToTheLeft, hasMoreTabsToTheRight, wheelToHorizontalScroll } from '../../utils/tabTrackScroll';
import {
  filterLedger,
  isLedgerTimeAxisKey,
  isRunningTotalMeaningful,
  ledgerColLabel,
  ledgerRunningCellValue,
  parseLedgerSort,
  resolveLedgerSort,
  serializeLedgerSort,
  sortLedger,
  LEDGER_DEFAULT_SORT,
  LEDGER_SORT_STORAGE_KEY,
  type LedgerSortKey,
} from '../../utils/cashLedgerColumns';
import { ledgerCsvFileName, ledgerDaySummary, ledgerDaySummaryToCsv, ledgerToCsv } from '../../utils/cashLedgerCsv';
import { applyLedgerFacet, ledgerFacetLabel, type LedgerFacet } from '../../utils/cashLedgerFacet';
import {
  ledgerDeductionMark,
  ledgerPaymentLabel,
  ledgerRegistrationLabel,
  ledgerSummaryTail,
  summarizeLedgerUnpaid,
} from '../../utils/cashLedgerRow';
import { buildLedgerRunningTotals, splitLedgerByCash } from '../../utils/payables';
import { canShiftLedgerRange, shiftLedgerRange, toLedgerDay, toLedgerMonth, parseLedgerRange, type LedgerRange } from '../../utils/ledgerRange';
import { deriveBalanceStrip } from '../../utils/cashBalanceStrip';
import { deriveDayStatus } from '../../utils/cashDayStatus';
import { FirstTimeBadge, LedgerRowActionBar, PaymentBadge } from '../../pages/CashManagementPage';
import { LedgerDatePicker } from './LedgerDatePicker';
import type { LedgerBarParts } from './LedgerStatsPanel';

/**
 * 出納帳 /ledger の本体（裁定 178〔仮番〕・D 草稿 v1 9oG66zCEwsogZi1jHbaca5 照做）。
 *
 * <p>以前は <code>LedgerTab</code>（/cash/old と共用）に頁見出し・貼付き帯・40px 摘要条・表頭の道具行を
 * 重ねていて、1920 幅でも表が画面の下半分しか使えず、条件で出る札（↺ 並び順・⚠ 未払・絞込み）が
 * 道具行を折り返して下を押し下げていた。ここでは:</p>
 * <ul>
 *   <li>顶栏 1 行（48px）: 出納帳｜日・月｜‹ 日付 ▾ ›｜芯片｜右端に件数と合計（合計はここ 1 か所）</li>
 *   <li>道具栏 1 行: 検索（絞込みは框の中の青い札）｜↺ 並び順（常設・既定で灰）｜集計の一行｜書き出し ▾｜列 ▾｜⛶</li>
 *   <li>表: 行 36px・見出し 1 行・担当者／支払／日付は「列 ▾」で出す（既定は畳む・大王 卡②）</li>
 * </ul>
 * <p>浮層はどれも表の上に浮かせ、開いても閉じても表は 1px も動かない（裁定 111）。期間を替えた直後は
 * 骨架 → 全部揃ってから一度で画く（裁定 120）。差引残高・式・印紙の口径は今までの純関数のまま（裁定 63・65・179）。</p>
 *
 * <p>⚠️ /cash/old の <code>LedgerTab</code> はこの部品を使わない —— あちらは 1px も変えない約束。</p>
 */

const fmtYen = (n: number) => `${n < 0 ? '-' : ''}¥${Math.abs(Math.round(n)).toLocaleString('ja-JP')}`;

function fmtTime(ts: string): string {
  if (!ts) return '';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
}

/** 任意の列（既定はすべて畳む）。この PC だけに覚える */
export interface LedgerBookColumns {
  payment: boolean;
  operator: boolean;
  /** 月表示の日付列（日付はグループ行が言うので既定は畳む） */
  date: boolean;
}
export const LEDGER_BOOK_COLUMNS_KEY = 'ledger.book.columns.v1';
const COLUMNS_DEFAULT: LedgerBookColumns = { payment: false, operator: false, date: false };

export function parseLedgerBookColumns(raw: string | null): LedgerBookColumns {
  if (!raw) return { ...COLUMNS_DEFAULT };
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof LedgerBookColumns, unknown>> | null;
    return { payment: v?.payment === true, operator: v?.operator === true, date: v?.date === true };
  } catch {
    return { ...COLUMNS_DEFAULT };
  }
}

function downloadCsv(csv: string, name: string) {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** 上にモーダル（黒い遮罩・role=dialog）が開いているか —— Esc と外側クリックはそちらへ譲る */
function modalIsOpen(): boolean {
  return document.querySelector('div.fixed.inset-0[class*="bg-black"]') !== null;
}
/**
 * 押した所がモーダル（ui/Modal の黒い遮罩 role=presentation と、その中の role=dialog）の中か。
 * ⚠️ 素の `div.fixed.inset-0` で探さない —— 全画面の帳簿そのものが `fixed inset-0` なので、
 * 全画面中はどこを押しても「モーダルの中」になり、列 ▾／書き出し ▾ が外を押しても閉じなかった（A 審 #1278 ①）。
 */
function insideModal(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[role="dialog"], [role="presentation"][class*="bg-black"]') !== null;
}

function SortMark({ active, dir }: { active: boolean; dir: 'asc' | 'desc' }) {
  if (!active) return <span aria-hidden className="ml-0.5 text-[10px] text-content-tertiary opacity-0 group-hover:opacity-60">⇅</span>;
  return <span aria-hidden className="ml-0.5 text-[10px] accent-blue">{dir === 'asc' ? '▲' : '▼'}</span>;
}

/** ⋯ の浮き層の位置。下に余地が無ければ上へ開く */
interface RowMenuAt {
  right: number;
  top: number;
  bottom: number;
  up: boolean;
}
/** 浮き層のおおよその高さ（3 項目＋一行の注記）。これより下に余地が無ければ上へ開く */
const ROW_MENU_EST_HEIGHT = 190;

/** 1 行。高さ 36px で固定し、長い摘要は「…」＋全文の title（草稿 ⑥） */
const BookRow = memo(function BookRow({
  entry,
  rowNo,
  cols,
  isMonth,
  running,
  runningMeaningful,
  expanded,
  menuAt,
  colSpan,
  role,
  onToggle,
  onMenu,
  onDone,
}: {
  entry: CashLedgerEntry;
  rowNo: number;
  cols: LedgerBookColumns;
  isMonth: boolean;
  running: number | null | undefined;
  runningMeaningful: boolean;
  expanded: boolean;
  /** ⋯ の浮き層が開いていればその位置（画面座標）。null＝閉じている */
  menuAt: RowMenuAt | null;
  colSpan: number;
  role: string | null;
  onToggle: (entry: CashLedgerEntry) => void;
  onMenu: (entry: CashLedgerEntry, anchor: HTMLElement) => void;
  onDone: () => void;
}) {
  const { t } = useI18n();
  const payment = ledgerPaymentLabel(entry);
  const runningCell = ledgerRunningCellValue(running, runningMeaningful);
  const rowTone =
    payment.tone === 'ghost'
      ? 'accent-red-bg hover:bg-red-100 dark:hover:bg-red-500/20'
      : payment.tone === 'open'
        ? 'accent-amber-bg hover:bg-amber-100 dark:hover:bg-amber-500/20'
        : 'hover:bg-surface-hover';
  const reg = ledgerRegistrationLabel(entry);
  const tail = ledgerSummaryTail(entry);
  const mark = ledgerDeductionMark(entry);
  const fullDesc = `${entry.customerName ?? ''}${reg}\u3000${tail}`;
  const cell = 'h-9 py-0 align-middle whitespace-nowrap';
  return (
    <>
      <tr
        className={`cursor-pointer transition-colors ${rowTone} ${expanded ? 'accent-blue-bg' : ''}`}
        onClick={() => onToggle(entry)}
        data-testid="ledger-book-row"
      >
        <td className={`${cell} px-2 text-center font-mono text-[10px] text-content-tertiary`}>{rowNo}</td>
        {isMonth && cols.date && (
          <td className={`${cell} px-2 text-xs text-content-secondary tabular-nums`}>
            {entry.entryDate ? `${Number(entry.entryDate.slice(5, 7))}/${Number(entry.entryDate.slice(8, 10))}` : ''}
          </td>
        )}
        <td className={`${cell} px-3 font-medium accent-blue tabular-nums`}>{entry.slipNo}</td>
        <td className={`${cell} px-3 overflow-hidden`} title={fullDesc}>
          <div className="flex min-w-0 items-center gap-1.5">
            <FirstTimeBadge entry={entry} />
            <span className="shrink-0 font-medium text-content">{entry.customerName}</span>
            {reg && (
              <span className="shrink-0 text-2xs tabular-nums text-content-tertiary" data-testid="ledger-registration">{reg}</span>
            )}
            <span className="min-w-0 truncate text-content-secondary">{tail}</span>
            {mark && (
              <span
                title={mark.title}
                className="shrink-0 rounded border accent-amber-border accent-amber-bg px-1 text-[10px] font-bold accent-amber"
              >{mark.label}</span>
            )}
          </div>
        </td>
        <td className={`${cell} px-3 text-content-secondary overflow-hidden text-ellipsis`}>{entry.plateNo}</td>
        {cols.payment && (
          <td className={`${cell} px-2`}>
            <PaymentBadge entry={entry} />
          </td>
        )}
        <td className={`${cell} px-3 text-right`}>
          <span className="inline-flex items-center justify-end gap-1.5">
            {/* 非現金（月結・振込）は金額の前にも札 —— 支払の列を畳んでいても見分けがつく（草稿 ⑦） */}
            {payment.tone !== 'cash' && <PaymentBadge entry={entry} />}
            <span className={`font-semibold tabular-nums ${payment.tone === 'open' ? 'accent-amber' : 'text-content'}`}>
              {fmtYen(entry.amount ?? 0)}
            </span>
          </span>
        </td>
        <td className={`${cell} px-3 text-right font-mono text-xs ${runningMeaningful ? 'text-content-tertiary' : 'text-content-tertiary/40'}`} data-testid="ledger-running-cell">
          {runningCell == null ? '—' : fmtYen(runningCell)}
        </td>
        {cols.operator && (
          <td className={`${cell} px-3 text-xs text-content-secondary overflow-hidden text-ellipsis`}>{entry.operatorName}</td>
        )}
        <td className={`${cell} px-2 text-content-secondary tabular-nums`}>{fmtTime(entry.confirmedAt)}</td>
        <td className={`${cell} px-1 text-center`}>
          <button
            type="button"
            aria-label={t('ledger.book.rowMore')}
            aria-haspopup="menu"
            aria-expanded={menuAt !== null}
            data-ledger-row-more
            onClick={(e) => { e.stopPropagation(); onMenu(entry, e.currentTarget); }}
            className={`system-action system-action--inline h-7 w-7 rounded-md hover:bg-surface-hover hover:text-content ${menuAt ? 'bg-surface-hover text-content' : 'text-content-tertiary'}`}
          >
            ⋯
          </button>
          {/* 浮き層は fixed —— 表のスクロール箱に裁たれず、開いても下の行を 1px も押さない（裁定 111・大王 11-02「⋯改成弹出小菜单」）。
              行そのものを押したときの展開（下の tr）は利用者が押す「展開」なので従来どおり */}
          {menuAt && (
            <div
              role="menu"
              tabIndex={-1}
              aria-label={t('ledger.book.rowMore')}
              data-ledger-pop="row"
              data-testid="ledger-row-menu"
              onClick={(e) => e.stopPropagation()}
              style={{ position: 'fixed', right: menuAt.right, ...(menuAt.up ? { bottom: menuAt.bottom } : { top: menuAt.top }) }}
              className="z-40 w-60 whitespace-normal rounded-xl border border-line bg-surface-card p-1 text-left shadow-xl"
            >
              <LedgerRowActionBar entry={entry} role={role} onDone={onDone} showBlockedNote layout="menu" />
            </div>
          )}
        </td>
      </tr>
      {expanded && (
        <tr className="bg-surface-alt/60">
          <td colSpan={colSpan} className="px-4 py-2">
            <LedgerRowActionBar entry={entry} role={role} onDone={onDone} showBlockedNote />
          </td>
        </tr>
      )}
    </>
  );
});

export interface LedgerBookProps {
  range: LedgerRange;
  /** JST の今日（YYYY-MM-DD） */
  today: string;
  onRangeChange: (r: LedgerRange) => void;
  ledger: CashLedgerEntry[];
  summary: DailyCashSummary | null;
  /** 今の期間の帳簿が届いたか。'loading' の間は前の期間の数字を 1 つも出さない（裁定 120） */
  state: 'loading' | 'ok' | 'error';
  onReload: () => void;
  /** 読み込み失敗の「再読み込み」。押したら骨架へ戻す（押しても何も変わらないように見せない） */
  onRetry: () => void;
  facet: LedgerFacet | null;
  onClearFacet: () => void;
  role: string | null;
  bar: LedgerBarParts;
}

export function LedgerBook({
  range, today, onRangeChange, ledger, summary, state, onReload, onRetry, facet, onClearFacet, role, bar,
}: LedgerBookProps) {
  const { t } = useI18n();
  const isMonth = range.mode === 'month';
  const { dateFrom, dateTo } = range;
  const rangeKey = `${dateFrom}|${dateTo}`;

  // ---- 並び（記憶は LedgerTab と同じ鍵 —— /cash/old と /ledger で同じ人の好みを共有する） ----
  const [initialSort] = useState(() => {
    try {
      return parseLedgerSort(window.localStorage.getItem(LEDGER_SORT_STORAGE_KEY));
    } catch {
      return LEDGER_DEFAULT_SORT;
    }
  });
  const [sortKey, setSortKey] = useState<LedgerSortKey>(initialSort.key);
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>(initialSort.dir);
  const handleSort = (key: LedgerSortKey) => {
    const next =
      sortKey === key
        ? { key, dir: (sortDir === 'asc' ? 'desc' : 'asc') as 'asc' | 'desc' }
        : { key, dir: (key === 'amount' ? 'desc' : 'asc') as 'asc' | 'desc' };
    setSortKey(next.key);
    setSortDir(next.dir);
    try { window.localStorage.setItem(LEDGER_SORT_STORAGE_KEY, serializeLedgerSort(next)); } catch { /* 記憶できなくても並べ替えは効く */ }
  };
  const isNonDefaultSort = sortKey !== LEDGER_DEFAULT_SORT.key || sortDir !== LEDGER_DEFAULT_SORT.dir;
  const handleResetSort = () => {
    setSortKey(LEDGER_DEFAULT_SORT.key);
    setSortDir(LEDGER_DEFAULT_SORT.dir);
    try { window.localStorage.removeItem(LEDGER_SORT_STORAGE_KEY); } catch { /* noop */ }
  };
  const resolvedSort = resolveLedgerSort({ key: sortKey, dir: sortDir }, isMonth);

  // ---- 任意の列 ----
  const [cols, setCols] = useState<LedgerBookColumns>(() => {
    try { return parseLedgerBookColumns(window.localStorage.getItem(LEDGER_BOOK_COLUMNS_KEY)); } catch { return { ...COLUMNS_DEFAULT }; }
  });
  const toggleCol = (k: keyof LedgerBookColumns) =>
    setCols((cur) => {
      const next = { ...cur, [k]: !cur[k] };
      try { window.localStorage.setItem(LEDGER_BOOK_COLUMNS_KEY, JSON.stringify(next)); } catch { /* この PC で覚えられないだけ */ }
      return next;
    });

  // ---- 検索・絞込み・並べ替え ----
  const [searchQuery, setSearchQuery] = useState('');
  const isFiltering = searchQuery.trim() !== '' || facet !== null;
  const runningMeaningful = isRunningTotalMeaningful(resolvedSort.key, resolvedSort.dir, isFiltering);
  const seqMap = useMemo(() => buildLedgerRunningTotals(ledger), [ledger]);
  const unpaid = useMemo(() => summarizeLedgerUnpaid(ledger), [ledger]);
  const filtered = useMemo(() => filterLedger(ledger, searchQuery, { includeItems: true }), [ledger, searchQuery]);
  const faceted = useMemo(() => applyLedgerFacet(filtered, facet), [filtered, facet]);
  const sorted = useMemo(() => sortLedger(faceted, resolvedSort.key, resolvedSort.dir), [faceted, resolvedSort.key, resolvedSort.dir]);
  const sortedTotal = useMemo(() => sorted.reduce((s, e) => s + (e.amount ?? 0), 0), [sorted]);

  // ---- 1 回の取引・印紙（LedgerTab と同じ取り方：期間替え 1 回＋同じ期間の取り直し 1 回） ----
  const [bundles, setBundles] = useState<ReadonlyMap<number, LedgerBundle>>(() => new Map());
  const [bundlesFailed, setBundlesFailed] = useState(false);
  const bundleSeq = useRef(0);
  const bundlesAwaitLedger = useRef(false);
  const prevLedgerForBundles = useRef(ledger);
  const fetchBundles = useCallback((from: string, to: string | undefined) => {
    const seq = ++bundleSeq.current;
    Promise.resolve().then(() => cashApi.getLedgerBundles(from, to && to !== from ? to : undefined))
      .then((r) => { if (seq === bundleSeq.current) { setBundles(new Map((r.data ?? []).map((b) => [b.ledgerId, b]))); setBundlesFailed(false); } })
      .catch(() => { if (seq === bundleSeq.current) setBundlesFailed(true); });
  }, []);
  useEffect(() => {
    const seqRef = bundleSeq;
    bundlesAwaitLedger.current = true;
    fetchBundles(dateFrom, dateTo);
    return () => { seqRef.current++; };
  }, [dateFrom, dateTo, fetchBundles]);
  useEffect(() => {
    if (prevLedgerForBundles.current === ledger) return;
    prevLedgerForBundles.current = ledger;
    if (bundlesAwaitLedger.current) { bundlesAwaitLedger.current = false; return; }
    fetchBundles(dateFrom, dateTo);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ledger]);
  const daySummary = useMemo(() => ledgerDaySummary(sorted, bundles), [sorted, bundles]);

  // ---- 行の展開（行そのものを押す。⋯ は下の浮き層） ----
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const handleToggle = useCallback((entry: CashLedgerEntry) => {
    setExpandedId((cur) => (cur === entry.id ? null : entry.id));
  }, []);
  // ---- ⋯ の浮き層（行の展開とは別。開いても他の行を動かさない） ----
  const [rowMenu, setRowMenu] = useState<{ id: number; at: RowMenuAt } | null>(null);
  const handleRowMenu = useCallback((entry: CashLedgerEntry, anchor: HTMLElement) => {
    setRowMenu((cur) => {
      if (cur?.id === entry.id) return null;
      const r = anchor.getBoundingClientRect();
      return {
        id: entry.id,
        at: {
          right: Math.max(8, window.innerWidth - r.right),
          top: r.bottom + 4,
          bottom: window.innerHeight - r.top + 4,
          up: r.bottom + 4 + ROW_MENU_EST_HEIGHT > window.innerHeight,
        },
      };
    });
  }, []);
  useEffect(() => {
    if (!rowMenu) return;
    const close = () => setRowMenu(null);
    const onDown = (e: MouseEvent) => {
      if (insideModal(e.target)) return; // 浮き層から開いた 外す・作廃 の確認を押しても閉じない（閉じるとダイアログごと消える）
      const el = e.target instanceof Element ? e.target : null;
      if (el?.closest('[data-ledger-pop="row"], [data-ledger-row-more]')) return;
      close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.key !== 'Escape' || modalIsOpen()) return;
      close();
    };
    // fixed の浮き層は表と一緒に流れない —— 表や画面が動いたら閉じる（ずれた所に浮かせたままにしない）
    const onScroll = (e: Event) => {
      if (modalIsOpen()) return;
      if (e.target instanceof Element && e.target.closest('[data-ledger-pop="row"]')) return;
      close();
    };
    // 平板のソフトキーボードは理由を打つ間にも resize を出す —— 確認の窓が開いていれば閉じない
    const onResize = () => {
      if (modalIsOpen()) return;
      close();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
  }, [rowMenu]);
  const handleRowDone = useCallback(() => {
    setExpandedId(null);
    setRowMenu(null);
    onReload();
  }, [onReload]);

  // ---- 全画面（同じ DOM の class を替えるだけ —— 検索・並び・スクロールを失わない） ----
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    if (!fullscreen) return;
    const handler = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key !== 'Escape' || modalIsOpen()) return;
      // 浮層・メニューが開いていれば、まずそちらを閉じる（玉ねぎの皮の順）
      if (document.querySelector('[data-ledger-pop]')) return;
      setFullscreen(false);
    };
    document.addEventListener('keydown', handler);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', handler);
      document.body.style.overflow = prevOverflow;
    };
  }, [fullscreen]);

  // ---- 書き出し／列のメニュー（顶栏の浮層とは同時に開かない） ----
  const [menu, setMenu] = useState<'export' | 'cols' | null>(null);
  const { pop, closePop } = bar;
  useEffect(() => { if (pop) setMenu(null); }, [pop]);
  const openMenu = (m: 'export' | 'cols') => {
    closePop();
    setMenu((cur) => (cur === m ? null : m));
  };
  const topRef = useRef<HTMLDivElement>(null);
  /* 札の列は一行固定。溢れた分は横に送る（隠したスクロールバー＋縦ホイールの読み替え＋左右の薄い影）。
     切り捨てると最後尾の札（後日払い・要確認）に手が届かなくなる。影は absolute なので出入りで何も動かない（裁定 111） */
  const chipsRef = useRef<HTMLSpanElement>(null);
  const [chipsMore, setChipsMore] = useState<{ left: boolean; right: boolean }>({ left: false, right: false });
  const syncChipsMore = useCallback(() => {
    const el = chipsRef.current;
    if (!el) return;
    const left = hasMoreTabsToTheLeft(el);
    const right = hasMoreTabsToTheRight(el);
    setChipsMore((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
  }, []);
  const menuRef = useRef<HTMLDivElement>(null);
  const anyPop = pop !== null || menu !== null;
  useEffect(() => {
    if (!anyPop) return;
    const onDown = (e: MouseEvent) => {
      if (insideModal(e.target)) return; // 浮層の中から開いた作廃・記入の確認ダイアログを押しても浮層を閉じない
      const node = e.target as Node;
      if (pop && topRef.current && !topRef.current.contains(node)) closePop();
      if (menu && menuRef.current && !menuRef.current.contains(node)) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229 || e.key !== 'Escape' || modalIsOpen()) return;
      closePop();
      setMenu(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [anyPop, pop, menu, closePop]);

  // 期間を替えたら開いている物は閉じる（前の期間の一覧を新しい期間の上に残さない）
  const [prevRangeKey, setPrevRangeKey] = useState(rangeKey);
  if (prevRangeKey !== rangeKey) {
    setPrevRangeKey(rangeKey);
    setExpandedId(null);
    setRowMenu(null);
    setMenu(null);
  }

  // 芯片は「この期間で一度揃った」後に出したまま —— 記入・作廃の後の取り直しで「確認中…」へ戻して横を揺らさない（裁定 111）
  const [chipsReadyFor, setChipsReadyFor] = useState<string | null>(null);
  if (state === 'ok' && bar.ready && chipsReadyFor !== rangeKey) setChipsReadyFor(rangeKey);
  const chipsShown = state !== 'loading' && chipsReadyFor === rangeKey;
  useEffect(() => {
    const el = chipsRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      const next = wheelToHorizontalScroll(e, el);
      if (next === null) return;
      e.preventDefault();
      el.scrollLeft = next;
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('scroll', syncChipsMore, { passive: true });
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(syncChipsMore);
    ro?.observe(el);
    syncChipsMore();
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('scroll', syncChipsMore);
      ro?.disconnect();
    };
  }, [syncChipsMore]);
  useEffect(syncChipsMore);

  // ---- 日付グループ（月）と段階描画 ----
  const dateGroups = useMemo(() => {
    if (!isMonth) return null;
    const map = new Map<string, CashLedgerEntry[]>();
    sorted.forEach((e) => {
      const d = e.entryDate || '';
      if (!map.has(d)) map.set(d, []);
      map.get(d)!.push(e);
    });
    const groupDir = isLedgerTimeAxisKey(resolvedSort.key) ? resolvedSort.dir : 'asc';
    return [...map.entries()]
      .sort(([a], [b]) => (groupDir === 'asc' ? a.localeCompare(b) : b.localeCompare(a)))
      .map(([date, entries]) => ({ date, entries, count: entries.length, ...splitLedgerByCash(entries) }));
  }, [sorted, isMonth, resolvedSort.key, resolvedSort.dir]);
  const renderCount = useProgressiveCount(sorted.length, sorted);
  const visibleGroups = useMemo(() => {
    if (!dateGroups) return null;
    let left = renderCount;
    const out: typeof dateGroups = [];
    for (const g of dateGroups) {
      if (left <= 0) break;
      out.push(g.entries.length <= left ? g : { ...g, entries: g.entries.slice(0, left) });
      left -= g.entries.length;
    }
    return out;
  }, [dateGroups, renderCount]);

  const colSpan = 7 + (isMonth && cols.date ? 1 : 0) + (cols.payment ? 1 : 0) + (cols.operator ? 1 : 0);

  // ---- 締めの状態（単日だけ）。押すと式の浮層に詳しく出る ----
  const dayStatus = !isMonth && summary ? deriveDayStatus(summary, false, deriveBalanceStrip(summary, false)) : null;
  const dayStatusChip =
    dayStatus && dayStatus.kind !== 'range' ? (
      <button
        type="button"
        onClick={() => (pop === 'formula' ? closePop() : bar.openPop('formula'))}
        data-testid="ledger-day-status"
        className={`system-action system-action--inline inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full border px-3 text-[13px] font-semibold ${
          dayStatus.kind === 'closed'
            ? 'accent-green-border accent-green-bg accent-green'
            : dayStatus.kind === 'closed-stale'
              ? 'accent-red-border accent-red-bg accent-red'
              : 'accent-amber-border accent-amber-bg accent-amber'
        }`}
      >
        {dayStatus.kind === 'closed' ? t('ledger.book.status.closed') : dayStatus.kind === 'closed-stale' ? t('ledger.book.status.stale') : t('ledger.book.status.open')}
      </button>
    ) : null;

  const segBtn = (active: boolean) =>
    `system-action system-action--inline h-7 px-3 rounded-md text-xs font-semibold transition-colors ${
      active ? 'accent-blue-bg accent-blue font-bold shadow-sm' : 'text-content-secondary hover:bg-surface-hover hover:text-content'
    }`;
  const toolBtn =
    'system-action system-action--inline inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-line px-2.5 text-xs font-semibold text-content-secondary hover:bg-surface-hover hover:text-content disabled:opacity-40 disabled:cursor-not-allowed';
  const wd = (ymd: string) => t(`ledger.book.wd.${new Date(Number(ymd.slice(0, 4)), Number(ymd.slice(5, 7)) - 1, Number(ymd.slice(8, 10))).getDay()}` as TranslationKey);

  const pickDay = (ymd: string) => {
    const r = parseLedgerRange({ date: ymd }, today);
    if (r.mode === 'day') onRangeChange(r);
  };
  const pickMonth = (ym: string) => {
    const r = parseLedgerRange({ ym }, today);
    if (r.mode === 'month') onRangeChange(r);
  };

  /* 期間を替えた直後は前の期間の行がまだ手元にある。読み終わるまで書き出さない（名前は新しい期間・中身は古い、を作らない） */
  const ready = state === 'ok';
  const exportItems: { key: string; label: string; hint: string; disabled: boolean; run: () => void }[] = [
    {
      key: 'detail',
      label: t('ledger.book.export.detail'),
      hint: !ready ? t('ledger.book.export.loading') : sorted.length === 0 ? t('ledger.book.export.noRows') : t('ledger.book.export.detailHint', { count: sorted.length }),
      disabled: !ready || sorted.length === 0,
      run: () => {
        if (bundlesFailed) toast.warning(t('ledgerTab.bundlesUnavailable'));
        downloadCsv(ledgerToCsv(sorted, (e) => seqMap.get(e.id)?.running, bundles), ledgerCsvFileName(dateFrom, dateTo));
      },
    },
    {
      key: 'summary',
      label: t('ledger.book.export.summary'),
      hint: !ready ? t('ledger.book.export.loading') : sorted.length === 0 ? t('ledger.book.export.noRows') : bundlesFailed ? t('ledgerTab.bundlesUnavailable') : t('ledger.book.export.summaryHint'),
      disabled: !ready || sorted.length === 0 || bundlesFailed,
      run: () => downloadCsv(ledgerDaySummaryToCsv(daySummary, dateFrom, dateTo), ledgerCsvFileName(dateFrom, dateTo).replace('出納帳_', '出納帳合計_')),
    },
    {
      key: 'stats',
      label: t('ledger.book.export.stats'),
      hint: !ready ? t('ledger.book.export.loading') : bar.statsCsv.enabled ? t('ledger.book.export.statsHint') : t('ledger.book.export.statsNeedsOpen'),
      disabled: !ready || !bar.statsCsv.enabled,
      run: bar.statsCsv.onExport,
    },
  ];
  const colItems: { key: keyof LedgerBookColumns; label: string; disabled: boolean }[] = [
    { key: 'payment', label: t('ledger.book.col.payment'), disabled: false },
    { key: 'operator', label: t('ledger.book.col.operator'), disabled: false },
    { key: 'date', label: t('ledger.book.col.date'), disabled: !isMonth },
  ];

  const th = 'h-[34px] py-0 px-3 text-left text-xs font-semibold text-content-secondary whitespace-nowrap select-none';
  const sortTh = `${th} group cursor-pointer hover:bg-surface-hover transition-colors`;
  const sortHead = (key: LedgerSortKey, label: string, extra = '', title?: string) => (
    <th className={`${sortTh} ${extra}`} onClick={() => handleSort(key)} title={title}>
      {label}
      <SortMark active={resolvedSort.key === key} dir={resolvedSort.dir} />
    </th>
  );

  let body: ReactNode;
  if (state === 'loading') {
    body = (
      <div data-testid="ledger-book-skeleton" aria-busy="true" className="divide-y t-divide">
        {Array.from({ length: 14 }, (_, i) => (
          <div key={i} className="flex h-9 items-center gap-4 px-3">
            <span className="h-3 w-4 rounded bg-surface-alt" />
            <span className="h-3 w-12 rounded bg-surface-alt" />
            <span className="h-3 rounded bg-surface-alt" style={{ width: `${30 + ((i * 37) % 40)}%` }} />
            <span className="ml-auto h-3 w-24 rounded bg-surface-alt" />
          </div>
        ))}
      </div>
    );
  } else if (state === 'error') {
    body = (
      <div className="flex flex-col items-center gap-2 px-6 py-16 text-center" data-testid="ledger-book-error">
        <b className="accent-red">{t('ledger.book.error.title')}</b>
        <span className="text-sm text-content-secondary">{t('ledger.book.error.hint')}</span>
        <button type="button" onClick={onRetry} className={`${toolBtn} mt-2 h-9 px-4 text-sm`}>{t('ledger.book.error.retry')}</button>
      </div>
    );
  } else if (ledger.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
        <b className="text-content">{isMonth ? t('ledger.book.empty.month') : t('ledger.book.empty.day')}</b>
        <span className="text-sm text-content-secondary">{t('ledger.book.empty.hint')}</span>
      </div>
    );
  } else if (sorted.length === 0) {
    body = (
      <div className="flex flex-col items-center gap-2 px-6 py-16 text-center">
        <b className="text-content">{t('ledger.book.empty.noMatch')}</b>
        <span className="text-sm text-content-secondary">{t('ledger.book.empty.noMatchHint')}</span>
        <button
          type="button"
          onClick={() => { setSearchQuery(''); onClearFacet(); }}
          className={`${toolBtn} mt-2 h-9 px-4 text-sm`}
        >
          {t('ledger.book.empty.clearAll')}
        </button>
      </div>
    );
  } else {
    const rowOf = (entry: CashLedgerEntry, rowNo: number) => (
      <BookRow
        key={entry.id}
        entry={entry}
        rowNo={rowNo}
        cols={cols}
        isMonth={isMonth}
        running={seqMap.get(entry.id)?.running}
        runningMeaningful={runningMeaningful}
        expanded={expandedId === entry.id}
        menuAt={rowMenu?.id === entry.id ? rowMenu.at : null}
        colSpan={colSpan}
        role={role}
        onToggle={handleToggle}
        onMenu={handleRowMenu}
        onDone={handleRowDone}
      />
    );
    body = (
      <table className="system-table w-full table-fixed text-sm min-w-[880px]" data-testid="ledger-book-table">
        <thead className="sticky top-0 z-10 bg-surface-alt">
          <tr className="border-b border-line">
            <th className={`${th} w-10 px-2 text-center text-[10px] text-content-tertiary`} title={t('ledgerTab.rowNumberTooltip')}>
              {ledgerColLabel('daySeq')}
            </th>
            {isMonth && cols.date && sortHead('entryDate', ledgerColLabel('entryDate'), 'w-16 px-2', t('ledgerTab.dateSortTooltip'))}
            {sortHead('slipNo', ledgerColLabel('slipNo'), 'w-[5.5rem]')}
            {sortHead('customerName', ledgerColLabel('customerName'), '', t('ledgerTab.customerSortTooltip'))}
            {sortHead('plateNo', ledgerColLabel('plateNo'), 'w-28')}
            {cols.payment && sortHead('paymentMethod', ledgerColLabel('paymentMethod'), 'w-28 px-2', t('ledgerTab.paymentSortTooltip'))}
            {sortHead('amount', ledgerColLabel('amount'), 'w-44 text-right')}
            <th
              className={`${th} w-32 text-right ${runningMeaningful ? '' : 'text-content-tertiary/60'}`}
              title={runningMeaningful ? t('ledgerTab.runningTotalTooltip') : t('ledgerTab.runningTotalTooltipInactive')}
              data-testid="ledger-running-head"
            >
              {ledgerColLabel('runningTotal')}{runningMeaningful ? '' : t('ledger.book.runningInactiveSuffix')}
            </th>
            {cols.operator && sortHead('operatorName', ledgerColLabel('operatorName'), 'w-24')}
            {sortHead('confirmedAt', ledgerColLabel('confirmedAt'), 'w-16 px-2')}
            <th className={`${th} w-10 px-1`} aria-label={t('ledger.book.rowMore')} />
          </tr>
        </thead>
        <tbody className="divide-y t-divide">
          {visibleGroups
            ? visibleGroups.map((g) => (
                <Fragment key={g.date}>
                  <tr data-testid="ledger-date-group">
                    <td colSpan={colSpan} className="sticky top-[34px] z-[5] h-8 bg-surface-alt px-3 py-0 align-middle">
                      <span className="flex items-baseline gap-3 whitespace-nowrap text-xs">
                        <b className="text-content">
                          {g.date ? t('ledger.book.group.label', { m: Number(g.date.slice(5, 7)), d: Number(g.date.slice(8, 10)), wd: wd(g.date) }) : '—'}
                        </b>
                        <span className="text-content-secondary">{t('ledger.book.group.count', { count: g.count })}</span>
                        <b className="tabular-nums text-content">{fmtYen(g.cashTotal + g.nonCashTotal)}</b>
                        {g.nonCashCount > 0 && (
                          <span className="text-[11px] text-content-tertiary">
                            {t('ledgerTab.dateGroup.breakdown', { cash: fmtYen(g.cashTotal), count: g.nonCashCount, amount: fmtYen(g.nonCashTotal) })}
                          </span>
                        )}
                      </span>
                    </td>
                  </tr>
                  {g.entries.map((e, i) => rowOf(e, i + 1))}
                </Fragment>
              ))
            : sorted.slice(0, renderCount).map((e, i) => rowOf(e, i + 1))}
        </tbody>
      </table>
    );
  }

  // 担当者別集計（畳んだまま・今と同じ）
  const operatorStats = useMemo(() => {
    const map = new Map<string, { count: number; total: number }>();
    ledger.forEach((e) => {
      const name = e.operatorName || t('ledgerTab.operatorStats.unknownStaff');
      const stat = map.get(name) || { count: 0, total: 0 };
      stat.count++;
      stat.total += e.amount ?? 0;
      map.set(name, stat);
    });
    const totalAmount = ledger.reduce((s, e) => s + (e.amount ?? 0), 0);
    return { entries: [...map.entries()].sort((a, b) => b[1].total - a[1].total), totalAmount };
  }, [ledger, t]);

  return (
    <div className="space-y-3">
      <div
        data-testid="ledger-book"
        data-owns-touch-screen={fullscreen ? '' : undefined}
        className={
          fullscreen
            ? 'fixed inset-0 z-50 flex flex-col bg-surface-card'
            : 'flex flex-col rounded-xl border border-line bg-surface-card shadow-sm'
        }
      >
        {/* ═══ 顶栏 48px ═══ */}
        <div ref={topRef} className="relative shrink-0">
          <div className="flex h-12 items-center gap-2 border-b border-line px-3" data-testid="ledger-top-bar">
            {/* 見出しは頁の PageHeader。全画面のときだけ（PageHeader が隠れる）ここに名を出す */}
            {fullscreen && <span className="mr-1 shrink-0 text-base font-bold text-content">{t('ledger.title')}</span>}
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-surface-alt p-0.5">
              <button type="button" aria-pressed={range.mode === 'day'} onClick={() => onRangeChange(toLedgerDay(range, today))} className={segBtn(range.mode === 'day')}>
                {t('ledger.range.day')}
              </button>
              <button type="button" aria-pressed={range.mode === 'month'} onClick={() => onRangeChange(toLedgerMonth(range))} className={segBtn(range.mode === 'month')}>
                {t('ledger.range.month')}
              </button>
            </span>
            <span className="inline-flex shrink-0 items-center">
              <button
                type="button"
                onClick={() => onRangeChange(shiftLedgerRange(range, -1))}
                aria-label={isMonth ? t('ledger.range.prevMonth') : t('ledger.range.prevDay')}
                className="system-action system-action--inline h-8 w-8 rounded-md text-content-secondary hover:bg-surface-hover hover:text-content"
              >
                ‹
              </button>
              <LedgerDatePicker range={range} today={today} onPickDay={pickDay} onPickMonth={pickMonth} />
              <button
                type="button"
                onClick={() => onRangeChange(shiftLedgerRange(range, 1))}
                disabled={!canShiftLedgerRange(range, 1, today)}
                aria-label={isMonth ? t('ledger.range.nextMonth') : t('ledger.range.nextDay')}
                className="system-action system-action--inline h-8 w-8 rounded-md text-content-secondary hover:bg-surface-hover hover:text-content disabled:opacity-30"
              >
                ›
              </button>
            </span>
            <span className="h-5 w-px shrink-0 bg-line" aria-hidden />
            <span className="relative flex min-w-0 flex-1">
            <span ref={chipsRef} className="tab-scroll-hide flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overflow-y-hidden" data-testid="ledger-chips">
              {chipsShown ? (
                <>
                  {dayStatusChip}
                  {bar.formulaChip}
                  {bar.pendingChip}
                  {bar.statsChip}
                  {/* ↓ 件数のあるときだけ出る物は最後尾。出入りしても左の物は動かない（裁定 111） */}
                  {unpaid.count > 0 && (
                    <a
                      href="/payables"
                      target="_blank"
                      rel="noopener noreferrer"
                      title={t('ledgerTab.unpaidLinkTooltip')}
                      className="system-action system-action--inline inline-flex h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-3 text-[13px] font-semibold accent-amber-border accent-amber-bg accent-amber"
                    >
                      <span aria-hidden>⚠</span>
                      {t('ledgerTab.unpaidLink', { count: unpaid.count, amount: fmtYen(unpaid.total) })}
                    </a>
                  )}
                  {bar.alertChips}
                </>
              ) : (
                <span className="inline-flex h-8 items-center rounded-full border border-line px-3 text-[13px] text-content-tertiary" data-testid="ledger-chips-checking">
                  {t('ledger.book.chip.checking')}
                </span>
              )}
            </span>
            {chipsMore.left && <span aria-hidden data-no-jump="float" data-testid="ledger-chips-more-left" className="pointer-events-none absolute inset-y-0 left-0 w-6 bg-gradient-to-r from-surface-card to-transparent" />}
            {chipsMore.right && <span aria-hidden data-no-jump="float" data-testid="ledger-chips-more-right" className="pointer-events-none absolute inset-y-0 right-0 w-6 bg-gradient-to-l from-surface-card to-transparent" />}
            </span>
            <span className="ml-auto flex shrink-0 items-baseline gap-2 tabular-nums" data-testid="ledger-total">
              <span className="text-xs text-content-secondary" title={t('ledgerTab.countLoadedOnly')}>
                {state !== 'ok'
                  ? t('ledger.book.countLoading')
                  : isFiltering
                    ? t('ledger.book.countFiltered', { total: ledger.length, shown: sorted.length })
                    : t('ledgerTab.countRecorded', { count: summary?.ledgerCount ?? ledger.length })}
              </span>
              <b className="text-lg text-content">{state !== 'ok' ? '—' : fmtYen(sortedTotal)}</b>
            </span>
          </div>
          {bar.overlay && (
            <div
              data-ledger-pop="bar"
              data-testid="ledger-overlay"
              className="absolute inset-x-2 top-full z-30 mt-1 max-h-[min(72vh,680px)] overflow-y-auto rounded-xl border border-line bg-surface-card p-3 shadow-xl"
            >
              {bar.overlay}
            </div>
          )}
        </div>

        {/* ═══ 道具栏（1 行・折り返さない） ═══ */}
        <div ref={menuRef} className="relative flex h-12 shrink-0 items-center gap-2 border-b border-line bg-surface-alt px-3" data-testid="ledger-toolbar">
          <div className="relative flex h-8 w-[22rem] max-w-[40%] shrink-0 items-center gap-1 rounded-lg border border-line bg-surface-input pl-2 pr-1">
            <span aria-hidden className="text-content-tertiary">⌕</span>
            {facet && (
              <span className="inline-flex max-w-[45%] shrink-0 items-center gap-1 rounded-md accent-blue-bg px-1.5 text-xs font-bold accent-blue" data-testid="ledger-facet-token">
                <span className="truncate">{ledgerFacetLabel(facet)}</span>
                <button type="button" onClick={onClearFacet} aria-label={t('ledgerTab.clearFacet')} className="system-action system-action--inline hover:brightness-75">✕</button>
              </span>
            )}
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('ledger.book.searchPlaceholder')}
              aria-label={t('ledger.book.searchAria')}
              className="system-field h-full min-w-0 flex-1 border-none bg-transparent px-1 text-sm text-content outline-none"
            />
            {searchQuery && (
              <button type="button" onClick={() => setSearchQuery('')} aria-label={t('ledger.book.clearSearch')} className="system-action system-action--inline h-6 w-6 shrink-0 rounded text-xs text-content-tertiary hover:text-content">
                ✕
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={handleResetSort}
            disabled={!isNonDefaultSort}
            title={isNonDefaultSort ? t('ledgerTab.resetSortTooltip') : t('ledger.book.resetSortDefault')}
            className={toolBtn}
            data-testid="ledger-reset-sort"
          >
            <span aria-hidden>↺</span>
            {t('ledger.book.resetSort')}
          </button>
          <span className="min-w-0 flex-1 truncate text-xs text-content-secondary tabular-nums" data-testid="ledger-day-summary">
            {state !== 'ok' || sorted.length === 0
              ? '—'
              : bundlesFailed
                ? t('ledgerTab.bundlesUnavailable')
                : t('ledgerTab.daySummary', {
                    transactions: daySummary.transactions, slips: daySummary.slips,
                    stampCount: daySummary.stampCount, stampTotal: daySummary.stampTotal.toLocaleString('ja-JP'),
                    cashActual: daySummary.cashActual.toLocaleString('ja-JP'),
                  })}
          </span>
          <button type="button" onClick={() => openMenu('export')} aria-expanded={menu === 'export'} className={toolBtn} data-testid="ledger-export-button">
            {t('ledger.book.export')} <span aria-hidden className="text-[10px]">▾</span>
          </button>
          <button type="button" onClick={() => openMenu('cols')} aria-expanded={menu === 'cols'} className={toolBtn} data-testid="ledger-columns-button">
            {t('ledger.book.columns')} <span aria-hidden className="text-[10px]">▾</span>
          </button>
          <button
            type="button"
            onClick={() => setFullscreen((v) => !v)}
            title={fullscreen ? t('ledgerTab.fullscreenExit') : t('ledgerTab.fullscreenEnter')}
            aria-label={fullscreen ? t('ledgerTab.fullscreenExitAria') : t('ledgerTab.fullscreenEnterAria')}
            className={`${toolBtn} w-8 justify-center px-0`}
          >
            <span aria-hidden>⛶</span>
          </button>
          {menu === 'export' && (
            <div role="menu" data-ledger-pop="export" className="absolute right-12 top-full z-30 mt-1 w-72 rounded-xl border border-line bg-surface-card p-1 shadow-xl">
              {exportItems.map((it) => (
                <button
                  key={it.key}
                  type="button"
                  role="menuitem"
                  disabled={it.disabled}
                  onClick={() => { setMenu(null); it.run(); }}
                  data-testid={`ledger-export-${it.key}`}
                  className="system-action system-action--inline flex w-full flex-col items-start rounded-lg px-3 py-2 text-left hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span className="text-sm font-semibold text-content">{it.label}</span>
                  <span className="text-[11px] text-content-tertiary">{it.hint}</span>
                </button>
              ))}
            </div>
          )}
          {menu === 'cols' && (
            <div role="menu" data-ledger-pop="cols" className="absolute right-3 top-full z-30 mt-1 w-80 rounded-xl border border-line bg-surface-card p-1 shadow-xl">
              {colItems.map((it) => (
                <button
                  key={it.key}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={cols[it.key]}
                  disabled={it.disabled}
                  onClick={() => toggleCol(it.key)}
                  data-testid={`ledger-col-${it.key}`}
                  className="system-action system-action--inline flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm text-content hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <span
                    aria-hidden
                    className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[11px] ${
                      cols[it.key] ? 'accent-blue-border accent-blue-bg accent-blue' : 'border-line bg-surface-card'
                    }`}
                  >
                    {cols[it.key] ? '✓' : ''}
                  </span>
                  {it.label}
                </button>
              ))}
              <div className="mt-1 border-t border-line px-3 pb-1 pt-2 text-[11px] text-content-tertiary">{t('ledger.book.col.note')}</div>
            </div>
          )}
        </div>

        {/* ═══ 表（この枠の中だけが滑る・見出しは貼り付く） ═══ */}
        <div
          className={`system-data-region overflow-auto ${fullscreen ? 'min-h-0 flex-1' : 'h-[max(360px,calc(100vh-204px))]'}`}
          data-testid="ledger-book-region"
        >
          {body}
        </div>
      </div>

      {state === 'ok' && ledger.length > 0 && operatorStats.entries.length > 0 && (
        <details className="group overflow-hidden rounded-xl border border-line bg-surface-card shadow-sm">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 bg-surface-alt px-5 py-2.5 max-md:min-h-touch">
            <h3 className="system-section-title flex items-center gap-2 text-sm font-semibold text-content">
              <span className="text-xs text-content-tertiary transition-transform group-open:rotate-90">▶</span>
              {t('ledgerTab.operatorStats.title')}
            </h3>
            <span className="text-xs text-content-secondary">
              {t('ledgerTab.operatorStats.summaryLine', { people: operatorStats.entries.length, count: ledger.length, amount: fmtYen(operatorStats.totalAmount) })}
            </span>
          </summary>
          <div className="system-data-region overflow-x-auto">
            <table className="system-table w-full text-sm">
              <thead>
                <tr className="border-b border-line">
                  <th className="px-5 py-2 text-left text-xs font-semibold text-content-secondary">{t('ledgerTab.operatorStats.name')}</th>
                  <th className="px-4 py-2 text-right text-xs font-semibold text-content-secondary">{t('ledgerTab.operatorStats.count')}</th>
                  <th className="px-4 py-2 text-right text-xs font-semibold text-content-secondary">{t('ledgerTab.operatorStats.amount')}</th>
                  <th className="px-4 py-2 text-right text-xs font-semibold text-content-secondary">{t('ledgerTab.operatorStats.share')}</th>
                </tr>
              </thead>
              <tbody className="divide-y t-divide">
                {operatorStats.entries.map(([name, stat]) => (
                  <tr key={name} className="hover:bg-surface-hover">
                    <td className="px-5 py-2 font-medium text-content">{name}</td>
                    <td className="px-4 py-2 text-right text-content-secondary">{stat.count}{t('ledger.kpi.countUnit')}</td>
                    <td className="px-4 py-2 text-right font-semibold text-content">{fmtYen(stat.total)}</td>
                    <td className="px-4 py-2 text-right text-content-secondary">
                      {operatorStats.totalAmount > 0 ? `${((stat.total / operatorStats.totalAmount) * 100).toFixed(1)}%` : '-'}
                    </td>
                  </tr>
                ))}
                <tr className="border-t-2 border-line bg-surface-alt font-semibold">
                  <td className="px-5 py-2 text-content">{t('ledgerTab.operatorStats.total')}</td>
                  <td className="px-4 py-2 text-right text-content">{ledger.length}{t('ledger.kpi.countUnit')}</td>
                  <td className="px-4 py-2 text-right text-content">{fmtYen(operatorStats.totalAmount)}</td>
                  <td className="px-4 py-2 text-right text-content">100%</td>
                </tr>
              </tbody>
            </table>
          </div>
        </details>
      )}
    </div>
  );
}
