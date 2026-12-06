import { useEffect, useMemo, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import { useLayer } from '../../hooks/useLayer';
import type { TranslationKey } from '../../i18n/types';
import type { useCashDailyDay } from '../../hooks/useCashDailyDay';
import { signedYen, yen } from '../../utils/cashDaily';
import { isTopLayer } from '../../utils/layerStack';
import { isPlainEscape } from '../../utils/cashDailyDialogs';
import { cashInputsLocked, clockTime, countedMiscountHints, settlePrecheck } from '../../utils/cashDailyPage';
import type { CashDialogKind } from '../../utils/cashDailyTiles';
import { settleClues, type SettleClue } from '../../utils/cashSettleClues';
import { summarizeSpent } from '../../utils/cashSpentSummary';
import { rowKind, shownReason } from '../../utils/replenishRecord';
import ReservedSlot from '../ui/ReservedSlot';
import CashDialogShell from './CashDialogShell';
import CashLedgerTable from './CashLedgerTable';
import CashMiniFormula from './CashMiniFormula';
import CashNotices from './CashNotices';
import CashPostCloseBox from './CashPostCloseBox';
import CashStampStep from './CashStampStep';
import DenominationTable from './DenominationTable';

/** 決算の備考の上限（サーバも同じ規則で 400 を返す。旧 CashSettleDialog と同じ） */
const NOTES_MAX = 200;
const TOKEN = 'cash-wb';
/** その場の確かめ（印紙代・入れ直す）の層。Esc はまずこれだけ閉じる */
const ASK_TOKEN = 'cash-wb-ask';

type Tab = 'ledger' | 'top' | 'init';
type Ask = null | 'stamp' | 'reenter';

interface Props {
  day: ReturnType<typeof useCashDailyDay>;
  date: string;
  today: string;
  /** 決算を書かせない理由（退役・後端の新口径がまだ）。あれば「決算する」は押せず、理由を出す */
  settleBlockedNote?: string;
  /** ①② の小窓が決算台の上に開いている（知らせは小窓の中に出すので、ここでは出さない） */
  dialogOpen: boolean;
  /** ①② の小窓を決算台の上に開く */
  onOpenDialog: (kind: CashDialogKind) => void;
  onClose: () => void;
}

const BOX = 'rounded-xl border border-line bg-surface-card';
const BTN = 'h-9 flex-none rounded-lg border border-line bg-surface-card px-3 text-[13px] font-bold text-content hover:bg-surface-alt focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50';
const FLASH = 'cash-flash';

/**
 * 現金日結 v4 PR3 の全画面「決算台」（D 草稿 v5・大王 2026-10-20「照 v4 做」）。④ を数え、差額の手がかりを見て、備考を書いて決算するまでを 1 枚で。
 * - 左: STEP 1 印紙代を取り出す（CashStampStep・stampStep が唯一の出どころ）→ STEP 2 残りを数える（面額の表）＋ 数え違いの目安
 * - 右: 差額の手がかり（utils/cashSettleClues）／ほかに見ておくこと（要確認の客・差額に効かない）／③ 明細・② 記録・① 初期資金のタブ
 * - 下: 備考（差額があれば必須・200 字）と「決算する」。STEP 1 が未なら一度だけ「取り出しましたか？」をその場で聞き、
 *   記録できてから決算する（失敗したら止まる・知らせは b4.stampFailed）
 * 決算した後も閉じずに決算済みの表示（時刻・人・決算時の差額・備考・入れ直す）へ替わる。数字は全部 day から毎回組み直す。
 * ①② の小窓はこの上に重なる（層の帳簿で Esc は最前面だけ閉じる）。
 */
export default function CashSettleWorkbench({ day, date, today, settleBlockedNote, dialogOpen, onOpenDialog, onClose }: Props) {
  const { t, locale } = useI18n();
  const rootRef = useRef<HTMLDivElement>(null);
  const [tab, setTab] = useState<Tab>('ledger');
  const [ask, setAsk] = useState<Ask>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [warn, setWarn] = useState<string | null>(null);
  const [adding, setAdding] = useState<number | null>(null);
  const [addNote, setAddNote] = useState<{ kind: 'ok' | 'failed'; warning: string | null } | null>(null);
  // 「明細で見る」「② の記録を見る」で飛ぶ先（タブを替えて描いてから飛ぶ・seq で同じ先へもう一度飛べる）
  const [focus, setFocus] = useState<{ testId: string; seq: number } | null>(null);
  // ③ 明細へ飛ぶときは表の検索・金額・絞り込みを空にする（入っていた条件で飛ぶ先の行が隠れたままにしない）
  const [ledgerReset, setLedgerReset] = useState<{ chip: 'all'; seq: number } | null>(null);

  const { figures, calcFigures } = day;
  const lock = cashInputsLocked(day.closed, day.reentering, day.writeRetired);
  const settledView = day.closed !== null && !day.reentering;
  const legacyNote = settledView && day.closed?.formulaVersion === 2;
  // 数える前の差額（−あるはずの全額）は差額ではない。出納帳の目印・手がかりは同じ線で止める
  const shownDifference = settlePrecheck(calcFigures.countedTotal) ? null : calcFigures.difference;
  const stampCount = day.stamp.kind === 'todo' || day.stamp.kind === 'done' || day.stamp.kind === 'settled' ? day.stamp.count : 0;
  const clueState = settleClues({ difference: shownDifference, reconcile: day.reconcile, topRows: day.topRows, topCancelled: day.topCancelled, stampCount, shownCountedTotal: figures.countedTotal });
  const miscount = countedMiscountHints(figures.countedTotal, calcFigures.difference);
  // ④ の下の差額の一行（常に在る・中身だけ替わる）。④ が空なら枠だけ（差額が「−全額」になるだけなので何も言わない）
  const diffLine: { state: 'empty' | 'ok' | 'off'; text: string } = settlePrecheck(figures.countedTotal) ? { state: 'empty', text: '' }
    : calcFigures.difference === 0 ? { state: 'ok', text: t('cashDaily.b4.diffOk') }
      : miscount.length > 0 ? {
        state: 'off', text: t('cashDaily.b4.miscount', {
          amount: yen(calcFigures.difference),
          list: miscount.map(h => t('cashDaily.b4.miscountItem', { name: t(`cashDaily.denomName.${h.denom}` as TranslationKey), n: h.pieces })).join(t('cashDaily.b4.miscountSep')),
        }),
      }
        : { state: 'off', text: t('cashDaily.b4.diffOff', { amount: signedYen(calcFigures.difference) }) };
  const suspects = useMemo(() => summarizeSpent(day.spentRows).suspects, [day.spentRows]);
  const needNotes = calcFigures.difference !== 0;
  /** 備考の欄を出すか: 差額があるとき、または差額 0 でも既に何か書いてあるとき（隠れた備考を黙って送らない・200 字超を直す欄を残す） */
  const showNotes = needNotes || day.notes.trim() !== '';
  const wd = useMemo(() => new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${date}T00:00:00Z`)), [locale, date]);
  const title = t('cashDaily.wb.title', { date: `${date.slice(5, 7)}/${date.slice(8, 10)}`, wd });

  useLayer(ASK_TOKEN, ask !== null);
  useEffect(() => {
    if (ask === null) return;
    const onKey = (e: KeyboardEvent) => { if (isPlainEscape(e) && isTopLayer(ASK_TOKEN)) setAsk(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ask]);
  /** 決算・印紙代の記録を送っている間は閉じない（× ・ Esc とも）—— 閉じると結果（決算時の差額が変わった 等）の出し場が無くなる */
  const sending = busy || day.stampBusy;
  const close = () => { if (!sending) onClose(); };

  useEffect(() => {
    if (!focus) return;
    const el = rootRef.current?.querySelector<HTMLElement>(`[data-testid="${focus.testId}"]`);
    if (!el) return;
    el.scrollIntoView?.({ behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    el.classList.remove(FLASH);
    void el.offsetWidth;
    el.classList.add(FLASH);
  }, [focus, tab]);
  const goto = (nextTab: Tab | null, testId: string) => {
    if (nextTab) setTab(nextTab);
    if (nextTab === 'ledger') setLedgerReset(r => ({ chip: 'all', seq: (r?.seq ?? 0) + 1 }));
    setFocus(f => ({ testId, seq: (f?.seq ?? 0) + 1 }));
  };
  const focusCount = (denom: number) => {
    const el = rootRef.current?.querySelector<HTMLInputElement>(`[data-testid="cash-counted-count-${denom}"]`);
    el?.scrollIntoView?.({ block: 'center' });
    el?.focus();
    el?.select?.();
  };

  const finishSettle = async () => {
    setBusy(true); setError(null);
    const result = await day.settle(day.notes.trim());
    setBusy(false);
    if (result.kind === 'ok') return;
    if (result.kind === 'notes-required') setError(t('cashDaily.settle.notesRequired'));
    else if (result.kind === 'notes-too-long') setError(t('cashDaily.settle.notesTooLong'));
    else if (result.kind === 'expected-changed') setError(t('cashDaily.settle.expectedChanged', { expected: result.expected === null ? '—' : yen(result.expected) }));
    else setError(t('cashDaily.settle.failed'));
  };
  /** 備考の門（差額があれば必須・200 字まで）。通れば true */
  const notesOk = () => {
    const trimmed = day.notes.trim();
    if (needNotes && trimmed === '') { setError(t('cashDaily.settle.notesRequired')); return false; }
    if (trimmed.length > NOTES_MAX) { setError(t('cashDaily.settle.notesTooLong')); return false; }
    return true;
  };
  /**
   * 「決算する」: 数えていない（¥0 以下）→ STEP 1（印紙代を取り出していなければ一度だけ聞く）→ 備考 の順に止める。
   * STEP 1 を先に聞くのは、取り出し忘れの ¥200 の差額に備考を書かせないため
   */
  const submit = () => {
    if (settlePrecheck(calcFigures.countedTotal)) { setWarn(t('cashDaily.settle.countedEmpty')); setError(null); return; }
    setWarn(null);
    if (day.stamp.kind === 'todo') { setError(null); setAsk('stamp'); return; }
    if (!notesOk()) return;
    void finishSettle();
  };
  /** 「取り出した・決算する」: STEP 1 を記録してから決算する。記録に失敗したら止まる（知らせ b4.stampFailed は day が出す） */
  const confirmStampAndSettle = async () => {
    const ok = await day.setStampOut(true);
    if (!ok) return;
    setAsk(null);
    if (!notesOk()) return;
    await finishSettle();
  };
  const addSlip = async (slipId: number) => {
    setAdding(slipId); setAddNote(null);
    const res = await day.addLedger(slipId);
    setAdding(null);
    setAddNote({ kind: res.kind, warning: res.warning ?? null });
  };

  const clueAction = (c: SettleClue) => {
    const canAdd = date === today && !day.writeRetired;
    switch (c.kind) {
      case 'missing':
        return (
          <>
            {canAdd && (
              <button type="button" className={BTN} disabled={adding !== null} onClick={() => void addSlip(c.slipId)} data-testid={`cash-wb-clue-add-${c.slipId}`}>{t('cashDaily.wb.clue.add')}</button>
            )}
            <button type="button" className={BTN} onClick={() => goto('ledger', `lt-row-${c.rowKey}`)} data-testid={`cash-wb-clue-view-${c.key}`}>{t('cashDaily.wb.clue.view')}</button>
          </>
        );
      case 'ledger':
        return <button type="button" className={BTN} onClick={() => goto('ledger', `lt-row-${c.rowKey}`)} data-testid={`cash-wb-clue-view-${c.key}`}>{t('cashDaily.wb.clue.view')}</button>;
      case 'record':
        return <button type="button" className={BTN} onClick={() => goto('top', `cash-wb-rec-${c.recordId}`)} data-testid={`cash-wb-clue-go-${c.key}`}>{t('cashDaily.wb.clue.openRecord')}</button>;
      case 'stamp':
        return <button type="button" className={BTN} onClick={() => goto(null, 'cash-wb-step1')} data-testid={`cash-wb-clue-go-${c.key}`}>{t('cashDaily.wb.clue.toStep1')}</button>;
      case 'miscount':
        return <button type="button" className={BTN} onClick={() => focusCount(c.denom)} data-testid={`cash-wb-clue-go-${c.key}`}>{t('cashDaily.wb.clue.toRow')}</button>;
      case 'fixed':
        return (
          <button type="button" className={BTN} data-testid={`cash-wb-clue-go-${c.key}`}
            onClick={() => goto(c.target, 'cash-wb-tab-body')}>
            {t('cashDaily.wb.clue.go')}
          </button>
        );
    }
  };
  const clueText = (c: SettleClue): string => {
    const row = (no: number | null, customer: string, amount: number) => t('cashDaily.wb.clue.row', { no: no ?? '—', customer, amount: yen(amount) });
    switch (c.kind) {
      case 'missing': return t('cashDaily.wb.clue.missing', { no: c.slipNo ?? '—', customer: c.customer, amount: yen(c.amount) });
      case 'ledger': return `${t(`cashDaily.lt.hint.${c.hint}` as TranslationKey)}（${row(c.slipNo, c.customer, c.amount)}）`;
      case 'record': return t('cashDaily.wb.clue.record', { time: clockTime(c.time), kind: t(`cashDaily.b2rec.kind.${c.recKind}` as TranslationKey), amount: yen(c.amount) });
      case 'stamp': return t(c.over ? 'cashDaily.wb.clue.stampOver' : 'cashDaily.wb.clue.stampUnder', { n: c.pieces, amount: yen(c.amount) });
      case 'miscount': return t('cashDaily.wb.clue.miscount', { name: t(`cashDaily.denomName.${c.denom}` as TranslationKey), n: c.pieces });
      case 'fixed': return t(`cashDaily.wb.clue.fixed.${c.target}` as TranslationKey);
    }
  };

  const tabs: { id: Tab; label: TranslationKey }[] = [
    { id: 'ledger', label: 'cashDaily.wb.tab.ledger' },
    { id: 'top', label: 'cashDaily.wb.tab.top' },
    { id: 'init', label: 'cashDaily.wb.tab.init' },
  ];

  // 下の帯: 決算済みなら記録の表示と「入れ直す」、それ以外は備考と「決算する」
  const footer = (
    <div className="flex w-full flex-col gap-2">
      {day.closed && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm" data-testid="cash-closed-view">
          {settledView
            ? (
              <>
                <b className="text-blue-700 dark:text-blue-300" data-testid="cash-wb-settled">
                  {t('cashDaily.wb.settledTitle', { time: clockTime(day.closed.closedAt), by: day.closed.closedBy })}
                </b>
                <span className="tabular-nums text-content" data-testid="cash-wb-settled-diff">{t('cashDaily.wb.settledDiff', { diff: signedYen(day.closed.components.difference) })}</span>
                {day.closed.notes && (
                  <p data-no-jump="initial" className="min-w-0 flex-1 rounded-lg bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" data-testid="cash-closed-notes">
                    <b>{t('cashDaily.closed.notes')}</b> {day.closed.notes}</p>
                )}
                <span className="flex-1" />
                {!day.writeRetired && (
                  <div className="relative">
                    <button type="button" onClick={() => setAsk('reenter')} data-testid="cash-reenter" aria-expanded={ask === 'reenter'}
                      className="h-10 rounded-lg border border-blue-500 px-4 text-sm font-bold text-blue-700 hover:bg-blue-50 dark:text-blue-300 dark:hover:bg-blue-950/40">{t('cashDaily.closed.reenter')}</button>
                    {ask === 'reenter' && (
                      <div data-no-jump="float" role="group" data-testid="cash-wb-reenter-ask"
                        className="absolute bottom-full right-0 z-10 mb-2 flex w-[min(420px,90vw)] flex-col max-sm:fixed max-sm:inset-x-2 max-sm:bottom-24 max-sm:w-auto gap-2 rounded-xl border border-line bg-surface-card p-3 text-sm text-content shadow-xl">
                        <span>{t('cashDaily.closed.reenterConfirm')}</span>
                        <div className="flex justify-end gap-2">
                          <button type="button" className={BTN} onClick={() => setAsk(null)} data-testid="cash-wb-reenter-no">{t('cashDaily.settle.cancel')}</button>
                          <button type="button" onClick={() => { setAsk(null); setError(null); setWarn(null); day.startReenter(); }} data-testid="cash-wb-reenter-yes"
                            className="h-9 rounded-lg bg-blue-600 px-3 text-[13px] font-bold text-white hover:bg-blue-700">{t('cashDaily.wb.reenterYes')}</button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </>
            )
            : (
              <div className="flex w-full flex-wrap items-center gap-2 text-xs font-semibold text-blue-800 dark:text-blue-200" data-testid="cash-reentering">
                <span className="flex-1">{t('cashDaily.closed.reentering')}</span>
                <button type="button" onClick={day.cancelReenter} data-testid="cash-reenter-cancel" className="h-8 rounded-lg border border-line px-2 text-content">{t('cashDaily.closed.cancelReenter')}</button>
              </div>
            )}
        </div>
      )}
      {!settledView && (
        <div className="flex w-full flex-wrap items-end gap-3" data-testid="cash-settle-dialog">
          <div className="flex min-w-[260px] flex-1 flex-col gap-1">
            <p className="text-[13px] text-content-secondary tabular-nums" data-testid="cash-wb-settle-message">{t('cashDaily.settle.message', { diff: signedYen(calcFigures.difference) })}</p>
            {/* 差額 0 で何も書いていなければ欄を出さない（旧 CashSettleDialog と同じ）。書いてあれば任意の欄として残す。欄の出入りで下の帯の高さが動かないよう、見出し 1 行＋2 行の欄が入る高さを予約する（裁定 111） */}
            <ReservedSlot heightClass="h-[88px]">
              {showNotes
                ? (
                  <label className="flex flex-col gap-1 text-[13px] font-semibold text-content">
                    <span className="truncate">{t(needNotes ? 'cashDaily.wb.notesRequired' : 'cashDaily.wb.notesOptional')}</span>
                    <textarea value={day.notes} maxLength={NOTES_MAX + 50} rows={2} disabled={busy || lock.counted}
                      onChange={e => { day.setNotes(e.target.value); setError(null); }}
                      data-testid="cash-settle-notes"
                      className="h-[58px] w-full resize-none rounded-lg border border-line bg-surface-card p-2 text-sm font-normal text-content" />
                  </label>
                )
                : <p className="pt-2 text-[13px] text-content-secondary" data-testid="cash-wb-notes-none">{t('cashDaily.wb.notesNotNeeded')}</p>}
            </ReservedSlot>
          </div>
          <ReservedSlot heightClass="h-16" className="w-full min-[1100px]:w-[360px]">
            {error
              ? <p data-no-jump="reserved" role="alert" data-testid="cash-settle-error" className="text-sm font-bold text-red-700 dark:text-red-300">{error}</p>
              : warn
                ? <p data-no-jump="reserved" role="alert" data-testid="cash-settle-warn" className="rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">{warn}</p>
                : settleBlockedNote
                  ? <p data-no-jump="reserved" role="status" data-testid="cash-wb-settle-blocked" className="text-sm font-semibold text-amber-800 dark:text-amber-200">{settleBlockedNote}</p>
                  : null}
          </ReservedSlot>
          <button type="button" onClick={close} disabled={sending} data-testid="cash-settle-cancel"
            className="h-14 rounded-xl border border-line bg-surface-card px-5 font-bold text-content hover:bg-surface-alt disabled:opacity-50">{t('cashDaily.wb.close')}</button>
          <div className="relative">
            <button type="button" onClick={submit} disabled={busy || day.stampBusy || !!settleBlockedNote} data-testid="cash-settle-confirm"
              className="h-14 min-w-[200px] rounded-xl bg-blue-600 px-8 text-lg font-extrabold text-white hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-50">{t('cashDaily.bar.settle')}</button>
            {ask === 'stamp' && day.stamp.kind === 'todo' && (
              <div data-no-jump="float" role="group" data-testid="cash-wb-stamp-ask"
                className="absolute bottom-full right-0 z-10 mb-2 flex w-[min(440px,92vw)] flex-col max-sm:fixed max-sm:inset-x-2 max-sm:bottom-24 max-sm:w-auto gap-2 rounded-xl border-2 border-amber-500 bg-amber-50 p-3 text-amber-900 shadow-xl dark:bg-amber-950 dark:text-amber-100">
                <b className="text-base">{t('cashDaily.settle.stampAskTitle', { amount: yen(day.stamp.total) })}</b>
                <span className="text-[13px]">{t('cashDaily.settle.stampAskBody', { count: day.stamp.count })}</span>
                <div className="flex justify-end gap-2">
                  <button type="button" className={BTN} disabled={day.stampBusy} onClick={() => setAsk(null)}>{t('cashDaily.settle.stampAskNo')}</button>
                  <button type="button" disabled={day.stampBusy} onClick={() => void confirmStampAndSettle()} data-testid="cash-wb-stamp-yes"
                    className="h-9 rounded-lg bg-amber-600 px-3 text-[13px] font-extrabold text-white hover:bg-amber-700 disabled:opacity-50">{t('cashDaily.settle.stampAskYes')}</button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <CashDialogShell token={TOKEN} testId="cash-wb" title={title} size="xl"
      mini={<CashMiniFormula figures={calcFigures} testId="cash-wb-mini" />}
      footer={footer} backdropCloses={false} onClose={close}>
      <div ref={rootRef} className="relative flex min-h-full flex-col gap-3 lg:h-full">
        {/* 知らせの置き場は 1 か所（開いている一番上の窓）。浮かせて出すので、出ても消えても下の物は動かない */}
        <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex flex-col items-end gap-1.5">
          {/* 浮かせると下の字が透ける（知らせの暗色は 40% の地）。不透明の地を敷いてから載せる */}
          {!dialogOpen && day.notices.length > 0 && (
            <div data-no-jump="float" className="pointer-events-auto w-[min(560px,100%)] rounded-lg bg-surface-card shadow-lg">
              <CashNotices notices={day.notices} onDismiss={day.dismissNotice} />
            </div>
          )}
          {day.draftConflict && (
            <div role="alert" data-no-jump="float" data-testid="cash-draft-conflict"
              className="pointer-events-auto flex w-[min(560px,100%)] flex-wrap items-center gap-3 rounded-lg bg-amber-50 px-3 py-2 text-sm font-semibold text-amber-900 shadow-lg dark:bg-amber-950 dark:text-amber-200">
              <span>{t('cashDaily.draft.conflict', { by: day.draftConflict.updatedBy, time: day.draftConflict.updatedAt.slice(11, 16) })}</span>
              <button type="button" onClick={() => day.resolveConflict('theirs')} data-testid="cash-conflict-theirs" className="h-9 rounded-lg border border-amber-600 px-3">{t('cashDaily.draft.useTheirs')}</button>
              <button type="button" onClick={() => day.resolveConflict('mine')} data-testid="cash-conflict-mine" className="h-9 rounded-lg border border-amber-600 px-3">{t('cashDaily.draft.keepMine')}</button>
            </div>
          )}
        </div>

        <div className="grid min-h-0 flex-1 gap-3 lg:grid-cols-[minmax(380px,520px)_minmax(0,1fr)]">
          {/* 左: ④ STEP 1 → STEP 2 */}
          <section id="cash-block-4" data-testid="cash-block-4" className={`${BOX} flex min-w-0 flex-col overflow-hidden lg:min-h-0`}>
            <header className="flex items-center gap-2 border-b border-line px-3 py-2">
              <span aria-hidden="true" className="flex h-6 w-6 flex-none items-center justify-center rounded-full bg-blue-600 text-[13px] font-extrabold text-white">④</span>
              <h3 className="flex-1 text-[15px] font-bold text-content">{t('cashDaily.b4.title')}</h3>
              <b className="text-xl tabular-nums text-content" data-testid="cash-block-4-total">{yen(figures.countedTotal)}</b>
            </header>
            <div className="min-h-0 flex-1 lg:overflow-y-auto">
              {day.writeRetired && (
                <p data-no-jump="initial" role="alert" data-testid="cash-wb-retired" className="m-2 rounded-lg bg-red-50 px-3 py-2 text-sm font-semibold text-red-800 dark:bg-red-950/40 dark:text-red-200">{t('cashDaily.writeRetired')}</p>
              )}
              {legacyNote && (
                <p data-no-jump="initial" className="m-2 rounded-lg bg-surface-alt px-3 py-1.5 text-[13px] text-content-secondary" data-testid="cash-wb-legacy-note">{t('cashDaily.bar.legacyNote')}</p>
              )}
              <div data-testid="cash-wb-step1" data-dialog-autofocus>
                {/* 決算を送っている間も ④ を触らせない —— 送ったのは押した時の枚数で、成功すると画面はサーバの値で上書きされ、途中で打った分が黙って消える */}
                <CashStampStep step={day.stamp} busy={day.stampBusy} disabled={lock.counted || sending}
                  onTake={() => void day.setStampOut(true)} onUndo={() => void day.setStampOut(false)}>
                  <DenominationTable mode="set" counts={day.counted} onChange={day.setCountedCount} disabled={lock.counted || sending} testId="cash-counted" />
                </CashStampStep>
              </div>
              {/* 差額の行は常に在る固定高（最高指示 111・D 草稿 1q5KQBbEtZegrNymWk3U9p ①）: 同じ枠の中で 緑（ぴったり）⇄ 琥珀（ずれ）を入れ替える。
                  2 行で切り、全文は title。④ が空の間は枠だけ空けておく */}
              <p data-no-jump="replace" data-testid="cash-diff-line" data-state={diffLine.state} title={diffLine.text || undefined}
                className={`mx-3 my-2 line-clamp-2 h-10 shrink-0 overflow-hidden rounded-lg px-2 py-1 text-xs ${diffLine.state === 'ok'
                  ? 'bg-emerald-50 font-semibold text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200'
                  : diffLine.state === 'off' ? 'bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200' : ''}`}>
                {miscount.length > 0 ? <span data-testid="cash-miscount-hint">{diffLine.text}</span> : diffLine.text}
              </p>
              {/* 決算の後に直した日の橙の箱。決算台の中で補記・①② を直すと出てくるので、左の欄の<b>いちばん下</b>（送れる箱の中）に置く —— 出ても上の物も右の欄も動かない（裁定 111） */}
              {settledView && day.closed && (day.summary?.postCloseChanges?.count ?? 0) > 0 && (
                <div data-no-jump="float" className="mx-3 mb-3">
                  <CashPostCloseBox settledDifference={day.closed.components.difference} nowDifference={calcFigures.difference}
                    items={day.summary?.postCloseChanges?.items ?? []} />
                </div>
              )}
            </div>
          </section>

          {/* 右: 手がかり → ほかに見ておくこと → ③②① のタブ */}
          <div className="flex min-w-0 flex-col gap-3 lg:min-h-0">
            <section className={`${BOX} flex h-[220px] flex-none flex-col overflow-hidden`} data-testid="cash-wb-clues" data-state={clueState.kind}>
              {/* 補記の結果は見出しの行の右へ一行（切り詰め）。手がかりの並びの上に差し込むと全部が下へずれる（裁定 111） */}
              <h3 className="flex items-center gap-2 border-b border-line px-3 py-1.5 text-[14px] font-bold text-content">
                <span className="flex-none">{t('cashDaily.wb.cluesTitle')}</span>
                {addNote && (
                  <span data-no-jump="reserved" role="status" data-testid="cash-wb-add-note"
                    title={`${addNote.kind === 'ok' ? t('cashDaily.wb.clue.added') : t('cashDaily.wb.clue.addFailed')}${addNote.warning ? ` ${addNote.warning}` : ''}`}
                    className={`min-w-0 flex-1 truncate text-right text-[13px] font-semibold ${addNote.kind === 'ok' ? 'text-emerald-700 dark:text-emerald-300' : 'text-red-700 dark:text-red-300'}`}>
                    {addNote.kind === 'ok' ? t('cashDaily.wb.clue.added') : t('cashDaily.wb.clue.addFailed')}{addNote.warning ? ` ${addNote.warning}` : ''}
                  </span>
                )}
              </h3>
              <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2 text-sm">
                {clueState.kind === 'wait'
                  ? <p className="rounded-lg bg-surface-alt px-3 py-2 text-content-secondary" data-testid="cash-wb-clue-wait">{t('cashDaily.wb.clue.wait')}</p>
                  : clueState.kind === 'ok'
                    ? <p className="rounded-lg bg-emerald-50 px-3 py-2 font-bold text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300" data-testid="cash-wb-clue-ok">{t('cashDaily.wb.clue.ok')}</p>
                    : (
                      <ol className="flex flex-col gap-1.5">
                        {clueState.clues.map(c => (
                          <li key={c.key} data-testid={`cash-wb-clue-${c.key}`} data-kind={c.kind}
                            className={`flex flex-wrap items-center gap-2 rounded-lg px-2.5 py-1.5 ${c.kind === 'fixed' ? 'bg-surface-alt text-content' : 'bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200'}`}>
                            <span className="min-w-0 flex-1 tabular-nums">{clueText(c)}</span>
                            {clueAction(c)}
                          </li>
                        ))}
                      </ol>
                    )}
              </div>
            </section>
            <section className={`${BOX} flex-none px-3 py-2 text-[13px]`} data-testid="cash-wb-also">
              <b className="text-content">{t('cashDaily.wb.also')}</b>
              <span className="ml-2 text-content-secondary">
                {suspects.length === 0
                  ? t('cashDaily.wb.alsoNone')
                  : suspects.map(x => t('cashDaily.b3s.suspectItem', { name: x.customerName, bundles: x.bundles, total: yen(x.total), times: x.stampTimes })).join(t('cashDaily.b3s.sep'))}
              </span>
            </section>
            <section className={`${BOX} flex min-h-[320px] min-w-0 flex-1 flex-col overflow-hidden`}>
              <div role="tablist" className="flex flex-wrap gap-1 border-b border-line px-2 pt-2">
                {tabs.map(x => (
                  <button key={x.id} type="button" role="tab" aria-selected={tab === x.id} onClick={() => setTab(x.id)} data-testid={`cash-wb-tab-${x.id}`}
                    className={`h-9 rounded-t-lg px-3 text-[13px] font-bold ${tab === x.id ? 'bg-blue-600 text-white' : 'text-content-secondary hover:bg-surface-alt'}`}>{t(x.label)}</button>
                ))}
              </div>
              <div role="tabpanel" className="min-h-0 flex-1 overflow-auto" data-testid="cash-wb-tab-body" data-tab={tab}>
                {tab === 'ledger' && (
                  <CashLedgerTable data={day.reconcile} canAdd={date === today} daySettled={day.closed !== null} date={date} today={today} spentRows={day.spentRows} focusChip={ledgerReset}
                    difference={shownDifference}
                    actions={{
                      add: day.addLedger, cancel: day.cancelLedger, changes: day.ledgerChanges,
                      amendExpense: day.amendExpense, cancelExpense: day.cancelExpense,
                      moveLedger: day.moveLedger, moveExpense: day.moveExpense, isSettled: day.isDaySettled,
                      afterChanged: () => day.refreshLedger().catch(() => undefined),
                    }} />
                )}
                {tab === 'top' && (
                  <div className="flex flex-col gap-2 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <b className="flex-1 text-[15px] tabular-nums text-content">{t('cashDaily.wb.tab.top')} {calcFigures.topTotal < 0 ? signedYen(calcFigures.topTotal) : yen(calcFigures.topTotal)}</b>
                      <button type="button" className={BTN} onClick={() => onOpenDialog('top')} data-testid="cash-wb-open-top">{t('cashDaily.wb.openTop')}</button>
                    </div>
                    {day.topRows.length === 0
                      ? <p className="text-[13px] text-content-secondary" data-testid="cash-wb-top-empty">{t('cashDaily.wb.topEmpty')}</p>
                      : (
                        <ul className="flex flex-col divide-y divide-line rounded-lg border border-line text-[13px]">
                          {day.topRows.map(r => {
                            const reason = shownReason(r.notes);
                            return (
                              <li key={r.id} data-testid={`cash-wb-rec-${r.id}`} className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-3 py-1.5">
                                <span className="tabular-nums text-content-secondary">{clockTime(r.time)}</span>
                                <span className="font-bold text-content">{t(`cashDaily.b2rec.kind.${rowKind(r)}` as TranslationKey)}</span>
                                <span className="tabular-nums text-content">{r.amount < 0 ? signedYen(r.amount) : yen(r.amount)}</span>
                                <span className="text-content-secondary">{r.operator}</span>
                                {reason && <span className="min-w-0 flex-1 text-content-secondary">{reason}</span>}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                  </div>
                )}
                {tab === 'init' && (
                  <div className="flex flex-col gap-2 p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <b className="flex-1 text-[15px] tabular-nums text-content">{t('cashDaily.wb.tab.init')} {yen(figures.initTotal)}</b>
                      <button type="button" className={BTN} onClick={() => onOpenDialog('init')} data-testid="cash-wb-open-init">{t('cashDaily.wb.openInit')}</button>
                    </div>
                    <div className="max-w-[520px]">
                      <DenominationTable mode="set" counts={day.init} onChange={() => undefined} disabled testId="cash-wb-init" />
                    </div>
                  </div>
                )}
              </div>
            </section>
          </div>
        </div>
      </div>
    </CashDialogShell>
  );
}
