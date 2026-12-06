import { useEffect, useRef, useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n/types';
import { useLayer } from '../../hooks/useLayer';
import type { TopActionResult, useCashDailyDay } from '../../hooks/useCashDailyDay';
import type { ReplenishKind } from '../../types/cashDaily';
import { isTopLayer } from '../../utils/layerStack';
import { dialogBackdropCloses, dialogCloseAction, isPlainEscape } from '../../utils/cashDailyDialogs';
import { tileTopAmount } from '../../utils/cashDailyTiles';
import CashDialogShell from './CashDialogShell';
import CashMiniFormula from './CashMiniFormula';
import CashNotices from './CashNotices';
import ReplenishChanges from './ReplenishChanges';
import ReplenishEntries, { type EntryAction } from './ReplenishEntries';
import ReplenishGrid from './ReplenishGrid';
import ReplenishRecordForm from './ReplenishRecordForm';
import ReservedSlot from '../ui/ReservedSlot';

type ReplenishDialogDay = Pick<ReturnType<typeof useCashDailyDay>,
  'topToday' | 'topRows' | 'topCancelled' | 'recordTop' | 'editTopLine' | 'deleteTopLine' | 'restoreTopLine'
  | 'deleteTopEntry' | 'restoreTopEntry' | 'undoTopChange' | 'notices' | 'dismissNotice' | 'writeRetired' | 'figures' | 'calcFigures'>;

const TOAST: Record<EntryAction | 'recorded' | 'recordedPostClose' | 'undone' | 'gone', TranslationKey> = {
  recorded: 'cashDaily.b2rec.toast.recorded', recordedPostClose: 'cashDaily.b2rec.toast.recordedPostClose', saved: 'cashDaily.b2rec.toast.saved', deleted: 'cashDaily.b2rec.toast.deleted',
  restored: 'cashDaily.b2rec.toast.restored', undone: 'cashDaily.b2rec.toast.undone', gone: 'cashDaily.b2rec.toast.gone',
};

const KINDS: ReplenishKind[] = ['IN', 'OUT', 'EXCHANGE'];
/** 「記録を追加」の層（小窓の中のもう 1 段）。Esc はまずこれを閉じ、次の Esc で小窓 */
const FORM_LAYER = 'cash-rec-form';
/** 「記録していない入力があります」の層。出ている間の Esc は「入力に戻る」 */
const CONFIRM_LAYER = 'cash-dlg-2-unsaved';

/**
 * ② 途中の出し入れの小窓（現金日結 v4 PR2・D 草稿 v5）。旧 ② の塊（ReplenishBlock）の中身をそのまま移した:
 * 「＋入れる／−取り出す／⇄両替」→ その場で記録（記録できたら 1 行で知らせる・別の画面が先に動かしていたら最新に直したと言う）→
 * 左に今日の記録（行ごとに直す・消す・戻す）と ② の変更、右に動いた面額（見るだけ）。
 * initialKind＝磁貼の下のボタンから開いたときの種類（開いた時点で記録を書き始めている）。
 * 🔴 記録していない入力（書きかけの記録・直しかけの枚数）があるときは外を押しても閉じず、× ・「完了」・Esc では閉じる前に
 * 小窓の中で「記録していない入力があります（入力に戻る／捨てて閉じる）」と聞く（utils/cashDailyDialogs の dialogCloseAction）。
 * 黙って捨てるのは「記録しない」（それ自体が捨てる釦）だけ。
 * disabled＝退役・補充の送信中。closed＝決算済みの日（記録すると「決算後に修正があります」に残る、と知らせる）。
 */
export default function CashReplenishDialog({ day, disabled, closed, initialKind, onClose }: {
  day: ReplenishDialogDay; disabled: boolean; closed: boolean; initialKind: ReplenishKind | null; onClose: () => void;
}) {
  const { t } = useI18n();
  const [toast, setToast] = useState<keyof typeof TOAST | null>(null);
  const [adding, setAdding] = useState<ReplenishKind | null>(initialKind);
  const [showChanges, setShowChanges] = useState(false);
  const changes = day.topToday?.changes ?? [];
  /** 子が知らせる「書きかけ」。記録の欄は閉じたら（adding が null）書きかけではない */
  const [formDirtyRaw, setFormDirty] = useState(false);
  const [linesDirty, setLinesDirty] = useState(false);
  const formDirty = adding !== null && formDirtyRaw;
  /** 「記録していない入力があります」を出している相手: form＝記録の欄だけ閉じる（Esc）／dialog＝小窓ごと閉じる（× ・完了・Esc） */
  const [confirm, setConfirm] = useState<'form' | 'dialog' | null>(null);
  const requestClose = () => {
    if (dialogCloseAction(formDirty || linesDirty) === 'confirm') setConfirm('dialog');
    else onClose();
  };
  const discard = () => {
    const target = confirm;
    setConfirm(null);
    if (target === 'dialog') onClose();
    else setAdding(null);
  };
  // 子（殻）が先に小窓の層を積み、ここで「記録を追加」の層を上に積む（effect は子から走る）
  useLayer(FORM_LAYER, adding !== null);
  useLayer(CONFIRM_LAYER, confirm !== null);
  useEffect(() => {
    if (!adding) return;
    // 入力法の変換中の Esc は候補を消すだけ（d43e16420）。最前面が記録の層のときだけ閉じる（小窓まで一緒に閉じない）。書きかけなら先に聞く
    const onKey = (e: KeyboardEvent) => {
      if (!isPlainEscape(e) || !isTopLayer(FORM_LAYER)) return;
      if (dialogCloseAction(formDirty) === 'confirm') setConfirm('form');
      else setAdding(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [adding, formDirty]);
  useEffect(() => {
    if (!confirm) return;
    const onKey = (e: KeyboardEvent) => { if (isPlainEscape(e) && isTopLayer(CONFIRM_LAYER)) setConfirm(null); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [confirm]);
  // 焦点: 書き始めたら最初の枚数の欄へ。書き終えた（閉じた）ら種類のボタンへ戻す（消えたボタンに焦点を残すと、Tab が後ろの画面へ抜ける）
  const formRef = useRef<HTMLDivElement>(null);
  const kindsRef = useRef<HTMLDivElement>(null);
  const wasAdding = useRef(adding !== null);
  useEffect(() => {
    if (adding) formRef.current?.querySelector<HTMLElement>('input:not(:disabled)')?.focus({ preventScroll: true });
    else if (wasAdding.current) kindsRef.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    wasAdding.current = adding !== null;
  }, [adding]);
  /** 結果を見て知らせる: ok は呼び側の onDone、gone/stale はここで */
  const watch = <A extends unknown[]>(fn: (...a: A) => Promise<TopActionResult>) => async (...a: A) => {
    setToast(null);
    const r = await fn(...a);
    if (r.kind === 'gone' || r.kind === 'stale') setToast('gone');
    return r;
  };
  return (
    <CashDialogShell token="cash-dlg-2" testId="cash-dlg-2" no="②" title={t('cashDaily.b2.title')} total={tileTopAmount(day.figures.topTotal)} size="l"
      mini={<CashMiniFormula figures={day.calcFigures} testId="cash-dlg-2-mini" />}
      footerStatus={<span className="text-[13px] font-semibold text-emerald-700 dark:text-emerald-300" data-testid="cash-dlg-2-saved">{t('cashDaily.dlg.autoSave2')}</span>}
      backdropCloses={dialogBackdropCloses(formDirty || linesDirty)} onClose={requestClose}
      alert={confirm && (
        <div role="alertdialog" aria-label={t('cashDaily.dlg.unsaved')} data-testid="cash-dlg-2-unsaved"
          className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-amber-300 bg-amber-50 px-4 py-2.5 dark:border-amber-800 dark:bg-amber-950/40">
          <b className="text-sm text-amber-900 dark:text-amber-100">{t('cashDaily.dlg.unsaved')}</b>
          <span className="flex-1" />
          <button type="button" autoFocus onClick={() => setConfirm(null)} data-testid="cash-dlg-2-unsaved-back"
            className="h-10 rounded-lg bg-blue-600 px-4 text-sm font-bold text-white hover:bg-blue-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600">{t('cashDaily.dlg.unsavedBack')}</button>
          <button type="button" onClick={discard} data-testid="cash-dlg-2-unsaved-discard"
            className="h-10 rounded-lg border border-red-300 bg-surface-card px-4 text-sm font-bold text-red-700 hover:bg-red-50 dark:border-red-800 dark:text-red-300 dark:hover:bg-red-950/40">{t('cashDaily.dlg.unsavedDiscard')}</button>
        </div>
      )}>
      <div className="flex flex-col gap-3">
        <CashNotices notices={day.notices} onDismiss={day.dismissNotice} />
        {day.writeRetired && (
          <p data-no-jump="initial" role="alert" data-testid="cash-dlg-retired" className="rounded-xl bg-red-50 px-3.5 py-3 text-sm font-semibold text-red-800 dark:bg-red-950/40 dark:text-red-200">{t('cashDaily.writeRetired')}</p>
        )}
        {adding
          ? (
            <div ref={formRef} data-dialog-autofocus className="overflow-hidden rounded-xl border-2 border-blue-600">
              <ReplenishRecordForm key={adding} initialKind={adding} onRecord={watch(day.recordTop)} disabled={disabled}
                onCancel={() => { setConfirm(null); setAdding(null); }} onDirtyChange={setFormDirty}
                onDone={() => { setConfirm(null); setAdding(null); setToast(closed ? 'recordedPostClose' : 'recorded'); }} />
            </div>
          )
          : (
            <div ref={kindsRef} className="flex flex-wrap gap-2">
              {KINDS.map(k => (
                <button key={k} type="button" disabled={disabled} onClick={() => { setToast(null); setAdding(k); }} data-testid={`cash-rec-open-${k}`}
                  className="h-10 rounded-lg border border-line bg-surface-card px-4 text-sm font-bold text-content hover:bg-surface-alt disabled:cursor-not-allowed disabled:opacity-50">
                  {t(`cashDaily.b2rec.kind.${k}` as TranslationKey)}
                </button>
              ))}
            </div>
          )}
        <ReservedSlot heightClass="h-5">{toast && (
          <p data-no-jump="reserved" role="status" data-testid={`cash-top-toast-${toast}`}
            className={`text-xs font-semibold ${toast === 'gone' ? 'text-amber-800 dark:text-amber-200' : 'text-emerald-700 dark:text-emerald-300'}`}>
            {t(TOAST[toast])}
          </p>
        )}</ReservedSlot>
        <div className="grid gap-4 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <div className="flex min-w-0 flex-col rounded-xl border border-line">
            <div className="flex flex-col gap-1 px-3 py-2" data-testid="cash-top-entries">
              <div className="flex flex-wrap items-baseline gap-2">
                <b className="text-[15px] text-content">{t('cashDaily.b2rec.listTitle')}</b>
                <span className="text-[11px] text-content-tertiary">{t('cashDaily.b2rec.listHint')}</span>
              </div>
              <ReplenishEntries rows={day.topRows} cancelled={day.topCancelled} disabled={disabled}
                onEditLine={watch(day.editTopLine)} onDeleteLine={watch(day.deleteTopLine)} onRestoreLine={watch(day.restoreTopLine)}
                onDelete={watch(day.deleteTopEntry)} onRestore={watch(day.restoreTopEntry)} onDone={a => setToast(a)} onDirtyChange={setLinesDirty} />
            </div>
            <div className="border-t border-line px-3 py-1.5">
              <button type="button" onClick={() => setShowChanges(v => !v)} aria-expanded={showChanges} data-testid="cash-top-changes-toggle"
                className="text-xs font-semibold text-blue-700 underline-offset-2 hover:underline dark:text-blue-300">
                {t(showChanges ? 'cashDaily.b2d.changesHide' : 'cashDaily.b2d.changesShow', { count: changes.length })}
              </button>
            </div>
            {showChanges && (
              <ReplenishChanges changes={changes} rows={day.topRows} disabled={disabled}
                onUndo={watch(day.undoTopChange)} onDone={() => setToast('undone')} />
            )}
          </div>
          <div className="min-w-0 self-start rounded-xl border border-line">
            <ReplenishGrid today={day.topToday} />
          </div>
        </div>
      </div>
    </CashDialogShell>
  );
}
