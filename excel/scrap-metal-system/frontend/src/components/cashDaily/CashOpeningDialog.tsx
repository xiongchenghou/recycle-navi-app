import { useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { useCashDailyDay } from '../../hooks/useCashDailyDay';
import { countsTotal, yen, type CashCounts } from '../../utils/cashDaily';
import { openingLastSet, openingNote } from '../../utils/cashDailyDialogs';
import CashDialogShell from './CashDialogShell';
import CashMiniFormula from './CashMiniFormula';
import CashNotices from './CashNotices';
import DenominationTable from './DenominationTable';

type OpeningDay = Pick<ReturnType<typeof useCashDailyDay>,
  'init' | 'setInitCount' | 'initStatus' | 'initLegacy' | 'initCarriedFrom' | 'initFollowUp' | 'adoptCarried'
  | 'summary' | 'flushPending' | 'notices' | 'dismissNotice' | 'writeRetired' | 'figures' | 'calcFigures'>;

const BOX = 'rounded-xl border border-line px-3.5 py-3 text-sm';
const BOX_AMBER = 'rounded-xl bg-amber-50 px-3.5 py-3 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200';

/**
 * ① 初期資金の小窓（現金日結 v4 PR2・D 草稿 v5）。画面の ① の塊は畳み、入力はここだけ。
 * 左に面額の表（変えると 800ms 後に PUT /cash/opening・今までどおり）、右に「どこから来た額か」「前の日が変わった（この金額にする）」「最後に入れた」。
 * 閉じるときは待っている保存をすぐ送る（閉じてすぐ決算しても、前の値で理論残高を組まない）。
 * disabled＝書き込みが退役した日（cashInputsLocked の opening）。決算済みでも ① は直せる（v3 から変わらない）。
 */
export default function CashOpeningDialog({ day, disabled, onClose }: { day: OpeningDay; disabled: boolean; onClose: () => void }) {
  const { t } = useI18n();
  const saving = day.initStatus === 'saving';
  const note = openingNote({ countsTotal: countsTotal(day.init), legacy: day.initLegacy, carriedFrom: day.initCarriedFrom, saving });
  const last = openingLastSet(day.summary?.opening?.setAt, day.summary?.opening?.setBy);
  const followUp = day.initFollowUp;
  // 「この金額にする」を押した後も枠は消さずに緑へ替える（最高指示 111・D 草稿 1q5KQBbEtZegrNymWk3U9p ②）。
  // 押す前の枚数を控え、「元に戻す」で戻す。開いたときに既に一致していれば枠は最初から出ない（開いた時点で決まる＝跳ねではない）
  // offer＝押したときの提案を控える。保存が済むと initFollowUp は二度と出ない（控えが今の残りへ進む）ので、
  // 保存後に「元に戻す」しても問いへ戻れるよう、提案はこちらで持ち続ける（#1059 Codex P2）
  const [offer, setOffer] = useState<{ fromDate: string; amount: number; counts: CashCounts } | null>(null);
  const [adoptedPrev, setAdoptedPrev] = useState<CashCounts | null>(null);
  const followState = followUp ? 'ask' : adoptedPrev ? 'adopted' : offer ? 'ask' : null;
  const info = followUp ?? offer;
  const adopt = () => {
    const current = followUp ?? offer;
    if (!current) return;
    setOffer({ fromDate: current.fromDate, amount: current.amount, counts: [...current.counts] });
    setAdoptedPrev([...day.init]);
    day.adoptCarried(current.counts);
  };
  const undoAdopt = () => {
    if (!adoptedPrev) return;
    day.adoptCarried(adoptedPrev);
    setAdoptedPrev(null);
  };
  const close = () => { day.flushPending(); onClose(); };
  const status = day.initStatus === 'saving'
    ? <span className="text-[13px] font-semibold text-content-secondary">{t('cashDaily.saving')}</span>
    : day.initStatus === 'error'
      ? <span className="text-[13px] font-semibold text-red-700 dark:text-red-300">{t('cashDaily.saveFailed')}</span>
      : <span className="text-[13px] font-semibold text-emerald-700 dark:text-emerald-300">{t('cashDaily.dlg.autoSave1')}</span>;
  return (
    <CashDialogShell token="cash-dlg-1" testId="cash-dlg-1" no="①" title={t('cashDaily.b1.title')} total={yen(day.figures.initTotal)} size="m"
      mini={<CashMiniFormula figures={day.calcFigures} testId="cash-dlg-1-mini" />}
      footerStatus={<span data-testid="cash-dlg-1-saved" data-status={day.initStatus}>{status}</span>}
      backdropCloses onClose={close}>
      <div className="flex flex-col gap-3">
        <CashNotices notices={day.notices} onDismiss={day.dismissNotice} />
        <div className="grid gap-4 min-[900px]:grid-cols-2">
          <div className="min-w-0" data-dialog-autofocus>
            <DenominationTable mode="set" counts={day.init} onChange={day.setInitCount} disabled={disabled} testId="cash-init" />
          </div>
          <div className="flex min-w-0 flex-col gap-2.5">
            {day.writeRetired && (
              <p data-no-jump="initial" role="alert" data-testid="cash-dlg-retired" className="rounded-xl bg-red-50 px-3.5 py-3 text-sm font-semibold text-red-800 dark:bg-red-950/40 dark:text-red-200">{t('cashDaily.writeRetired')}</p>
            )}
            {note && (
              <div data-no-jump="initial" className={note.kind === 'empty' ? BOX_AMBER : BOX} data-testid="cash-init-note" data-kind={note.kind}>
                <h3 className="mb-1 text-[15px] font-bold">{t('cashDaily.dlg1.source')}</h3>
                {note.kind === 'legacy' ? t('cashDaily.legacyOpening', { amount: yen(day.initLegacy ?? 0) })
                  : note.kind === 'carried' ? t('cashDaily.b1.carried', { date: note.date })
                    : t('cashDaily.b1.empty')}
              </div>
            )}
            {followState && info && !disabled && (
              // 2 つの顔（琥珀の問い・緑の済み）を同じ区画に重ね、見えない方は invisible で場所だけ取る —— 高さは大きい方で固定、入れ替えても下の「最後に設定」は動かない
              <div className={`grid rounded-xl px-3.5 py-3 text-sm ${followState === 'ask' ? 'bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200' : 'bg-emerald-50 text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200'}`}
                role="status" data-no-jump="replace" data-testid="cash-init-followup" data-state={followState}>
                <div className={`col-start-1 row-start-1 flex flex-wrap items-center gap-2 ${followState === 'ask' ? '' : 'invisible'}`} aria-hidden={followState !== 'ask' || undefined}>
                  <span className="flex-1">{t('cashDaily.b1.followUp', { date: info.fromDate.slice(5), amount: yen(info.amount) })}</span>
                  <button type="button" onClick={adopt} data-testid="cash-init-adopt" tabIndex={followState === 'ask' ? undefined : -1}
                    className="min-h-9 rounded-md border border-amber-600 bg-surface-card px-3 text-xs font-bold text-amber-900 hover:bg-amber-100 dark:text-amber-200">{t('cashDaily.b1.adopt')}</button>
                </div>
                <div className={`col-start-1 row-start-1 flex flex-wrap items-center gap-2 ${followState === 'adopted' ? '' : 'invisible'}`} aria-hidden={followState !== 'adopted' || undefined}>
                  <span className="flex-1 font-semibold" data-testid="cash-init-adopted">{t('cashDaily.b1.adopted', { amount: yen(info.amount), date: `${Number(info.fromDate.slice(5, 7))}/${Number(info.fromDate.slice(8, 10))}` })}</span>
                  <button type="button" onClick={undoAdopt} data-testid="cash-init-adopt-undo" tabIndex={followState === 'adopted' ? undefined : -1}
                    className="min-h-9 rounded-md border border-emerald-600 bg-surface-card px-3 text-xs font-bold text-emerald-900 hover:bg-emerald-100 dark:text-emerald-200">{t('cashDaily.b1.undoAdopt')}</button>
                </div>
              </div>
            )}
            <div className={BOX} data-testid="cash-init-last-set">
              <h3 className="mb-1 text-[15px] font-bold">{t('cashDaily.dlg1.lastSet')}</h3>
              {last ? t('cashDaily.tile.init.set', last) : <span className="text-content-secondary">{t('cashDaily.dlg1.lastSetNone')}</span>}
            </div>
          </div>
        </div>
      </div>
    </CashDialogShell>
  );
}
