import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { useSlipEditLogStore } from '../stores/useSlipEditLogStore';
import {
  toEditRow, isDestructive, matchesQuery, summarizeLostItems,
  fieldLabel, formatValue, isDisplayChange, eventLabel,
  type SlipEdit,
} from '../utils/slipEditLog';
import { getVisualState, isLockedVisualState, hasTabContent } from '../utils/slipTabState';
import { formatPlateNo } from './PlateCard';
import { useI18n } from '../i18n/useI18n';

interface Props {
  open: boolean;
  onClose: () => void;
}

/** 絶対時刻で出す。⚠️「3分前」ではない — 録画を巻き戻すときに入れる検索条件がこれ */
function clock(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const today = new Date();
  const sameDay = d.getFullYear() === today.getFullYear()
    && d.getMonth() === today.getMonth() && d.getDate() === today.getDate();
  return sameDay ? `${hh}:${mm}` : `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

function yen(v: string): string {
  const n = Number(v);
  return Number.isFinite(n) && v !== '' ? n.toLocaleString() : '—';
}

/**
 * 明細の列は入力表と同じ並び — 目が 1:1 でどのマスに打ち直すか分かるように。
 *
 * <p>React の外の静的配列なので t を呼べない。<b>鍵だけ持ち、字面は描画側で引く</b>。</p>
 */
const ITEM_COLS = [
  { key: 'productName', labelKey: 'ui.history.col.productName' },
  { key: 'unit', labelKey: 'ui.history.col.unit' },
  { key: 'grossWeight', labelKey: 'ui.history.col.grossWeight' },
  { key: 'emptyWeight', labelKey: 'ui.history.col.emptyWeight' },
  { key: 'dustRate', labelKey: 'ui.history.col.dustRate' },
  { key: 'weightDeduction', labelKey: 'ui.history.col.weightDeduction' },
  { key: 'unitPrice', labelKey: 'ui.history.col.unitPrice' },
  { key: 'amount', labelKey: 'ui.history.col.amount' },
] as const;

/**
 * 入力の記録 — クリアやリセットで消えた入力を、あとから読む・戻す。
 *
 * <p><b>なぜ表なのか（大王裁定 2026-08-16）。</b> ふだん探すのは「さっき消したやつ」なので、
 * 1画面に多く入り、<b>総重量の列が縦に揃う</b>ほうが速い。
 * 行を押すと、入力表と同じ並びの明細が下に開く。</p>
 *
 * <p><b>読むことが主で、戻すことは従。</b> 現場が監視カメラを巻き戻して探しているのは
 * <b>数字そのもの</b>で、トラックが待っている状況では
 * 「読んで打ち直す」ほうが「まるごと戻す」より安全なことが多い。
 * だから数値はクリックでコピーできる。</p>
 */
export default function InputHistoryDialog({ open, onClose }: Props) {
  const { t } = useI18n();
  const edits = useSlipEditLogStore(s => s.edits);
  const restoreById = useSlipEditLogStore(s => s.restoreById);
  const tabs = useSlipTabStore(s => s.tabs);
  const activeTabId = useSlipTabStore(s => s.activeTabId);
  const addTab = useSlipTabStore(s => s.addTab);

  const [showAll, setShowAll] = useState(false);
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState<number | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusFrame = requestAnimationFrame(() => searchRef.current?.focus());
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
        return;
      }
      if (e.key !== 'Tab' || !dialogRef.current) return;
      const focusable = [...dialogRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
      )].filter(el => !el.hasAttribute('aria-hidden'));
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      cancelAnimationFrame(focusFrame);
      document.removeEventListener('keydown', onKey);
      previouslyFocused?.focus();
    };
  }, [open, onClose]);

  // 開くたびに最新を選んでおく（いちばん当たる確率が高い）
  useEffect(() => {
    if (!open) return;
    setOpenId(null);
    setQuery('');
  }, [open]);

  const rows = useMemo(() => {
    const list = edits
      .filter(e => (showAll ? true : isDestructive(e)))
      .filter(e => matchesQuery(e, query));
    return [...list].reverse();   // 新しい順
  }, [edits, showAll, query]);

  const destructiveCount = useMemo(() => edits.filter(isDestructive).length, [edits]);

  if (!open) return null;

  const activeTab = tabs.find(tab => tab.id === activeTabId);
  const activeLocked = activeTab ? isLockedVisualState(getVisualState(activeTab)) : false;
  const activeHasContent = activeTab ? hasTabContent(activeTab) : false;

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(t('ui.history.copied', { what }), { id: 'copy-value', duration: 2000 });
    } catch {
      // 安全なコンテキストでないと clipboard が無い。数値は user-select:all にしてあるので手で取れる
      toast.info(t('ui.history.copyFailed'), { id: 'copy-value' });
    }
  };

  const restore = (edit: SlipEdit, toNewTab: boolean) => {
    let targetId = activeTabId;
    if (toNewTab) {
      addTab();
      targetId = useSlipTabStore.getState().activeTabId;
    }
    // ⚠️ 錠はストア側が持つ。ここで false が返るのは画面と状態がずれたときなので、
    //    「成功しました」を出さずに理由を言う
    if (!restoreById(edit.id, targetId)) {
      toast.error(t('ui.history.restoreLocked'), { id: 'restore-locked' });
      return;
    }
    onClose();
    toast.success(toNewTab ? t('ui.history.restoredToNewTab') : t('ui.history.restored'), {
      description: toNewTab ? t('ui.history.restoredKeepDesc') : undefined,
    });
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-start justify-center p-4 pt-16">
      <button
        type="button"
        tabIndex={-1}
        aria-hidden="true"
        onClick={onClose}
        className="absolute inset-0 cursor-default bg-black/40"
      />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="input-history-title"
        className="relative w-full max-w-3xl rounded-xl bg-surface-card shadow-2xl border border-line overflow-hidden flex flex-col max-h-[80vh]"
      >
        {/* ── 見出し ── */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-line shrink-0">
          <div>
            <h2 id="input-history-title" className="text-base font-bold text-content">{t('ui.history.title')}</h2>
            <p className="text-[11px] text-content-tertiary mt-0.5">
              {t('ui.history.subtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('ui.dialog.closeEsc')}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-content-tertiary hover:bg-surface-hover"
            title={t('ui.dialog.closeEsc')}
          >
            <svg className="w-4 h-4" viewBox="0 0 20 20" fill="currentColor">
              <path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd" />
            </svg>
          </button>
        </div>

        {/* ── 絞り込み ── */}
        <div className="flex items-center gap-2 px-5 py-2 border-b border-line shrink-0 flex-wrap">
          <input
            ref={searchRef}
            type="search"
            value={query}
            onChange={e => setQuery(e.target.value)}
            placeholder={t('ui.history.searchPlaceholder')}
            autoComplete="off"
            className="flex-1 min-w-[140px] px-2.5 py-1.5 text-sm rounded-lg bg-surface-alt border border-line text-content placeholder:text-content-tertiary outline-none focus:border-emerald-500"
          />
          <button
            type="button"
            onClick={() => setShowAll(v => !v)}
            className={`px-2.5 py-1.5 text-xs rounded-lg border transition-colors ${
              showAll
                ? 'border-emerald-500 text-emerald-600 dark:text-emerald-400'
                : 'border-line text-content-secondary hover:bg-surface-hover'
            }`}
            title={showAll ? t('ui.history.filterToLostTooltip') : t('ui.history.showAllTooltip')}
          >
            {showAll ? t('ui.history.filter.all') : t('ui.history.filter.lostOnly')}
          </button>
        </div>

        {/* ── 本体 ── */}
        <div className="overflow-auto grow">
          {rows.length === 0 ? (
            <div className="px-5 py-12 text-center">
              <p className="text-sm text-content-secondary font-medium">
                {edits.length === 0 ? t('ui.history.emptyNone') : t('ui.history.emptyNoMatch')}
              </p>
              <p className="text-[11px] text-content-tertiary mt-2 leading-relaxed">
                {edits.length === 0 ? (
                  <>
                    {t('ui.history.emptyHint1')}<br />
                    {t('ui.history.emptyHint2')}
                  </>
                ) : (
                  <>{t('ui.history.hasRecordsHint', { count: destructiveCount })}</>
                )}
              </p>
            </div>
          ) : (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-surface-alt">
                <tr className="text-[10.5px] text-content-tertiary whitespace-nowrap">
                  <th className="text-left font-medium px-2 sm:px-3 py-2">{t('ui.history.th.time')}</th>
                  <th className="text-left font-medium px-2 sm:px-3 py-2">{t('ui.history.th.plateNo')}</th>
                  <th className="text-left font-medium px-3 py-2 hidden md:table-cell">{t('ui.history.th.customerName')}</th>
                  <th className="text-left font-medium px-2 sm:px-3 py-2">{t('ui.history.th.whatField')}</th>
                  <th className="text-right font-medium px-2 sm:px-3 py-2">{t('ui.history.col.grossWeight')}</th>
                  <th className="text-right font-medium px-2 sm:px-3 py-2">{t('ui.history.col.amount')}</th>
                  <th className="text-left font-medium px-3 py-2 hidden sm:table-cell">{t('ui.history.th.cause')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map(edit => {
                  const r = toEditRow(edit, t);
                  const isOpen = openId === edit.id;
                  return (
                    <RowBlock
                      key={edit.id}
                      edit={edit}
                      row={r}
                      isOpen={isOpen}
                      onToggle={() => setOpenId(isOpen ? null : edit.id)}
                      onCopy={copy}
                      activeLocked={activeLocked}
                      activeHasContent={activeHasContent}
                      onRestore={restore}
                    />
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <div className="px-5 py-2 border-t border-line shrink-0 text-[11px] text-content-tertiary">
          {t('ui.history.footer')}
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────

interface RowProps {
  edit: SlipEdit;
  row: ReturnType<typeof toEditRow>;
  isOpen: boolean;
  onToggle: () => void;
  onCopy: (text: string, what: string) => void;
  activeLocked: boolean;
  activeHasContent: boolean;
  onRestore: (edit: SlipEdit, toNewTab: boolean) => void;
}

function RowBlock({ edit, row, isOpen, onToggle, onCopy, activeLocked, activeHasContent, onRestore }: RowProps) {
  const { t } = useI18n();
  const lost = summarizeLostItems(edit);
  const [showSteps, setShowSteps] = useState(false);

  // 明細を行ごとに組み直す（消える前の値だけ）
  const itemRows = new Map<number, Record<string, string>>();
  for (const c of edit.changes) {
    if (c.row === null || c.before === '') continue;
    const b = itemRows.get(c.row) ?? {};
    b[c.field] = c.before;
    itemRows.set(c.row, b);
  }
  const headerLost = edit.changes.filter(c => c.row === null && c.before !== '' && isDisplayChange(c));

  return (
    <>
      <tr
        className={`border-b border-line transition-colors ${
          isOpen ? 'bg-surface-alt' : 'hover:bg-surface-hover'
        }`}
      >
        <td className="px-2 sm:px-3 py-2 tabular-nums text-content-secondary whitespace-nowrap">{clock(row.time)}</td>
        <td className="px-2 sm:px-3 py-2 tabular-nums font-semibold text-content whitespace-nowrap">
          {row.plateNo ? formatPlateNo(row.plateNo) : <span className="font-normal text-content-tertiary text-xs">{t('ui.common.noPlateNo')}</span>}
        </td>
        <td className="px-3 py-2 text-content-secondary max-w-[130px] truncate hidden md:table-cell">
          {row.customerName || <span className="text-content-tertiary">—</span>}
        </td>
        <td className="p-0 text-content max-w-[110px] sm:max-w-[150px]">
          <button
            type="button"
            onClick={onToggle}
            aria-expanded={isOpen}
            className="w-full px-2 sm:px-3 py-2 text-left truncate rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-inset"
          >
            {row.what || <span className="text-content-tertiary text-xs">{t('ui.history.noProductName')}</span>}
            {row.extraItems > 0 && <span className="text-[11px] text-content-tertiary ml-1.5">{t('ui.history.moreItems', { count: row.extraItems })}</span>}
          </button>
        </td>
        <td className="px-2 sm:px-3 py-2 text-right tabular-nums font-semibold text-content whitespace-nowrap">
          {row.grossWeight ? `${row.grossWeight}${row.unit ? ` ${row.unit}` : ''}` : <span className="font-normal text-content-tertiary">—</span>}
        </td>
        <td className="px-2 sm:px-3 py-2 text-right tabular-nums text-content-secondary whitespace-nowrap">
          {row.amount ? `¥${yen(row.amount)}` : '—'}
        </td>
        <td className="px-3 py-2 text-[11px] text-content-tertiary whitespace-nowrap hidden sm:table-cell">{row.cause}</td>
      </tr>

      {isOpen && (
        <tr className="bg-surface-alt border-b border-line">
          <td colSpan={7} className="px-2 sm:px-3 pb-3">
            {/* 消えた伝票のヘッダー欄 */}
            <div className="sm:hidden text-[11px] text-content-tertiary mb-1.5">
              {row.cause}{row.customerName ? ` ／ ${row.customerName}` : ''}
            </div>
            {headerLost.length > 0 && (
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11.5px] text-content-secondary mb-2">
                {headerLost.map(c => (
                  <span key={c.field}>
                    <span className="text-content-tertiary">{fieldLabel(c, t)}</span>{' '}
                    <span className="text-content select-all">{formatValue(c, t, 'before')}</span>
                  </span>
                ))}
              </div>
            )}

            {/* 明細 — 入力表と同じ列順。数字はクリックでコピー */}
            {itemRows.size > 0 ? (
              <div className="overflow-x-auto">
                <table className="text-[11.5px] min-w-[460px] w-full">
                  <thead>
                    <tr className="text-[10px] text-content-tertiary">
                      {ITEM_COLS.map((c, i) => (
                        <th key={c.key} className={`font-medium py-1 px-1.5 ${i === 0 ? 'text-left' : 'text-right'}`}>
                          {t(c.labelKey)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {[...itemRows.entries()].sort((a, b) => a[0] - b[0]).map(([rowIdx, v]) => (
                      <tr key={rowIdx} className="border-t border-line">
                        {ITEM_COLS.map((c, i) => {
                          const val = v[c.key] ?? '';
                          return (
                            <td key={c.key} className={`py-1 px-1 ${i === 0 ? 'text-left' : 'text-right tabular-nums'}`}>
                              {val ? (
                                <button
                                  type="button"
                                  onClick={() => onCopy(val, val)}
                                  title={t('ui.history.clickToCopy')}
                                  className={`w-full py-0.5 px-0.5 select-all text-content hover:underline rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 ${i === 0 ? 'text-left' : 'text-right'}`}
                                >
                                  {val}
                                </button>
                              ) : <span className="text-content-tertiary">—</span>}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="text-[11.5px] text-content-secondary py-1">
                {edit.changes.filter(isDisplayChange).map((c, i) => (
                  <div key={i}>
                    <span className="text-content-tertiary">{fieldLabel(c, t)}</span>{' '}
                    <span className="select-all">{formatValue(c, t, 'before')} → {formatValue(c, t, 'after')}</span>
                  </div>
                ))}
              </div>
            )}

            {/* 操作 */}
            <div className="flex items-center gap-2 mt-3 flex-wrap">
              {activeLocked ? (
                <span className="text-[11px] text-content-tertiary">
                  {t('ui.history.lockedNotice')}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => onRestore(edit, activeHasContent)}
                  className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white"
                >
                  {activeHasContent ? t('ui.history.restoreToNewTab') : t('ui.history.restoreToThisTab')}
                </button>
              )}
              {lost.length > 0 && (
                <button
                  type="button"
                  onClick={() => onCopy(lost.map(l => l.text).join(' / '), t('ui.history.contentWord'))}
                  className="px-3 py-1.5 text-xs rounded-lg border border-line text-content-secondary hover:bg-surface-hover"
                >
                  {t('ui.history.copyContent')}
                </button>
              )}
              <span className="text-[11px] text-content-tertiary tabular-nums">
                {t('ui.history.startedAt', { time: clock(edit.startedAt) })}
              </span>
              <button
                type="button"
                onClick={() => setShowSteps(v => !v)}
                className="ml-auto text-[11px] text-content-tertiary hover:text-content underline"
              >
                {showSteps ? t('ui.history.stepsClose') : t('ui.history.stepsOpen')}
              </button>
            </div>

            {/*
              ⚠️ 大王の裁定は「消えた1枚」と「1回ごとの変更」の両方。
              表（案2）が前者で、ここが後者。畳んであるので普段は邪魔にならない。
            */}
            {showSteps && <StepList edit={edit} />}
          </td>
        </tr>
      )}
    </>
  );
}

/** その伝票（同じタブ・同じ世代）で打った順の経過 — 「最初に打ったのはいくつ？」に答える */
function StepList({ edit }: { edit: SlipEdit }) {
  const { t } = useI18n();
  const all = useSlipEditLogStore(s => s.edits);
  const steps = all.filter(e =>
    e.tabId === edit.tabId && e.generation === edit.generation && e.startedAt <= edit.startedAt);

  return (
    <div className="mt-2 pl-3 border-l-2 border-line">
      {steps.length <= 1 ? (
        <p className="text-[11px] text-content-tertiary py-1">{t('ui.history.stepsTooOld')}</p>
      ) : steps.map(s => {
        const shown = s.changes.filter(isDisplayChange);
        const destructive = isDestructive(s);
        return (
          <div key={s.id} className="flex items-baseline gap-3 py-0.5 text-[11.5px]">
            <span className="tabular-nums text-content-tertiary w-10 shrink-0">{clock(s.startedAt)}</span>
            <span className={destructive ? 'text-rose-500 dark:text-rose-400' : 'text-content-tertiary'}>
              {destructive ? eventLabel(s, t) : (shown[0] ? fieldLabel(shown[0], t) : '')}
            </span>
            <span className="ml-auto text-right text-content select-all tabular-nums">
              {destructive
                ? t('ui.history.clearedFields', { count: shown.length })
                : shown[0] && (shown[0].before
                    ? <>
                        <s className="text-content-tertiary">{formatValue(shown[0], t, 'before')}</s>
                        {' → '}{formatValue(shown[0], t, 'after')}
                      </>
                    : formatValue(shown[0], t, 'after'))}
            </span>
          </div>
        );
      })}
    </div>
  );
}
