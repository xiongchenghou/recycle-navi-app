import { memo, useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { cashApi } from '../api/cashManagement';
import { cashDailyApi } from '../api/cashDaily';
import { useI18n } from '../i18n/useI18n';
import { jstToday } from '../utils/transitionalDeduction';
import { yen } from '../utils/dailyLedgerChip';
import { ORDER_SHORTCUT_EVENT } from '../utils/orderShortcuts';
import OrderShortcutCaps from './OrderShortcutCaps';
import { DENOMINATIONS, toCountPayload, type Denomination, type DenominationKey } from '../utils/denominations';
import {
  RARE_KEYS, describeRefill, emptyRefillInput, refillLog, refillSheetsOf, refillTotal, shiftDay, stepRefill, summarizeRefills,
  toSheetInput, type DeletedRefill, type RefillInput, type RefillSummary,
} from '../utils/cashRefill';

/** 取り消しの猶予（sonner の action が出ている間）。記録の削除は後からでも累計画面から出来る */
const UNDO_MS = 10_000;
/** toast の「取り消す」で残す理由（押した直後の打ち間違いの取り消し） */
const UNDO_REASON = '記録直後の取り消し';

function newKey(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `refill-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * 開単頁タブバー右の「現金補充 ¥本日累計」（大王 2026-10-06・草稿 v24 定稿）。
 *
 * <p>押すと（または F4）小さな面板が下に出る。1 金種 1 行、左の大きな「束／本」± が主役、
 * 右の小さな「枚」は端数。Enter で記録。記録すると「本日累計」へ切り替わり、右上の toast に
 * 「取り消す」。累計は当日の ADDITIONAL 入金（日次精算頁の「入金」と同じ表）を金種で足した値。</p>
 *
 * <p>🔴 書き込みは現金日結（新）の ② と同じ口（{@code cashDailyApi.postReplenish} の add／{@code deleteReplenish}・v3）。
 * 同じ記録を読むので、どちらで足しても直しても一緒に変わる。取り消しは理由を残す（toast の取り消しは「記録直後の取り消し」）。</p>
 */
function CashRefillChip() {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<'entry' | 'today'>('entry');
  const [input, setInput] = useState<RefillInput>(emptyRefillInput);
  const [notes, setNotes] = useState('');
  const [summary, setSummary] = useState<RefillSummary | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showRare, setShowRare] = useState(false);
  /** 累計の頁で見ている日（既定は今日）。過去の日は見るだけ（足す・取り消すは出さない）—— 大王 10-12「要能追溯」 */
  const [day, setDay] = useState(jstToday);
  /** 見ている日の取消と（過去の日だけ）その日の補充。今日の補充は角標と同じ summary を使う（取り直さない） */
  const [dayView, setDayView] = useState<{ day: string; summary: RefillSummary | null; deleted: DeletedRefill[] } | null>(null);
  /** 一覧の「取り消す」を押した行（理由を入れてから取り消す） */
  const [undoing, setUndoing] = useState<{ id: number; amount: number; reason: string } | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  /** 面板は body へ出す（☰ の一覧の中から開いても画面の真ん中に出す・下が切れない・大王 2026-11-23 問答卡） */
  const popRef = useRef<HTMLDivElement | null>(null);
  const firstInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await cashApi.getDeposits(jstToday());
      setSummary(summarizeRefills(res.data ?? []));
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }, []);

  // 見ている日の補充と取消（取消は監査から。取れなくても補充の一覧は出す）
  const loadDay = useCallback(async (target: string) => {
    const gone = await Promise.resolve().then(() => cashDailyApi.getReplenishToday(target))
      .then((r) => r.cancelled ?? []).catch(() => [] as DeletedRefill[]);
    let past: RefillSummary | null = null;
    if (target !== jstToday()) {
      try {
        past = summarizeRefills((await cashApi.getDeposits(target)).data ?? []);
      } catch {
        setDayView(null);
        return;
      }
    }
    setDayView({ day: target, summary: past, deleted: gone });
  }, []);

  // 角標は開かなくても出す（「今日いくら足したか」が一目で分かるのが要件）。開いた時は取り直す
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (open) void load(); }, [open, load]);
  useEffect(() => { if (open && view === 'today') void loadDay(day); }, [open, view, day, loadDay, summary]);

  const openEntry = useCallback(() => {
    setOpen(true);
    setView('entry');
    // 面板が描かれてから 1万円札の「束」へ焦点（Enter までキーボードだけで済む）
    setTimeout(() => firstInputRef.current?.focus(), 0);
  }, []);
  const close = useCallback(() => setOpen(false), []);

  // ショートカット（既定 F4・本人が変えられる・大王 2026-10-26）で開く／もう一度で閉じる（開くと閉じるを一つで・大王 2026-10-25）。
  // キーの判定（変換中・下拉の上の F4 は取らない等）は useOrderShortcuts。ここは届いた合図で開閉するだけ。Esc・外側の押下で閉じる
  useEffect(() => {
    const onShortcut = (e: Event) => {
      if ((e as CustomEvent).detail !== 'cashRefill') return;
      if (open) close(); else openEntry();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && open) close();
    };
    const onDown = (e: Event) => {
      const target = e.target as Node | null;
      if (open && rootRef.current && !rootRef.current.contains(target) && !popRef.current?.contains(target)) close();
    };
    window.addEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('touchstart', onDown);
    return () => {
      window.removeEventListener(ORDER_SHORTCUT_EVENT, onShortcut);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('touchstart', onDown);
    };
  }, [open, openEntry, close]);

  const total = refillTotal(input);
  const setCell = (key: DenominationKey, field: 'bundles' | 'loose', value: string) =>
    setInput((prev) => ({ ...prev, [key]: { ...prev[key], [field]: value } }));

  const clear = () => { setInput(emptyRefillInput()); setNotes(''); };

  const save = async () => {
    if (saving || total <= 0) return;
    setSaving(true);
    const amount = total;
    try {
      const res = await cashDailyApi.postReplenish({
        date: jstToday(),
        add: toCountPayload(toSheetInput(input)) ?? {},
        idempotencyKey: newKey(),
        ...(notes.trim() ? { notes: notes.trim() } : {}),
      });
      // 応答の一覧で一番新しい行（id 最大）が今の 1 回
      const saved = res.rows.reduce<{ id: number; amount: number } | null>((best, r) => {
        const id = Number(r.id);
        return best === null || id > best.id ? { id, amount: r.amount } : best;
      }, null) ?? { id: -1, amount };
      clear();
      await load();
      setView('today');
      const todayTotal = (summary?.total ?? 0) + amount;
      toast(t('ui.tab.cashRefillRecorded', { amount: yen(amount), total: yen(todayTotal) }), {
        duration: UNDO_MS,
        action: {
          label: t('ui.tab.cashRefillUndo'),
          onClick: () => { void undo(saved, UNDO_REASON); },
        },
      });
    } catch {
      toast.error(t('ui.tab.cashRefillFailed'));
    } finally {
      setSaving(false);
    }
  };

  const undo = async (row: { id: number; amount: number }, reason: string) => {
    if (row.id < 0 || !reason.trim()) return;
    try {
      await cashDailyApi.deleteReplenish({ id: row.id, reason: reason.trim() });
      setUndoing(null);
      await load();
      await loadDay(jstToday());
      toast(t('ui.tab.cashRefillUndone', { amount: yen(Number(row.amount)) }));
    } catch {
      toast.error(t('ui.tab.cashRefillUndoFailed'));
    }
  };

  const onInputKey = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); }
  };

  const visible = DENOMINATIONS.filter((d) =>
    showRare || !RARE_KEYS.includes(d.key) || (summary?.sheets[d.key] ?? 0) > 0);
  const badge = failed || summary == null ? '—' : yen(summary.total);
  const today = jstToday();
  const isToday = day === today;
  const viewed = dayView?.day === day ? dayView : null;
  const shownSummary = isToday ? (failed ? null : summary) : viewed?.summary ?? null;
  const log = shownSummary ? refillLog(shownSummary.rows, viewed?.deleted ?? []) : [];
  const dayLabel = `${day.slice(5, 7)}/${day.slice(8, 10)}${isToday ? t('ui.tab.cashRefillTodayMark') : ''}`;

  return (
    <div className="cash-refill-chip" ref={rootRef}>
      <button
        type="button"
        className="cash-refill-chip__face"
        data-testid="cash-refill-chip"
        title={t('ui.tab.cashRefill')}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close() : openEntry())}
      >
        <svg aria-hidden="true" className="order-tool__icon" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="2.5" y="5" width="15" height="10" rx="1.5" /><circle cx="10" cy="10" r="2.2" /><path d="M5.5 8v4M14.5 8v4" /></svg>
        <span className="cash-refill-chip__label order-tool__label">{t('ui.tab.cashRefill')}</span>
        <b className="cash-refill-chip__badge" data-testid="cash-refill-badge">{badge}</b>
        <OrderShortcutCaps action="cashRefill" />
      </button>

      {open && createPortal(
        <div className="cash-refill-chip__pop" ref={popRef} role="dialog" aria-label={t('ui.tab.cashRefillTitle')} data-testid="cash-refill-panel">
          <header className="cash-refill__head">
            <strong>{t('ui.tab.cashRefillTitle')}</strong>
            <div className="cash-refill__seg" role="tablist">
              <button type="button" role="tab" aria-selected={view === 'entry'} onClick={() => setView('entry')}>
                {t('ui.tab.cashRefillEntry')}
              </button>
              <button type="button" role="tab" aria-selected={view === 'today'} onClick={() => setView('today')} data-testid="cash-refill-tab-today">
                {t('ui.tab.cashRefillToday')} <span>{badge}</span>
              </button>
            </div>
            <button type="button" className="cash-refill__close" aria-label={t('ui.tab.cashRefillClose')} onClick={close}>×</button>
          </header>

          {view === 'entry' && (
            <div className="cash-refill__entry">
              <div className="cash-refill__rows">
                {visible.map((d, i) => (
                  <RefillRow
                    key={d.key}
                    d={d}
                    cell={input[d.key]}
                    sheets={refillSheetsOf(d, input)}
                    todaySheets={summary?.sheets[d.key] ?? 0}
                    firstRef={i === 0 ? firstInputRef : undefined}
                    onChange={(field, v) => setCell(d.key, field, v)}
                    onKeyDown={onInputKey}
                    t={t}
                  />
                ))}
              </div>
              <div className="cash-refill__more">
                <button type="button" onClick={() => setShowRare((v) => !v)}>
                  {showRare ? t('ui.tab.cashRefillLess') : t('ui.tab.cashRefillMore')}
                </button>
              </div>
              <div className="cash-refill__foot">
                <div className="cash-refill__total">
                  <span>{t('ui.tab.cashRefillThisTotal')}</span>
                  <b data-testid="cash-refill-total">{yen(total)}</b>
                </div>
                <input
                  className="cash-refill__memo"
                  value={notes}
                  maxLength={40}
                  placeholder={t('ui.tab.cashRefillMemo')}
                  aria-label={t('ui.tab.cashRefillMemo')}
                  onChange={(e) => setNotes(e.target.value)}
                  onKeyDown={onInputKey}
                />
                <div className="cash-refill__actions">
                  <button type="button" className="cash-refill__btn cash-refill__btn--ghost" onClick={clear}>
                    {t('ui.tab.cashRefillClear')}
                  </button>
                  <button
                    type="button"
                    className="cash-refill__btn cash-refill__btn--primary"
                    data-testid="cash-refill-save"
                    disabled={total <= 0 || saving}
                    onClick={() => { void save(); }}
                  >
                    {t('ui.tab.cashRefillSave')}
                  </button>
                </div>
                <p className="cash-refill__hint">{t('ui.tab.cashRefillHint')}</p>
              </div>
            </div>
          )}

          {view === 'today' && (
            <div className="cash-refill__today" data-testid="cash-refill-today">
              <div className="cash-refill__daynav">
                <button type="button" aria-label={t('ui.tab.cashRefillPrevDay')} onClick={() => setDay((d) => shiftDay(d, -1))} data-testid="cash-refill-prev-day">‹</button>
                <b data-testid="cash-refill-day">{dayLabel}</b>
                <button type="button" aria-label={t('ui.tab.cashRefillNextDay')} disabled={isToday} onClick={() => setDay((d) => shiftDay(d, 1))} data-testid="cash-refill-next-day">›</button>
                {!isToday && <button type="button" className="cash-refill__back-today" onClick={() => setDay(today)}>{t('ui.tab.cashRefillBackToday')}</button>}
              </div>
              {shownSummary == null ? (
                <p className="cash-refill__hint">{t('ui.tab.cashRefillUnavailable')}</p>
              ) : (
                <>
                  <div className="cash-refill__grid">
                    {DENOMINATIONS.filter((d) => !RARE_KEYS.includes(d.key) || shownSummary.sheets[d.key] > 0).map((d) => {
                      const n = shownSummary.sheets[d.key];
                      return (
                        <div key={d.key} className={`cash-refill__card${n > 0 ? '' : ' cash-refill__card--zero'}`}>
                          <span>{d.label}</span>
                          <b>{describeRefill(d, n)}</b>
                          <span>{yen(n * d.value)}</span>
                        </div>
                      );
                    })}
                  </div>
                  <ul className="cash-refill__log" data-testid="cash-refill-log">
                    {log.length === 0 && <li>{t(isToday ? 'ui.tab.cashRefillNone' : 'ui.tab.cashRefillNoneDay')}</li>}
                    {log.map((item) => (
                      <li key={item.key} className={item.cancelled ? 'cash-refill__log-item cash-refill__log-item--cancelled' : 'cash-refill__log-item'}
                        data-testid={item.cancelled ? `cash-refill-cancelled-${item.id}` : `cash-refill-row-${item.id}`}>
                        <div className="cash-refill__log-line">
                          <span>{item.time.slice(11, 16)} {item.deposit?.notes} <b>{yen(item.amount)}</b>{item.operator ? `（${item.operator}）` : ''}</span>
                          {item.cancelled
                            ? <span className="cash-refill__cancelled">{t('ui.tab.cashRefillCancelledBy', { by: item.cancelled.by ?? '—', time: item.cancelled.at })}</span>
                            : isToday && item.deposit && undoing?.id !== item.deposit.id && <button type="button" data-testid={`cash-refill-undo-${item.id}`}
                              onClick={() => setUndoing({ id: item.deposit!.id, amount: Number(item.deposit!.amount), reason: '' })}>{t('ui.tab.cashRefillUndo')}</button>}
                        </div>
                        {!item.cancelled && undoing && item.deposit && undoing.id === item.deposit.id && (
                          <div className="cash-refill__undo" data-testid={`cash-refill-undo-form-${item.id}`}>
                            <input value={undoing.reason} maxLength={200} autoFocus
                              placeholder={t('cashDaily.b2.deleteReasonPlaceholder')} aria-label={t('cashDaily.b2.deleteReasonPlaceholder')}
                              data-testid={`cash-refill-undo-reason-${item.id}`}
                              onChange={(e) => setUndoing({ ...undoing, reason: e.target.value })}
                              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void undo(undoing, undoing.reason); } }} />
                            <button type="button" disabled={!undoing.reason.trim()} data-testid={`cash-refill-undo-confirm-${item.id}`}
                              onClick={() => { void undo(undoing, undoing.reason); }}>{t('cashDaily.b2.deleteConfirm')}</button>
                            <button type="button" onClick={() => setUndoing(null)}>{t('cashDaily.closed.cancelReenter')}</button>
                          </div>
                        )}
                        {item.parts.length > 0 && <div className="cash-refill__parts">
                          {item.parts.map((p) => <span key={p.key} className={p.sheets < 0 ? 'cash-refill__part cash-refill__part--minus' : 'cash-refill__part'}>{p.label}</span>)}
                        </div>}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              <div className="cash-refill__foot">
                <div className="cash-refill__total">
                  <span>{isToday ? t('ui.tab.cashRefillToday') : t('ui.tab.cashRefillDayTotal', { day: dayLabel })}</span>
                  {/* 区切りは文字（「・」等）で書かない: zh/en の画面に日文の記号が出る（A #598 P1）。間隔は CSS */}
                  <b>{isToday ? badge : shownSummary ? yen(shownSummary.total) : '—'}</b>
                  {shownSummary && <span className="cash-refill__count">{t('ui.tab.cashRefillCount', { count: String(shownSummary.count) })}</span>}
                </div>
                {isToday ? <button type="button" className="cash-refill__btn cash-refill__btn--primary" onClick={openEntry}>
                  {t('ui.tab.cashRefillAgain')}
                </button> : <span className="cash-refill__hint">{t('ui.tab.cashRefillPastReadOnly')}</span>}
              </div>
            </div>
          )}
        </div>,
        document.body,
      )}
    </div>
  );
}

type Translate = ReturnType<typeof useI18n>['t'];

function RefillRow({ d, cell, sheets, todaySheets, firstRef, onChange, onKeyDown, t }: {
  d: Denomination;
  cell: { bundles: string; loose: string };
  sheets: number;
  todaySheets: number;
  firstRef?: React.RefObject<HTMLInputElement | null>;
  onChange: (field: 'bundles' | 'loose', value: string) => void;
  onKeyDown: (e: ReactKeyboardEvent<HTMLInputElement>) => void;
  t: Translate;
}) {
  const step = (field: 'bundles' | 'loose', delta: number) => onChange(field, stepRefill(cell[field], delta));
  return (
    <div className={`cash-refill__row cash-refill__row--${d.kind}`} data-testid={`cash-refill-row-${d.key}`}>
      <div className="cash-refill__den">{d.label}</div>
      <div>
        <div className="cash-refill__stepper">
          <button type="button" aria-label={t('ui.tab.cashRefillDec', { label: d.label, unit: d.bundleUnit })} onClick={() => step('bundles', -1)}>−</button>
          <input
            ref={firstRef}
            type="number" inputMode="numeric" min={0} placeholder="0"
            value={cell.bundles}
            aria-label={`${d.label} ${d.bundleUnit}`}
            data-testid={`cash-refill-bundles-${d.key}`}
            onChange={(e) => onChange('bundles', e.target.value)}
            onFocus={(e) => e.target.select()}
            onKeyDown={onKeyDown}
          />
          <button type="button" aria-label={t('ui.tab.cashRefillInc', { label: d.label, unit: d.bundleUnit })} data-testid={`cash-refill-plus-${d.key}`} onClick={() => step('bundles', 1)}>＋</button>
        </div>
        <div className="cash-refill__unit">{t('ui.tab.cashRefillBundle', { unit: d.bundleUnit, size: String(d.bundleSize) })}</div>
      </div>
      <div>
        <div className="cash-refill__stepper cash-refill__stepper--sub">
          <button type="button" aria-label={t('ui.tab.cashRefillDec', { label: d.label, unit: '枚' })} onClick={() => step('loose', -1)}>−</button>
          <input
            type="number" inputMode="numeric" min={0} placeholder="0"
            value={cell.loose}
            aria-label={`${d.label} 枚`}
            data-testid={`cash-refill-loose-${d.key}`}
            onChange={(e) => onChange('loose', e.target.value)}
            onFocus={(e) => e.target.select()}
            onKeyDown={onKeyDown}
          />
          <button type="button" aria-label={t('ui.tab.cashRefillInc', { label: d.label, unit: '枚' })} onClick={() => step('loose', 1)}>＋</button>
        </div>
        <div className="cash-refill__unit">{t('ui.tab.cashRefillLoose')}</div>
      </div>
      <div className="cash-refill__amt">
        <b data-testid={`cash-refill-amount-${d.key}`}>{yen(sheets * d.value)}</b>
        <span>{t('ui.tab.cashRefillTodayOf', { text: describeRefill(d, todaySheets) })}</span>
      </div>
    </div>
  );
}

/** 引数を取らない札なので memo で包む —— タブバーが打鍵ごとに描き直されても札は描き直さない（性能体検） */
export default memo(CashRefillChip);
