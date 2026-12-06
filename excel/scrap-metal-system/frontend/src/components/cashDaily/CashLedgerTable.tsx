import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import { yen } from '../../utils/cashDaily';
import { buildHistoryUrl } from '../../utils/historyLinks';
import {
  LEDGER_NO_FILTER, buildLedgerRows, filterLedgerRows, isFiltered, isSuspicious, nextSort, sortLedgerRows,
  type LedgerChip, type LedgerFilter, type LedgerSort, type LedgerSortKey, type LedgerTableRow,
} from '../../utils/cashLedgerTable';
import type { LedgerActionResult } from '../../hooks/useCashDailyDay';
import type { CashReconcile, CashSpentRow, LedgerChange } from '../../types/cashDaily';
import { MOVE_DAY_MAX_BACK, MOVE_REASON_KEYS, addDays, canMoveTo, defaultMoveTarget, moveDateChips, moveGroup, moveGroupNet, type MoveReasonKey } from '../../utils/cashMoveDay';
import ReservedSlot from '../ui/ReservedSlot';
import FloatingNotice from '../ui/FloatingNotice';
import DateField from '../ui/DateField';
import SlipAfterChangeDialog from '../SlipAfterChangeDialog';
import type { AfterChangeMode } from '../../utils/slipAfterChange';

export interface LedgerTableActions {
  // 逐単の「確認済み」の印は v4（大王 2026-10-20）で画面から外した（後端の列と API は残してある）
  add: (slipId: number) => Promise<LedgerActionResult>;
  cancel: (ledgerId: number, reason: string) => Promise<LedgerActionResult>;
  changes: (ledgerId: number) => Promise<LedgerChange[]>;
  /** 第 4 批: 伝票の無い手書き経費の金額を直す・取り消す（理由必須）。無ければ経費の行にボタンを出さない */
  amendExpense?: (expenseId: number, amount: number, reason: string) => Promise<LedgerActionResult>;
  cancelExpense?: (expenseId: number, reason: string) => Promise<LedgerActionResult>;
  /** 第 7 批: 別の日へ移す（理由必須）。無ければボタンを出さない */
  moveLedger?: (ledgerId: number, toDate: string, reason: string) => Promise<LedgerActionResult>;
  moveExpense?: (expenseId: number, toDate: string, reason: string) => Promise<LedgerActionResult>;
  /** 移す先の日が精算済みか（分からなければ false＝注意を出さない） */
  isSettled?: (date: string) => Promise<boolean>;
  /** 裁定 266: 伝票の支払方法・仕入／販売を事後に直した後（表を引き直す）。無ければ「直す」の釦を出さない */
  afterChanged?: () => unknown;
}

interface Props {
  data: CashReconcile | null;
  /** ④ − あるはず。④ が未入力なら null（目印を付けない） */
  difference: number | null;
  actions?: LedgerTableActions;
  /** 補記（出納帳へ記入）は今日だけ */
  canAdd: boolean;
  /** 表の日と今日（別の日へ移すの範囲）。無ければ移すボタンを出さない */
  date?: string;
  today?: string;
  /** ③ の行（続き伝票の束を知るため。一緒に移る行を見せる） */
  spentRows?: CashSpentRow[];
  /**
   * 外から絞り込みを掛ける合図（③ の磁貼の「未記入 N 件」を押したとき）。seq が変わるたびに検索・金額を空にしてその chip にする
   * （入っていた検索で未記入の行が隠れたままにしない）。表を開いたときに既に在った合図は掛け直さない
   */
  focusChip?: { chip: LedgerChip; seq: number } | null;
  /** この表の日（移す元）が精算済みか。移すパネルの左の札に出す（無ければ「未精算」） */
  daySettled?: boolean;
}

type PanelKind = 'cancel' | 'history' | 'expAmend' | 'expCancel' | 'expHistory' | 'move' | 'expMove';
type Panel = { key: string; kind: PanelKind } | null;
// 外から chip を掛けるときの土台は ③ の「未記入 N 件」を数えた条件と同じ物（utils/cashDailyTiles の countCashMissing）
const EMPTY: LedgerFilter = LEDGER_NO_FILTER;
const CHIPS: LedgerChip[] = ['all', 'sus', 'miss', 'cash'];
const PAY_KEYS = new Set(['CASH', 'MONTHLY', 'TRANSFER', 'PAY_LATER']);
const md = (iso: string) => `${Number(iso.slice(5, 7))}/${Number(iso.slice(8, 10))}`;
const signed = (n: number) => `${n < 0 ? '−' : n > 0 ? '+' : ''}${yen(Math.abs(n))}`;

/**
 * 今日の出納帳 — 差額さがし（現金日結 v3 ③ の道具・大王 2026-10-16 草稿 v3）。
 * 出納帳の全行＋「印刷済み・出納帳に未記入」の伝票を 1 本の表に並べ、検索・絞り込み・並べ替え・補記・記入の取消を付ける。
 * 逐単の「確認済み」の印は v4（大王 2026-10-20「不要逐单打钩」）で外した —— 差額は算式と手がかりで探す。
 * 🔴 食い違いの分類はサーバの突合（GET /cash/reconcile）が決め、画面は写すだけ。差額と同額などの「目印」は手掛かりで、帳簿にも差額にも効かない。
 * 🔴 日結に入るのは仕入の現金支払だけ（大王 10-17「保持现口径」）。現金以外の行と、販売伝票の出納帳の行・手書きの経費（outside）は
 * 灰色で「日結に入らない」。outside は補記・取消の対象にしない。合計は絞り込みに関係なく全件。
 * 出納帳の行の金額は直さない（10-16 裁定：伝票の行は伝票で直す）。<b>伝票の無い手書きの経費だけ</b>「金額を直す」「記入を取り消す」
 * （理由必須・履歴あり・大王 10-18 第 4 批）。現金支払済みの経費（locked）は直せず、現金返却へ案内する。経費は差額にも件数にも効かない。
 */
export default function CashLedgerTable({ data, difference, actions, canAdd, date, today, spentRows, focusChip, daySettled = false }: Props) {
  const { t } = useI18n();
  const [filter, setFilter] = useState<LedgerFilter>(EMPTY);
  // 外からの絞り込みの合図は描画中に一度だけ写す（effect で写すと、飛んだ先が一瞬だけ絞る前の表になる）
  const [focusSeen, setFocusSeen] = useState(focusChip?.seq);
  if (focusChip && focusChip.seq !== focusSeen) {
    setFocusSeen(focusChip.seq);
    setFilter({ ...EMPTY, chip: focusChip.chip });
  }
  const [sort, setSort] = useState<LedgerSort>({ key: null, dir: 1 });
  const [panel, setPanel] = useState<Panel>(null);
  const [reason, setReason] = useState('');
  const [amountText, setAmountText] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  // 行の失敗・入力の不足は行の中へ差し込まず、上に浮かぶ知らせで出す（最高指示 111・D 草稿 1q5KQBbEtZegrNymWk3U9p ④）。seq は同じ文が続けて出ても × を閉じた後に出直すため
  const [error, setError] = useState<{ key: string; text: string; seq: number } | null>(null);
  const errorSeq = useRef(0);
  const showError = (key: string, text: string) => setError({ key, text, seq: ++errorSeq.current });
  /** 補記に失敗した行（赤い外枠・釦は同じ大きさのまま「⚠ 再試行」）。知らせが消えても、成功するまで印は残す */
  const [addFailed, setAddFailed] = useState<string | null>(null);
  useEffect(() => {
    if (!error) return;
    const id = setTimeout(() => setError(e => (e?.seq === error.seq ? null : e)), 8000);
    return () => clearTimeout(id);
  }, [error]);
  const [history, setHistory] = useState<LedgerChange[] | null>(null);
  /** 成功したがサーバが注意を返したとき（補記・取消の後は行が動くので、表の上に残す） */
  const [warning, setWarning] = useState<string | null>(null);
  /** 別の日へ移す: 移す先・その日が精算済みか（null＝調べ中／分からない）・選んだ理由の候補 */
  const [moveTarget, setMoveTarget] = useState<string | null>(null);
  const [moveDateError, setMoveDateError] = useState('');
  const [moveSettled, setMoveSettled] = useState<boolean | null>(null);
  const [moveReason, setMoveReason] = useState<MoveReasonKey | null>(null);
  const settledSeq = useRef(0);
  /** 事後の訂正の窓（裁定 266）。開いている間は表を動かさない（窓は浮き層） */
  const [afterChange, setAfterChange] = useState<{ slipId: number; mode: AfterChangeMode } | null>(null);
  const rows = useMemo(() => (data ? buildLedgerRows(data, difference) : []), [data, difference]);
  if (!data) return null;

  const shown = sortLedgerRows(filterLedgerRows(rows, filter), sort);
  const cashRows = rows.filter(r => r.cash && r.kind === 'ledger');
  const otherCount = rows.filter(r => !r.cash && r.kind !== 'outside').length;
  const outsideCount = rows.filter(r => r.kind === 'outside').length;
  const susCount = rows.filter(isSuspicious).length;

  const run = async (key: string, call: () => Promise<LedgerActionResult>, after?: () => void, failedText?: string) => {
    setBusy(key); setError(null); setWarning(null);
    const res = await call();
    setBusy(null);
    if (res.kind === 'ok') { if (res.warning) setWarning(res.warning); after?.(); }
    else showError(key, failedText ?? t('cashDaily.rec.failed'));
    return res.kind;
  };
  const addRow = (r: LedgerTableRow) => {
    if (!actions || r.slipId === null) return;
    void run(r.key, () => actions.add(r.slipId!), undefined, t('cashDaily.lt.addFailed', { no: r.slipNo ?? r.slipId }))
      .then(kind => setAddFailed(f => (kind === 'ok' ? (f === r.key ? null : f) : r.key)));
  };
  const openPanel = (r: LedgerTableRow, kind: PanelKind) => {
    if (panel?.key === r.key && panel.kind === kind) { setPanel(null); return; }
    setPanel({ key: r.key, kind }); setReason(''); setAmountText(kind === 'expAmend' ? String(r.net) : ''); setError(null); setHistory(null);
    if ((kind === 'move' || kind === 'expMove') && date && today) { setMoveReason(null); pickTarget(defaultMoveTarget(date, today)); }
    if (kind === 'history' && r.ledgerId !== null && actions) void actions.changes(r.ledgerId).then(setHistory).catch(() => setHistory([]));
  };
  const submitCancel = (r: LedgerTableRow) => {
    if (!actions || r.ledgerId === null) return;
    const text = reason.trim();
    if (text === '') { showError(r.key, t('cashDaily.rec.reasonRequired')); return; }
    void run(r.key, () => actions.cancel(r.ledgerId!, text), () => setPanel(null));
  };
  const submitExpAmend = (r: LedgerTableRow) => {
    if (!actions?.amendExpense || r.expenseId === null) return;
    const digits = amountText.normalize('NFKC').replace(/[¥,\s円]/g, '');
    const amount = /^\d+$/.test(digits) ? Number(digits) : NaN;
    if (!(amount >= 1)) { showError(r.key, t('cashDaily.lt.expAmountInvalid')); return; }
    const text = reason.trim();
    if (text === '') { showError(r.key, t('cashDaily.rec.reasonRequired')); return; }
    void run(r.key, () => actions.amendExpense!(r.expenseId!, amount, text), () => setPanel(null));
  };
  const pickTarget = (d: string | null) => {
    setMoveTarget(d); setMoveSettled(null);
    const mine = ++settledSeq.current;
    if (d && actions?.isSettled) {
      // 読めなければ「精算していない」扱いで通す（営業を止めない）。読めるまでは移す釦を押させない（警告を飛ばさない）
      void actions.isSettled(d).then(v => { if (mine === settledSeq.current) setMoveSettled(v); })
        .catch(() => { if (mine === settledSeq.current) setMoveSettled(false); });
    }
  };
  const pickReason = (k: MoveReasonKey) => {
    setMoveReason(k);
    setReason(k === 'other' ? '' : t(`cashDaily.lt.move.reason.${k}` as TranslationKey));
  };
  const submitMove = (r: LedgerTableRow, kind: 'move' | 'expMove') => {
    if (!date || !today || moveTarget === null || !canMoveTo(date, moveTarget, today)) { showError(r.key, t('cashDaily.lt.move.pickDate')); return; }
    const text = reason.trim();
    if (text === '') { showError(r.key, t('cashDaily.rec.reasonRequired')); return; }
    const to = moveTarget;
    if (kind === 'move' && actions?.moveLedger && r.ledgerId !== null) void run(r.key, () => actions.moveLedger!(r.ledgerId!, to, text), () => setPanel(null));
    if (kind === 'expMove' && actions?.moveExpense && r.expenseId !== null) void run(r.key, () => actions.moveExpense!(r.expenseId!, to, text), () => setPanel(null));
  };
  const submitExpCancel = (r: LedgerTableRow) => {
    if (!actions?.cancelExpense || r.expenseId === null) return;
    const text = reason.trim();
    if (text === '') { showError(r.key, t('cashDaily.rec.reasonRequired')); return; }
    void run(r.key, () => actions.cancelExpense!(r.expenseId!, text), () => setPanel(null));
  };
  const reasonInput = (
    <label className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">{t('cashDaily.rec.reasonLabel')}
      <input type="text" maxLength={200} value={reason} onChange={e => setReason(e.target.value)} data-testid="lt-reason"
        className="h-9 w-full min-w-0 flex-1 rounded-md border border-line bg-surface px-2" />
    </label>
  );
  /** 移すパネルの札の下の 1 行（常に在る・高さ一定）。精算済みなら琥珀の太字、調べ中は「…」、それ以外は「未精算」 */
  const settleLine = (state: boolean | null, settledKey: TranslationKey, testId: string) => (
    <span data-no-jump="replace" role={state === true ? 'status' : undefined} data-testid={state === true ? testId : undefined}
      title={state === true ? t(settledKey) : undefined}
      className={`mt-0.5 block truncate text-[11.5px] ${state === true ? 'font-bold text-amber-800 dark:text-amber-200' : 'text-content-secondary'}`}>
      {state === true ? t(settledKey) : state === null ? '…' : t('cashDaily.lt.move.unsettled')}
    </span>
  );
  const panelBody = (r: LedgerTableRow, kind: PanelKind) => {
    if (kind === 'history') {
      return history === null ? <span className="text-content-tertiary">…</span>
        : history.length === 0 ? <span className="text-content-tertiary">{t('cashDaily.rec.noHistory')}</span>
          : history.map((c, i) => <span key={i} className="block" data-testid="lt-change">{c.at.slice(0, 16).replace('T', ' ')} {c.operator}：{yen(c.before)} → {yen(c.after)}（{c.reason}）</span>);
    }
    if (kind === 'expHistory') {
      return r.expenseHistory.map((c, i) => (
        <span key={i} className="block" data-testid="lt-exp-change">
          {(c.at ?? '').slice(0, 16).replace('T', ' ')} {c.by ?? ''}：{c.beforeAmount === null ? '—' : yen(c.beforeAmount)} → {c.amount === null ? '—' : yen(c.amount)}（{c.reason ?? ''}）
        </span>
      ));
    }
    if (kind === 'expAmend') {
      return (
        <div className="flex flex-col gap-2" data-testid={`lt-exp-amend-panel-${r.key}`}>
          <span className="text-content-secondary">{t('cashDaily.lt.expAmendNote')}</span>
          <label className="flex flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">{t('cashDaily.lt.expAmountLabel')}
            <input type="text" inputMode="numeric" value={amountText} onChange={e => setAmountText(e.target.value)} data-testid="lt-exp-amount"
              className="h-9 w-32 rounded-md border border-line bg-surface px-2 text-right tabular-nums" />
          </label>
          {reasonInput}
          <span className="flex gap-2">
            <button type="button" disabled={busy === r.key} onClick={() => submitExpAmend(r)} data-testid="lt-exp-amend-submit"
              className="min-h-8 rounded-md bg-blue-600 px-3 text-sm font-bold text-white disabled:opacity-50">{t('cashDaily.lt.expAmendSubmit')}</button>
            <button type="button" onClick={() => setPanel(null)} className={btn}>{t('cashDaily.rec.close')}</button>
          </span>
        </div>
      );
    }
    if ((kind === 'move' || kind === 'expMove') && date && today) {
      const group = kind === 'move' ? moveGroup(rows, r, spentRows ?? []) : [r];
      const amount = moveGroupNet(group);
      const chips = moveDateChips(date, today);
      const settled = moveSettled === true;
      // 精算済みを調べる口が無ければ「分からない＝注意を出さない」（Props の isSettled と同じ扱い）
      const targetSettled = actions?.isSettled ? moveSettled : (moveSettled ?? false);
      const ready = moveTarget !== null && !moveDateError && reason.trim() !== '' && (!actions?.isSettled || moveSettled !== null);
      return (
        <div className="flex max-w-xl flex-col gap-2.5" data-testid={`lt-move-panel-${r.key}`}>
          <b className="text-content">{t('cashDaily.lt.move.title')}</b>
          {group.length > 1 && (
            <span className="rounded-md bg-blue-50 px-2 py-1 text-[13px] font-semibold text-blue-800 dark:bg-blue-950/40 dark:text-blue-200" data-testid="lt-move-bundle">
              {t('cashDaily.lt.move.bundleNote', { count: group.length })}
            </span>
          )}
          <div className="rounded-lg bg-surface-alt px-3 py-2 text-[13px]">
            {group.map(x => (
              <span key={x.key} className="flex justify-between gap-2" data-testid="lt-move-item">
                <span>{x.slipNo !== null ? `No.${x.slipNo}` : x.items || t('cashDaily.lt.noSlip')} {x.customer}</span>
                <span className="tabular-nums">−{yen(x.net)}</span>
              </span>
            ))}
            {group.length > 1 && (
              <span className="mt-1 flex justify-between gap-2 border-t border-line pt-1 font-bold">
                <span>{t('cashDaily.lt.move.total')}</span><span className="tabular-nums">−{yen(amount)}</span>
              </span>
            )}
            <span className="mt-1 block text-xs text-content-secondary">{t(kind === 'move' ? 'cashDaily.lt.move.slipKept' : 'cashDaily.lt.move.expenseKept')}</span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-content-secondary">{t('cashDaily.lt.move.dateLabel')}</span>
            <span className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('cashDaily.lt.move.dateLabel')}>
              {chips.map(d => (
                <button key={d} type="button" aria-pressed={moveTarget === d} onClick={() => pickTarget(d)} data-testid={`lt-move-date-${d}`}
                  className={`min-h-8 rounded-lg border px-2.5 text-[13px] tabular-nums ${moveTarget === d ? 'border-blue-600 bg-blue-50 font-bold text-blue-700 dark:bg-blue-950/40 dark:text-blue-300' : 'border-line text-content'}`}>
                  {md(d)}{d === addDays(date, -1) ? t('cashDaily.lt.move.dayBefore') : ''}
                </button>
              ))}
              <DateField size="s" className="h-8" ariaLabel={t('cashDaily.lt.move.otherDay')} min={addDays(today, -MOVE_DAY_MAX_BACK)} max={today}
                value={moveTarget ?? ''} onChange={v => pickTarget(v && canMoveTo(date, v, today) ? v : null)}
                testId="lt-move-date-input" onErrorChange={setMoveDateError} />
            </span>
            <span className="text-[11.5px] text-content-secondary">{t('cashDaily.lt.move.range', { date: md(addDays(today, -MOVE_DAY_MAX_BACK)) })}</span>
          </div>
          <div className="flex flex-col gap-1">
            <span className="text-xs text-content-secondary">{t('cashDaily.rec.reasonLabel')} <b className="text-red-700 dark:text-red-300">{t('cashDaily.lt.move.required')}</b></span>
            <span className="flex flex-wrap gap-1.5" role="group" aria-label={t('cashDaily.rec.reasonLabel')}>
              {MOVE_REASON_KEYS.map(k => (
                <button key={k} type="button" aria-pressed={moveReason === k} onClick={() => pickReason(k)} data-testid={`lt-move-reason-${k}`}
                  className={`min-h-7 rounded-full px-3 text-xs ${moveReason === k ? 'bg-blue-600 font-bold text-white' : 'bg-surface-alt text-content'}`}>
                  {t(`cashDaily.lt.move.reason.${k}` as TranslationKey)}
                </button>
              ))}
            </span>
            <input type="text" maxLength={200} value={reason} onChange={e => setReason(e.target.value)} data-testid="lt-reason" placeholder={t('cashDaily.lt.move.reasonPlaceholder')}
              aria-label={t('cashDaily.rec.reasonLabel')} className="h-9 w-full min-w-0 rounded-md border border-line bg-surface px-2" />
          </div>
          {/* 精算済みの注意は長い一文を差し込まず、両日の札の下の 1 行（常に在る）を琥珀へ替える（最高指示 111・D 草稿 1q5KQBbEtZegrNymWk3U9p ③）。長い説明は「移す」の title */}
          {moveTarget !== null && (kind === 'move' ? (
            <div className="grid grid-cols-2 gap-2 text-[12.5px] tabular-nums" data-testid="lt-move-effect">
              <span className={`rounded-lg bg-emerald-50 px-2.5 py-2 dark:bg-emerald-950/30 ${daySettled ? 'outline outline-2 -outline-offset-2 outline-amber-500' : ''}`}>{md(date)}{t('cashDaily.lt.move.expected')}
                <b className="block text-base text-emerald-700 dark:text-emerald-300">+{yen(amount)}</b>
                {settleLine(daySettled, 'cashDaily.lt.move.cardSettledSelf', 'lt-move-settled-self')}</span>
              <span className={`rounded-lg bg-red-50 px-2.5 py-2 dark:bg-red-950/30 ${settled ? 'outline outline-2 -outline-offset-2 outline-amber-500' : ''}`}>{md(moveTarget)}{t('cashDaily.lt.move.expected')}
                <b className="block text-base text-red-700 dark:text-red-300">−{yen(amount)}</b>
                {settleLine(targetSettled, 'cashDaily.lt.move.cardSettled', 'lt-move-settled')}</span>
            </div>
          ) : (
            <span className="text-xs text-content-secondary" data-testid="lt-move-effect">{t('cashDaily.lt.move.expenseNoEffect')}
              {settleLine(targetSettled, 'cashDaily.lt.move.cardSettled', 'lt-move-settled')}</span>
          ))}
          <span className="flex flex-wrap items-center justify-end gap-2">
            {!ready && <span className="text-xs text-red-700 dark:text-red-300">{t(moveTarget === null ? 'cashDaily.lt.move.pickDate' : 'cashDaily.lt.move.needReason')}</span>}
            <button type="button" onClick={() => setPanel(null)} className={btn}>{t('cashDaily.lt.move.cancel')}</button>
            <button type="button" disabled={!ready || busy === r.key} onClick={() => submitMove(r, kind)} data-testid="lt-move-submit"
              title={settled && moveTarget !== null ? t('cashDaily.lt.move.settledWarn', { date: md(moveTarget) }) : undefined}
              className="min-h-8 rounded-md bg-blue-600 px-3 text-sm font-bold text-white disabled:opacity-40">
              {t(settled ? 'cashDaily.lt.move.submitSettled' : 'cashDaily.lt.move.submit')}
            </button>
          </span>
        </div>
      );
    }
    const expense = kind === 'expCancel';
    return (
      <div className="flex flex-col gap-2" data-testid={`lt-${expense ? 'exp-' : ''}cancel-panel-${r.key}`}>
        <span className="text-content-secondary">{t(expense ? 'cashDaily.lt.expCancelNote' : 'cashDaily.lt.cancelNote')}</span>
        {reasonInput}
        <span className="flex gap-2">
          <button type="button" disabled={busy === r.key} onClick={() => (expense ? submitExpCancel(r) : submitCancel(r))} data-testid={expense ? 'lt-exp-cancel-submit' : 'lt-cancel-submit'}
            className="min-h-8 rounded-md bg-red-600 px-3 text-sm font-bold text-white disabled:opacity-50">{t('cashDaily.rec.confirmCancel')}</button>
          <button type="button" onClick={() => setPanel(null)} className={btn}>{t('cashDaily.rec.close')}</button>
        </span>
      </div>
    );
  };

  const th = (key: LedgerSortKey, label: string, right = false) => {
    const active = sort.key === key;
    return (
      <th className={`whitespace-nowrap px-2 py-1.5 font-semibold ${right ? 'text-right' : 'text-left'}`} aria-sort={active ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'}>
        <button type="button" onClick={() => setSort(s => nextSort(s, key))} data-testid={`lt-sort-${key}`} className="inline-flex items-center gap-0.5 hover:text-content">
          {label}<span aria-hidden="true" className="text-[10px]">{active ? (sort.dir === 1 ? '▲' : '▼') : '↕'}</span>
        </button>
      </th>
    );
  };
  const tag = (text: string, tone: 'red' | 'amber' | 'grey' | 'blue', testId?: string) => {
    const cls = {
      red: 'bg-red-100 text-red-800 dark:bg-red-950/50 dark:text-red-200',
      amber: 'bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-200',
      grey: 'bg-surface-alt text-content-secondary',
      blue: 'bg-blue-100 text-blue-800 dark:bg-blue-950/50 dark:text-blue-200',
    }[tone];
    return <span className={`mr-1 inline-block rounded-md px-1.5 py-0.5 text-[11px] font-bold ${cls}`} data-testid={testId}>{text}</span>;
  };
  const notes = (r: LedgerTableRow) => (
    <>
      {r.kind === 'missing' && tag(t('cashDaily.lt.missingTag'), 'blue', `lt-missing-${r.slipId}`)}
      {r.hints.map(h => tag(t(`cashDaily.lt.hint.${h}` as TranslationKey), 'red', `lt-hint-${r.key}-${h}`))}
      {r.mismatchSlipAmount !== null && tag(t('cashDaily.rec.mismatch', { amount: yen(r.mismatchSlipAmount) }), 'red')}
      {r.extra && tag(t('cashDaily.rec.extra'), 'red')}
      {r.edited && tag(t('cashDaily.rec.edited'), 'amber')}
      {r.expenseHistory.length > 0 && tag(t('cashDaily.lt.expEdited'), 'amber', `lt-exp-edited-${r.key}`)}
      {r.crossDay && tag(t('cashDaily.rec.crossDay'), 'amber')}
      {r.outside !== null
        ? tag(t(r.outside === 'SALE' ? 'cashDaily.lt.outsideSale' : 'cashDaily.lt.outsideExpense'), 'grey', `lt-outside-${r.key}`)
        : !r.cash && tag(t('cashDaily.lt.notCash'), 'grey', `lt-notcash-${r.key}`)}
    </>
  );
  const rowTone = (r: LedgerTableRow) =>
    !r.cash ? 'bg-surface-alt/60 text-content-tertiary'
      : r.kind === 'missing' ? 'bg-blue-50 dark:bg-blue-950/30'
        : isSuspicious(r) ? 'bg-red-50 dark:bg-red-950/30' : '';
  const btn = 'min-h-7 whitespace-nowrap rounded-md border border-line px-2 text-xs font-bold text-content-secondary hover:bg-surface-alt disabled:opacity-40';

  return (
    <section className="flex flex-col gap-2.5 rounded-xl border border-line bg-surface-card p-3.5" data-testid="cash-ledger-table">
      <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h2 className="text-base font-bold text-content">{t('cashDaily.lt.title')}</h2>
        <span className="flex flex-wrap gap-x-4 text-[13px] text-content-secondary" data-testid="lt-summary">
          <span>{t('cashDaily.lt.summary', { cash: cashRows.length, other: otherCount, outside: outsideCount })}</span>
          {difference !== null && <span>{t('cashDaily.lt.difference')} <b className="tabular-nums text-content">{signed(difference)}</b></span>}
          <span>{t('cashDaily.lt.summary2', { sus: susCount })}</span>
        </span>
        {/* 表頭の右端＝ボタンの置き場。「手書きで 1 件記入」は別窓（1.4）の持ち物でここへ入る。この便では何も置かない */}
        <div className="ml-auto flex flex-wrap gap-1.5" data-testid="lt-head-actions" />
      </header>

      <div className="flex flex-wrap items-center gap-2">
        <input value={filter.query} onChange={e => setFilter(f => ({ ...f, query: e.target.value }))} placeholder={t('cashDaily.lt.searchPlaceholder')}
          aria-label={t('cashDaily.lt.searchPlaceholder')} data-testid="lt-query"
          className="h-9 min-w-0 flex-1 basis-64 rounded-md border border-line bg-surface px-2 text-sm text-content" />
        <span className="flex items-center gap-1 text-[13px] text-content-secondary">
          {t('cashDaily.lt.amount')}
          <input value={filter.min} onChange={e => setFilter(f => ({ ...f, min: e.target.value.replace(/[^\d]/g, '') }))} inputMode="numeric" aria-label={t('cashDaily.lt.min')} placeholder={t('cashDaily.lt.min')} data-testid="lt-min"
            className="h-9 w-24 rounded-md border border-line bg-surface px-2 text-right text-sm tabular-nums text-content" />〜
          <input value={filter.max} onChange={e => setFilter(f => ({ ...f, max: e.target.value.replace(/[^\d]/g, '') }))} inputMode="numeric" aria-label={t('cashDaily.lt.max')} placeholder={t('cashDaily.lt.max')} data-testid="lt-max"
            className="h-9 w-24 rounded-md border border-line bg-surface px-2 text-right text-sm tabular-nums text-content" />
        </span>
        <span className="flex flex-wrap gap-1" role="group" aria-label={t('cashDaily.lt.chipsLabel')}>
          {CHIPS.map(c => (
            <button key={c} type="button" aria-pressed={filter.chip === c} onClick={() => setFilter(f => ({ ...f, chip: c }))} data-testid={`lt-chip-${c}`}
              className={`h-8 rounded-full border px-3 text-xs font-bold ${filter.chip === c ? 'border-blue-600 bg-blue-600 text-white' : 'border-line text-content-secondary hover:bg-surface-alt'}`}>
              {t(`cashDaily.lt.chip.${c}` as TranslationKey)}
            </button>
          ))}
        </span>
        {isFiltered(filter) && <button type="button" onClick={() => setFilter(EMPTY)} data-testid="lt-clear" className={btn}>{t('cashDaily.lt.clear')}</button>}
      </div>
      <FloatingNotice>{warning && (
        <p data-no-jump="float" role="alert" data-testid="lt-warning" className="flex flex-wrap items-center gap-2 rounded-lg bg-amber-50 px-3 py-1.5 text-[13px] font-bold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          <span className="flex-1">{warning}</span>
          <button type="button" onClick={() => setWarning(null)} className={btn}>{t('cashDaily.rec.close')}</button>
        </p>
      )}</FloatingNotice>
      <FloatingNotice key={error?.seq ?? 0}>{error && (
        <p data-no-jump="float" role="alert" data-testid={`lt-error-${error.key}`} className="rounded-lg bg-red-50 px-3 py-1.5 text-[13px] font-bold text-red-800 dark:bg-red-950/40 dark:text-red-200">{error.text}</p>
      )}</FloatingNotice>
      <ReservedSlot heightClass="h-5">{isFiltered(filter) && <p data-no-jump="reserved" className="text-xs text-content-secondary" role="status" data-testid="lt-filter-info">{t('cashDaily.lt.filterInfo', { total: rows.length, shown: shown.length })}</p>}</ReservedSlot>

      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[980px] text-[12.5px] tabular-nums">
          <thead className="bg-surface-alt text-[11px] text-content-tertiary">
            <tr>
              {th('time', t('cashDaily.b3.time'))}
              {th('slipNo', t('cashDaily.lt.col.slip'))}
              {th('customer', t('cashDaily.lt.col.customer'))}
              {th('operator', t('cashDaily.b3.operator'))}
              {th('pay', t('cashDaily.lt.col.pay'))}
              {th('slipAmount', t('cashDaily.b3.total'), true)}
              {th('stamp', t('cashDaily.b3.stampCol'), true)}
              {th('net', t('cashDaily.lt.col.net'), true)}
              {th('tag', t('cashDaily.lt.col.notes'))}
              <th className="px-2 py-1.5 text-left font-semibold">{t('cashDaily.lt.col.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr><td colSpan={10} className="px-2 py-3 text-center text-content-tertiary" data-testid="lt-empty">{t(rows.length === 0 ? 'cashDaily.lt.none' : 'cashDaily.lt.noMatch')}</td></tr>
            )}
            {shown.map(r => (
              <LedgerRow key={r.key} r={r} tone={rowTone(r)} notes={notes(r)} btn={btn} t={t}
                busy={busy === r.key} canAdd={canAdd} actions={actions} canMove={!!date && !!today}
                onAdd={() => addRow(r)} addFailed={addFailed === r.key}
                onAfterChange={actions?.afterChanged && r.slipId !== null ? (mode => setAfterChange({ slipId: r.slipId!, mode })) : undefined}
                onPanel={kind => openPanel(r, kind)}
                panel={panel?.key === r.key ? panel.kind : null}
                panelBody={panel?.key === r.key && panelBody(r, panel.kind)}
              />
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex flex-col gap-1 rounded-lg bg-surface-alt px-3 py-2.5 text-[13px] text-content-secondary">
        <b>{t('cashDaily.rec.rules')}</b>
        <span>・{t('cashDaily.lt.rule1')}</span>
        <span>・{t('cashDaily.lt.rule2')}</span>
        <span>・{t('cashDaily.lt.rule3')}</span>
        <span>・{t('cashDaily.rec.rule2')}</span>
      </div>
      {afterChange && (
        <SlipAfterChangeDialog slipId={afterChange.slipId} mode={afterChange.mode}
          onClose={() => setAfterChange(null)}
          onDone={() => { setAfterChange(null); void actions?.afterChanged?.(); }} />
      )}
    </section>
  );
}

function LedgerRow({ r, tone, notes, btn, t, busy, canAdd, actions, canMove, onAdd, addFailed, onPanel, panel, panelBody, onAfterChange }: {
  r: LedgerTableRow; tone: string; notes: React.ReactNode; btn: string; t: ReturnType<typeof useI18n>['t'];
  busy: boolean; canAdd: boolean; actions?: LedgerTableActions; canMove: boolean;
  onAdd: () => void; addFailed: boolean; onPanel: (kind: PanelKind) => void;
  onAfterChange?: (mode: AfterChangeMode) => void;
  panel: PanelKind | null; panelBody: React.ReactNode;
}) {
  const ledger = r.kind === 'ledger';
  /** 手書き経費（伝票の無い行）で、直す口が渡されているとき */
  const expense = r.outside === 'EXPENSE' && r.expenseId !== null && !!actions?.amendExpense && !!actions?.cancelExpense;
  return (
    <>
      {/* 補記の失敗は外枠（outline）で示す —— border と違って行の寸法を変えない（最高指示 111） */}
      <tr className={`border-t border-line align-top ${tone} ${addFailed ? 'outline outline-2 -outline-offset-2 outline-red-500' : ''}`} data-testid={`lt-row-${r.key}`} data-kind={r.kind} data-add-failed={addFailed || undefined}>
        <td className="whitespace-nowrap px-2 py-1.5">{r.time || '—'}</td>
        <td className="whitespace-nowrap px-2 py-1.5">{r.slipNo ?? t('cashDaily.lt.noSlip')}</td>
        <td className="px-2 py-1.5"><b className={r.cash ? 'text-content' : ''}>{r.customer || '—'}</b>{r.items && <span className="block text-xs text-content-tertiary">{r.items}</span>}</td>
        <td className="whitespace-nowrap px-2 py-1.5">{r.operator || '—'}</td>
        <td className="whitespace-nowrap px-2 py-1.5">{t(r.outside === 'SALE' ? 'cashDaily.lt.in' : 'cashDaily.lt.out')}・{PAY_KEYS.has(r.paymentMethod) ? t(`purchaseMatrix.payment.${r.paymentMethod}` as TranslationKey) : r.paymentMethod}</td>
        <td className="whitespace-nowrap px-2 py-1.5 text-right">{yen(r.slipAmount)}</td>
        <td className="whitespace-nowrap px-2 py-1.5 text-right text-amber-700 dark:text-amber-300">{r.stamp > 0 ? `−${yen(r.stamp)}` : ''}</td>
        <td className="whitespace-nowrap px-2 py-1.5 text-right font-bold" data-testid={`lt-net-${r.key}`}>{r.cash ? yen(r.net) : <span className="line-through">{yen(r.net)}</span>}</td>
        <td className="px-2 py-1.5">{notes}</td>
        <td className="px-2 py-1.5">
          <span className="flex flex-wrap gap-1">
            {r.kind === 'missing' && canAdd && actions && r.paymentMethod !== 'PAY_LATER' && (
              // 「補記」⇄「⚠ 再試行」は同じ区画に重ねて幅を大きい方で固定（文字が替わっても隣の釦が動かない）
              <button type="button" disabled={busy} onClick={onAdd} data-testid={`lt-add-${r.slipId}`} data-no-jump="replace"
                className={`${btn} grid ${addFailed ? 'border-red-500 text-red-700 dark:text-red-300' : 'border-blue-500 text-blue-700 dark:text-blue-300'}`}>
                <span className={`col-start-1 row-start-1 ${addFailed ? 'invisible' : ''}`} aria-hidden={addFailed || undefined}>{t('cashDaily.lt.add')}</span>
                <span className={`col-start-1 row-start-1 ${addFailed ? '' : 'invisible'}`} aria-hidden={!addFailed || undefined}>{t('cashDaily.lt.retryAdd')}</span>
              </button>
            )}
            {/* 裁定 266: 伝票の行（補記待ちも）だけ。草稿どおり既存の釦の前 */}
            {onAfterChange && r.outside === null && <button type="button" disabled={busy} onClick={() => onAfterChange('payment')} data-testid={`lt-after-payment-${r.key}`} className={btn}>{t('afterChange.button.payment')}</button>}
            {onAfterChange && r.outside === null && <button type="button" disabled={busy} onClick={() => onAfterChange('type')} data-testid={`lt-after-type-${r.key}`} className={btn}>{t('afterChange.button.type')}</button>}
            {r.slipNo !== null && <Link to={buildHistoryUrl({ slipNo: r.slipNo })} className={`${btn} inline-flex items-center`} data-testid={`lt-open-${r.key}`}>{t('cashDaily.lt.openSlip')}</Link>}
            {ledger && actions && <button type="button" aria-expanded={panel === 'cancel'} onClick={() => onPanel('cancel')} data-testid={`lt-cancel-${r.ledgerId}`} className={btn}>{t('cashDaily.rec.cancelEntry')}</button>}
            {ledger && r.cash && canMove && actions?.moveLedger && <button type="button" disabled={busy} aria-expanded={panel === 'move'} onClick={() => onPanel('move')} data-testid={`lt-move-${r.ledgerId}`} className={btn}>{t('cashDaily.lt.move.button')}</button>}
            {ledger && r.edited && actions && <button type="button" aria-expanded={panel === 'history'} onClick={() => onPanel('history')} data-testid={`lt-history-${r.ledgerId}`} className={btn}>{t('cashDaily.rec.historyBtn')}</button>}
            {expense && !r.locked && <button type="button" disabled={busy} aria-expanded={panel === 'expAmend'} onClick={() => onPanel('expAmend')} data-testid={`lt-exp-amend-${r.expenseId}`} className={btn}>{t('cashDaily.lt.expAmend')}</button>}
            {expense && !r.locked && <button type="button" disabled={busy} aria-expanded={panel === 'expCancel'} onClick={() => onPanel('expCancel')} data-testid={`lt-exp-cancel-${r.expenseId}`} className={btn}>{t('cashDaily.rec.cancelEntry')}</button>}
            {expense && !r.locked && canMove && actions?.moveExpense && <button type="button" disabled={busy} aria-expanded={panel === 'expMove'} onClick={() => onPanel('expMove')} data-testid={`lt-exp-move-${r.expenseId}`} className={btn}>{t('cashDaily.lt.move.button')}</button>}
            {r.expenseHistory.length > 0 && <button type="button" aria-expanded={panel === 'expHistory'} onClick={() => onPanel('expHistory')} data-testid={`lt-exp-history-${r.expenseId}`} className={btn}>{t('cashDaily.rec.historyBtn')}</button>}
          </span>
          {expense && r.locked && <span className="mt-0.5 block text-[11px] text-content-tertiary" data-testid={`lt-exp-locked-${r.expenseId}`}>{t('cashDaily.lt.expLocked')}</span>}
          {r.kind === 'missing' && <span className="mt-0.5 block text-[11px] text-blue-800 dark:text-blue-200">{t(r.paymentMethod === 'PAY_LATER' ? 'cashDaily.lt.payLaterNote' : 'cashDaily.lt.missingNote')}</span>}
        </td>
      </tr>
      {panel && (
        <tr className="border-t border-line"><td colSpan={10} className="px-3 py-2 text-sm">{panelBody}</td></tr>
      )}
    </>
  );
}
