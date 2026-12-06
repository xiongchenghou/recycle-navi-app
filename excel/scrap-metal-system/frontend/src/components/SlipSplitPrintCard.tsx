import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { toast } from 'sonner';
import { useI18n } from '../i18n/useI18n';
import { useLayer } from '../hooks/useLayer';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { forcePrintDeadEnd, forcePrintNeedsInput } from '../utils/forcePrint';
import { isTopLayer } from '../utils/layerStack';
import { splitGroupOf, splitReturnBlock, splitReturnVoidNos } from '../utils/slipSplit';
import { readSplitReturnImpact, runSplitDetach, runSplitReturn } from '../utils/slipSplitReturn';
import { getApiErrorMessage } from '../api/client';
import { splitDetachTargets, splitForceSteps, splitPrintPlan, splitReturnTargets } from '../utils/slipSplitTurn';
import { ForcePrintButton } from './ForcePrintButton';

const LAYER = 'slip-split-print-card';

/**
 * 拆単 B2 の印刷の札（裁定 194〔仮番〕・D 草稿 Lj99Wc の E2）。署名がまだの人が居るのに印刷を押したときだけ出る。
 * 浮き層なので画面を押し下げない（111）。出口は 待つ／元へ戻す／切り離す／強制印刷（92）。
 */
export function SlipSplitPrintCard({ tabId, onClose }: { tabId: string; onClose: () => void }) {
  const { t } = useI18n();
  const tabs = useSlipTabStore(s => s.tabs);
  const group = useMemo(() => splitGroupOf(tabs, tabId), [tabs, tabId]);
  const plan = useMemo(() => splitPrintPlan(group, tabs, tabId), [group, tabs, tabId]);
  const [busy, setBusy] = useState(false);
  const open = !!group && plan.kind === 'wait';
  useLayer(LAYER, open);
  useEffect(() => {
    // 札を開いている間に署名が届いた・タブが変わった: もう聞くことが無い
    if (!open && !busy) onClose();
  }, [open, busy, onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && isTopLayer(LAYER) && !busy) onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [busy, onClose]);
  if (!group || plan.kind !== 'wait') return null;

  const n = plan.waiting.map(m => m.no).join('、');
  const m = plan.ready.map(x => x.no).join('、');
  const origin = tabs.find(x => x.id === group.originId);
  const returnIds = splitReturnTargets(group, plan);
  const returnBlock = returnIds.map(id => tabs.find(x => x.id === id)).reduce<ReturnType<typeof splitReturnBlock>>(
    (found, child) => found ?? (child && origin ? splitReturnBlock(child, origin) : 'printed'), null);
  const returnVoidNos = returnIds.flatMap(id => { const c = tabs.find(x => x.id === id); return c ? splitReturnVoidNos(c) : []; });
  const needsInput = plan.waiting.some(x => forcePrintNeedsInput(tabs.find(y => y.id === x.tabId)));
  // 強制でも保存の門が断る枚が混ざるなら、押しても途中で止まるので出さない（裁定 92 の続き）
  const forceDeadEnd = splitForceSteps(plan).some(step => {
    const member = tabs.find(y => y.id === step.tabId);
    return !!member && forcePrintDeadEnd(member) != null;
  });

  const goReturn = async () => {
    setBusy(true);
    try {
      for (const id of returnIds) {
        const read = await readSplitReturnImpact(id, group.originId);
        if (!await runSplitReturn(id, group.originId, read.child, read.origin, read.bound)) { toast.error(t('slip.split.return.failed'), { duration: 10000 }); return; }
      }
      toast.success(t('slip.split.return.done', { n }));
      onClose();
    } catch (e) {
      toast.error(getApiErrorMessage(e, t('slip.split.return.failed')), { duration: 10000 });
    } finally {
      setBusy(false);
    }
  };
  const goDetach = async () => {
    const steps = plan.ready.map(x => ({ tabId: x.tabId, forced: false }));
    setBusy(true);
    try {
      const { ipadNotClosed } = await runSplitDetach(splitDetachTargets(group, plan));
      // 切り離しは済んだ。iPad の受付が残ったかもしれないなら黙らない（印刷は止めない）
      if (ipadNotClosed > 0) toast.warning(t('slip.split.print.ipadNotClosed'), { duration: 10000 });
      useSlipTabStore.getState().setSplitPrintChain(steps);
      onClose();
    } catch (e) {
      // 札は開いたまま・釦は戻る（待つ／戻す／強制印刷／Esc が効く）
      toast.error(getApiErrorMessage(e, t('slip.split.print.detachFailed')), { duration: 10000 });
    } finally {
      setBusy(false);
    }
  };
  const goForce = () => {
    useSlipTabStore.getState().setSplitPrintChain(splitForceSteps(plan));
    onClose();
  };

  return createPortal(
    <div role="dialog" aria-modal="false" aria-label={t('slip.split.print.title', { n })} data-testid="slip-split-print-card"
      className="fixed right-4 top-20 z-[70] w-[490px] max-w-[calc(100vw-32px)] rounded-2xl border border-line bg-surface-card p-5 text-[15px] text-content shadow-xl">
      <h2 className="text-[18px] font-bold">{t('slip.split.print.title', { n })}</h2>
      <p className="mt-2">{t('slip.split.print.body', { slips: group.slips, n })}</p>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[14px]">
        <dt className="font-semibold">{t('slip.split.print.return', { n })}</dt>
        <dd className="text-content-secondary" data-testid="slip-split-print-return-line">
          {returnBlock
            ? t(returnBlock === 'printed' ? 'slip.split.band.printedHint' : returnBlock === 'originSaved' ? 'slip.split.band.originSavedHint' : 'slip.split.band.savedHint')
            : t('slip.split.print.lineReturn')}
          {!returnBlock && returnVoidNos.length > 0 && <span data-testid="slip-split-print-return-voids">{t('slip.split.print.lineReturnVoid', { nos: returnVoidNos.join('、') })}</span>}
        </dd>
        <dt className="font-semibold">{t('slip.split.print.detach', { m })}</dt>
        <dd className="text-content-secondary">{t('slip.split.print.lineDetach', { n, m })}</dd>
        {!forceDeadEnd && <dt className="font-semibold">{t('slip.forcePrint.button')}</dt>}
        {!forceDeadEnd && (
          <dd className="text-content-secondary">
            {needsInput ? t('slip.forcePrint.needsInputShort') : t('slip.split.print.lineForce', { slips: group.slips, n })}
          </dd>
        )}
      </dl>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {!forceDeadEnd && <ForcePrintButton variant="dialog" disabled={busy} needsInput={needsInput} onConfirm={goForce} />}
        <span className="flex-1" />
        <button type="button" autoFocus disabled={busy} data-testid="slip-split-print-wait" onClick={onClose}
          className="h-10 rounded-lg border border-line px-4 font-semibold">{t('slip.split.print.wait')}</button>
        <button type="button" disabled={busy || returnIds.length === 0 || !!returnBlock} data-testid="slip-split-print-return" onClick={() => void goReturn()}
          className="h-10 rounded-lg border border-line px-4 font-semibold disabled:opacity-40">{t('slip.split.print.return', { n })}</button>
        <button type="button" disabled={busy} data-testid="slip-split-print-detach" onClick={() => void goDetach()}
          className="h-10 rounded-lg bg-[#0071e3] px-4 font-semibold text-white disabled:opacity-40">{t('slip.split.print.detach', { m })}</button>
      </div>
    </div>,
    document.body,
  );
}
