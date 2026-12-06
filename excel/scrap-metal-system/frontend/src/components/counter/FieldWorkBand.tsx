import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useI18n } from '../../i18n/useI18n';
import { useSlipTabStore } from '../../stores/useSlipTabStore';
import type { SlipTabState } from '../../types';
import { canReturnToField, fieldBandFaceOf, fieldBandOffersReturn, fieldClock, fieldForcedMarkUnsent } from '../../utils/fieldLaunch';
import { cancelTabReturn, returnTabToField, type FieldReturnOutcome } from '../../utils/fieldLaunchActions';
import { useFieldReturnStuck } from '../../hooks/useFieldReturnStuck';
import { isTopLayer } from '../../utils/layerStack';
import FieldDialogLayer from './FieldDialogLayer';
import FieldReturnForcePrint from './FieldReturnForcePrint';
import FieldCallNo from '../FieldCallNo';

/**
 * 開単の表単カードの最上段に横に通す「外場」の細い線（D 草稿 A・大王 10-22 問答卡 https://claude.ai/artifact/LqoxEeEmYwWwQLEvbytwoJ ）。
 * 10-18 の帯（D 草稿 v1 https://claude.ai/artifact/DkVnD9g8TDCJAhgsieXgdR ）は車両の組の中にあって左の列を約 100px 押し上げ、
 * 顧客名・OCR が車号と揃わなくなった（大王 10-22「把整个UI布局和排版都给破坏了」）。中身と動きは v1 のまま、置き場所と見た目だけ変えた。
 * 印刷済みは戻す釦を出さない（線に乗せると理由が出る・大王 10-22）。
 * 外場メモは見るだけ（伝票に刷らない・備考へ写さない）。「↩ 外場へ戻す」は確認してから。戻してある間は印刷できない（出口は「戻すを取り消す」）。
 * 戻し中に「戻すを取り消す」が届かないときは赤くなり、帯にも「署名なしで強制印刷」を出す（D 草稿 v2 b〜e・大王 10-19）。
 * 姿の判定は utils/fieldLaunch（JSX に条件を埋めない）。
 */
export default function FieldWorkBand({ tab, onForcePrint, onRetryMark, forceDisabled = false, forceNeedsInput = false }: {
  tab: SlipTabState;
  /** 赤い「署名なしで強制印刷」（SlipForm の runFieldForcePrint）。無ければ釦を出さない */
  onForcePrint?: () => void;
  /** 強制印刷の後、伝票の「印刷済み」が届かなかったときの「印刷済みを送り直す」（刷らない・SlipForm の retryFieldForcedMark） */
  onRetryMark?: () => Promise<void> | void;
  forceDisabled?: boolean;
  forceNeedsInput?: boolean;
}) {
  const { t } = useI18n();
  const field = tab.fieldWork;
  const [confirming, setConfirming] = useState(false);
  const [memoOpen, setMemoOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const stuck = useFieldReturnStuck(tab);
  if (!field) return null;
  // 外場（または別の PC の管理者）が消した来場で、この PC が手を入れていたタブ: 同じ場所に赤い帯（D 草稿 v5 ③）。
  // 入力は残す・印刷はできない・出口は「この札を閉じる」だけ（手を入れていないタブは閉じて青い一行・useFieldOrderTabs）
  if (field.discardedAt !== undefined) {
    const who = field.discardedBy ? `（${field.discardedBy}）` : '';
    return (
      <div data-field-band="deleted" className="pointer-events-auto flex min-h-[44px] flex-wrap items-center gap-x-3 gap-y-1 border-b-2 border-l-[6px] border-[#d70015] bg-[#fdecee] px-5 py-1.5 text-[14px] font-bold leading-5 text-[#d70015]">
        <span aria-hidden="true">🔔</span>
        <b className="text-[15px]">{t('field.band.deletedHead')}</b>
        <span className="tabular-nums">{fieldClock(field.discardedAt)}{who}</span>
        <span className="min-w-0 font-medium text-[#8a0010]">{t('field.band.deletedBody')}</span>
        <button type="button" data-field-deleted-close onClick={() => useSlipTabStore.getState().closeTab(tab.id)}
          className="ml-auto h-[32px] shrink-0 whitespace-nowrap rounded-lg border-[1.5px] border-[#d70015] bg-white px-3.5 text-[14px] font-extrabold text-[#d70015]">
          {t('field.band.deletedClose')}
        </button>
      </div>
    );
  }
  const face = fieldBandFaceOf(tab, stuck);
  // 印刷済みの 2 つ（普通・戻し中に強制印刷して伝わった）は同じ灰の帯。戻し中の赤 2 つは別の中身
  const state = face === 'forcedPrinted' ? 'printed' : face;
  const received = fieldClock(tab.createdAt);
  const memo = field.remark?.trim() ? field.remark : null;

  const report = (o: FieldReturnOutcome) => {
    if (o === 'ok') return;
    toast.error(t(o === 'notSubmitted' ? 'field.band.notSubmitted' : o === 'final' ? 'field.band.final' : o === 'noDevice' ? 'field.band.noDevice'
      : o === 'editing' ? 'field.band.editingToast' : 'field.band.failed'));
  };
  const doReturn = async () => {
    setConfirming(false);
    setBusy(true);
    try { report(await returnTabToField(tab.id)); } finally { setBusy(false); }
  };
  const doCancel = async () => {
    setBusy(true);
    try { report(await cancelTabReturn(tab.id)); } finally { setBusy(false); }
  };
  const doRetryMark = async () => {
    setBusy(true);
    try { await onRetryMark?.(); } finally { setBusy(false); }
  };
  const markUnsent = fieldForcedMarkUnsent(tab);

  // 線はカードの端から端まで（SlipForm の data-field-top が余白を打ち消す）。普段は細い 1 行、戻し中・赤は太い色の帯
  const tone = {
    normal: 'min-h-[40px] border-b border-gray-200 bg-[#fffdf3] text-gray-800',
    returned: 'min-h-[44px] border-b border-l-[6px] border-[#e8620c] bg-[#fff1e6] text-[#9a3d00]',
    resent: 'min-h-[40px] border-b border-[#34a853] bg-[#eaf7ee] text-[#14532d]',
    printed: 'min-h-[40px] border-b border-gray-200 bg-gray-100 text-gray-500',
    stuck: 'border-b-2 border-l-[6px] border-[#d70015] bg-[#fdecee] text-[#d70015]',
    forcedPending: 'border-b-2 border-l-[6px] border-[#d70015] bg-[#fdecee] text-[#d70015]',
  }[state];
  const line = `pointer-events-auto px-5 py-1.5 text-[14px] leading-5 ${tone}`;
  // 呼び番号の赤丸は札の中・右端（D 草稿 UF5xw3）。札の高さ 20px の内側に収まるので線の高さは変わらない（裁定 111）
  const chip = (
    <span className="field-band-chip inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md bg-[#ffd60a] px-2 text-[12.5px] font-extrabold leading-5 text-[#4a3b00]">
      {t('field.band.chip')}<FieldCallNo n={field.callNumber} />
    </span>
  );
  const pill = 'inline-flex items-center rounded-full bg-[#d70015] px-2.5 py-0.5 text-[12.5px] font-extrabold text-white';

  if (state === 'stuck' || state === 'forcedPending') {
    const failedAt = field.cancelReturnFailed?.at;
    return (
      <div data-field-band={state} data-field-stuck={stuck ?? undefined} className={line}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {state === 'stuck' ? (
            <>
              <span className={pill}>{t(stuck === 'ended' ? 'field.band.endedPill' : 'field.band.stuckPill')}</span>
              <b>{t('field.band.stuckHead')}</b><span className="tabular-nums font-bold">{fieldClock(field.returnedAt)}</span>
              <div className="ml-auto flex items-center gap-2">
                <button type="button" disabled={busy} onClick={() => void doCancel()}
                  className="h-[34px] rounded-lg border border-current bg-white px-3 text-[13px] font-bold disabled:opacity-40">
                  {t('field.band.retryCancel')}
                </button>
                {onForcePrint && <FieldReturnForcePrint variant="band" onConfirm={onForcePrint} disabled={forceDisabled} needsInput={forceNeedsInput} />}
              </div>
            </>
          ) : (
            <>
              <b>{t('field.band.forcedHead')}</b>
              <span className="tabular-nums font-bold">{fieldClock(field.forcedWhileReturnedAt)}{field.forcedWhileReturnedBy ? `・${field.forcedWhileReturnedBy}` : ''}</span>
              <div className="ml-auto flex items-center gap-2">
                <span className={pill}>{t(markUnsent ? 'field.band.markUnsentPill' : 'field.band.forcedPendingPill')}</span>
                {markUnsent && onRetryMark && (
                  <button type="button" disabled={busy} onClick={() => void doRetryMark()} data-field-retry-mark
                    className="h-[34px] rounded-lg border border-current bg-white px-3 text-[13px] font-bold disabled:opacity-40">
                    {t('field.band.retryMark')}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
        <div data-field-stuck-message className="mt-1 text-[12.5px]">
          {state === 'forcedPending' ? t(markUnsent ? 'field.band.markUnsentBody' : 'field.band.forcedPendingBody')
            : failedAt != null ? t('field.band.stuckFailed', { time: fieldClock(failedAt) }) : t('field.band.stuckNoReach')}
        </div>
      </div>
    );
  }

  if (state === 'returned') {
    // 外場が戻した単を直し始めた: 取り消せない（灰）・理由・出口は外場の再送信か赤い強制印刷（大王 10-22「补录后不能取消」・裁定 92）
    const editing = stuck === 'editing';
    return (
      <div data-field-band={state} className={`${line} flex flex-wrap items-center gap-x-3 gap-y-1 font-bold`}>
        <FieldCallNo n={field.callNumber} className="field-call-no--lg" />
        <b className="text-[15px]">↩ {t('field.band.returned')}</b>
        <span className="tabular-nums">{fieldClock(field.returnedAt)}</span>
        {editing
          ? <span data-field-editing className="min-w-0 font-medium text-[#7a3a10]">{t('field.band.editingHint')}</span>
          : <span className="min-w-0 font-medium text-[#7a3a10]">{t('field.band.returnedSub')}・{t('field.band.returnedHint')}</span>}
        <div className="ml-auto flex shrink-0 items-center gap-2">
          <button type="button" disabled={busy || editing} onClick={() => void doCancel()} title={editing ? t('field.band.editingToast') : undefined}
            className="h-[32px] shrink-0 whitespace-nowrap rounded-lg border-[1.5px] border-[#e8620c] bg-white px-3.5 text-[14px] font-extrabold text-[#e8620c] disabled:opacity-40">
            {t('field.band.cancelReturn')}
          </button>
          {editing && onForcePrint && <FieldReturnForcePrint variant="band" onConfirm={onForcePrint} disabled={forceDisabled} needsInput={forceNeedsInput} />}
        </div>
      </div>
    );
  }

  const head = state === 'resent'
    ? <><b>{t('field.band.resent')}</b><span className="tabular-nums">{fieldClock(field.resentAt)}</span>
        {(field.changesSinceReturn ?? 0) > 0 && <span>・{t('field.band.changes', { count: field.changesSinceReturn ?? 0 })}</span>}</>
    : <><span className="tabular-nums font-bold">{t('field.band.receivedAt', { time: received })}</span>{state === 'printed' && <b>・{t('field.band.printed')}</b>}</>;

  return (
    <div data-field-band={state} title={fieldBandOffersReturn(face) ? undefined : t('field.band.printedNoReturn')}
      className={`${line} flex flex-wrap items-center gap-x-3 gap-y-1`}>
      {chip}
      {head}
      <span className="flex min-w-0 flex-1 basis-[240px] items-center gap-2">
        {memo
          ? <><span className="shrink-0 rounded border border-gray-300 px-1.5 text-[12px] font-bold leading-[18px] text-gray-500">{t('field.band.memoTag')}</span>
              <span data-field-memo className="min-w-0 truncate">{memo}</span>
              <button type="button" onClick={() => setMemoOpen(true)} className="shrink-0 whitespace-nowrap text-[13px] font-bold text-[#0071e3]">{t('field.band.memoAll')}</button>
              <span className="shrink-0 whitespace-nowrap text-[12px] text-gray-500">{t('field.band.notPrinted')}</span></>
          : <span className="truncate text-gray-400">{t('field.band.memoEmpty')}</span>}
      </span>
      {/* 印刷済みは戻せない —— 押せない釦を並べず、線に乗せたときの説明（title）で理由を言う（大王 10-22） */}
      {fieldBandOffersReturn(face) && (
        <button type="button" disabled={busy || !canReturnToField(tab)} onClick={() => setConfirming(true)}
          className="ml-auto h-[30px] shrink-0 whitespace-nowrap rounded-lg border border-gray-300 bg-white px-3 text-[13.5px] font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-40">
          {t('field.band.return')}
        </button>
      )}
      {face === 'forcedPrinted' && (
        <span data-field-forced-printed className="basis-full text-[12px] font-bold text-[#d70015]">
          {field.printedAt != null
            ? t('field.band.forcedNotified', { time: fieldClock(field.printedAt) })
            : t('field.band.forcedFieldEnded')}
        </span>
      )}
      <FieldDialogLayer token={MEMO_LAYER} isOpen={memoOpen && !!memo} onClose={() => setMemoOpen(false)} />
      <FieldDialogLayer token={RETURN_LAYER} isOpen={confirming} onClose={() => setConfirming(false)} />
      {memoOpen && memo && <MemoPopover text={memo} received={received} onClose={() => setMemoOpen(false)} />}
      {confirming && <ReturnConfirm plate={tab.plateNo} onCancel={() => setConfirming(false)} onConfirm={() => void doReturn()} />}
    </div>
  );
}

function MemoPopover({ text, received, onClose }: { text: string; received: string; onClose: () => void }) {
  const { t } = useI18n();
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => { close.current?.focus(); }, []);
  useEscape(MEMO_LAYER, onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" role="dialog" aria-modal="true" aria-label={t('field.band.memo')}>
      <div className="w-[min(480px,92vw)] rounded-xl bg-white p-4 text-gray-900 shadow-xl">
        <div className="flex items-baseline gap-2"><b>{t('field.band.memo')}</b>
          <span className="text-[12px] text-gray-500">{t('field.band.from')} {received} ・ {t('field.band.viewOnly')}</span></div>
        <p data-field-memo-full className="mt-2 whitespace-pre-wrap break-words text-[15px] leading-6">{text}</p>
        <div className="mt-3 text-right">
          <button ref={close} type="button" onClick={onClose} className="rounded-md bg-[#0071e3] px-4 py-1.5 text-[14px] font-bold text-white">{t('field.band.close')}</button>
        </div>
      </div>
    </div>
  );
}

/** 戻す前の確認。既定の焦点は「キャンセル」（Enter で取り消し・誤って戻さない） */
function ReturnConfirm({ plate, onCancel, onConfirm }: { plate: string; onCancel: () => void; onConfirm: () => void }) {
  const { t } = useI18n();
  const cancel = useRef<HTMLButtonElement>(null);
  useEffect(() => { cancel.current?.focus(); }, []);
  useEscape(RETURN_LAYER, onCancel);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" role="dialog" aria-modal="true" aria-labelledby="field-return-title">
      <div className="w-[min(460px,92vw)] rounded-xl bg-white p-5 text-gray-900 shadow-xl">
        <h2 id="field-return-title" className="text-[17px] font-bold">{t('field.band.confirmTitle', { plate })}</h2>
        <p className="mt-2 text-[14px] leading-6 text-gray-700">{t('field.band.confirmBody')}</p>
        <p className="mt-2 rounded-md bg-[#fff1e6] px-3 py-2 text-[13px] font-bold text-[#7a3200]">{t('field.band.confirmPreview')}</p>
        <div className="mt-4 flex justify-end gap-2">
          <button ref={cancel} type="button" onClick={onCancel} className="rounded-md border border-gray-300 bg-white px-4 py-1.5 text-[14px] font-bold">{t('field.band.cancel')}</button>
          <button type="button" data-field-return-confirm onClick={onConfirm} className="rounded-md bg-[#e8620c] px-4 py-1.5 text-[14px] font-bold text-white">{t('field.band.return')}</button>
        </div>
      </div>
    </div>
  );
}

const MEMO_LAYER = 'field:memo';
const RETURN_LAYER = 'field:returnConfirm';

/** Esc で閉じる（開いている間・帳簿で最前面のときだけ —— 上に別の層があればそちらが先） */
function useEscape(layer: string, onEscape: () => void) {
  const ref = useRef(onEscape);
  ref.current = onEscape;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !isTopLayer(layer)) return;
      e.stopPropagation();
      ref.current();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [layer]);
}
