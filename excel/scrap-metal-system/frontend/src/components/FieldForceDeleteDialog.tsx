import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n/useI18n';
import PlateCard from './PlateCard';
import { useAuthStore } from '../stores/useAuthStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { fieldDeviceKeyFor, forceEndFieldWork } from '../utils/fieldForceEnd';

/**
 * 管理者の「外場来場を強制削除」確認框（D 草稿 field-force-delete-v2・大王 2026-10-12）。
 * 理由は求めない。「やめる」／Esc は何も変えない。伝票になっている作業は後端が拒否し、橙の「削除できません」を出す。
 * 成功したら標签は「外場で削除」へ変わる（入力した内容はそのまま）。
 */
export default function FieldForceDeleteDialog({ tabId, onClose }: { tabId: string; onClose: () => void }) {
  const { t } = useI18n();
  const tab = useSlipTabStore((s) => s.tabs.find((x) => x.id === tabId));
  const actor = useAuthStore((s) => s.operatorId);
  const [phase, setPhase] = useState<'confirm' | 'busy' | 'hasSlip' | 'failed'>('confirm');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && phase !== 'busy') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, phase]);

  if (!tab?.fieldWork) return null;
  const field = tab.fieldWork;
  const received = new Date(tab.createdAt).toLocaleString('ja-JP', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

  const confirm = async () => {
    const device = fieldDeviceKeyFor(actor, field.shiftId);
    if (!device) { setPhase('failed'); return; }
    setPhase('busy');
    const outcome = await forceEndFieldWork(device, field.workId);
    if (outcome === 'ended') {
      useSlipTabStore.getState().markFieldWorkDiscarded(tabId, Date.now());
      onClose();
    } else setPhase(outcome);
  };

  const rejected = phase === 'hasSlip' || phase === 'failed';
  return createPortal(
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 p-4" role="presentation">
      <div role="dialog" aria-modal="true" aria-label={t(rejected ? 'fieldForce.rejectedTitle' : 'fieldForce.title')}
        data-testid="field-force-dialog" data-phase={phase}
        className={`w-[520px] max-w-full rounded-xl bg-surface-card p-5 shadow-2xl border-t-4 ${rejected ? 'border-orange-500' : 'border-red-600'}`}>
        <h2 className="text-lg font-bold text-content">{t(rejected ? 'fieldForce.rejectedTitle' : 'fieldForce.title')}</h2>
        {!rejected ? (
          <>
            <div className="mt-3 flex items-center gap-3">
              <PlateCard compact region={tab.pendingPlateRegion ?? ''} plateClass={tab.pendingPlateClass ?? ''} plateKana={tab.pendingPlateKana ?? ''} plateNo={tab.plateNo} />
              <div className="min-w-0 text-sm text-content-secondary">
                <p className="font-bold text-content">{t('fieldForce.vehicle', { plate: tab.plateNo })}{tab.customerName ? ` ${tab.customerName}` : ''}</p>
                <p>{t('fieldForce.received', { time: received })}</p>
              </div>
            </div>
            <p className="mt-3 rounded-lg bg-red-50 p-2 text-sm font-bold text-red-700 dark:bg-red-950 dark:text-red-300">⚠ {t('fieldForce.warn')}</p>
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" autoFocus onClick={onClose} disabled={phase === 'busy'}
                className="rounded-lg px-4 py-2 text-sm text-content-secondary hover:bg-surface-hover">{t('fieldForce.cancel')}</button>
              <button type="button" data-testid="field-force-confirm" onClick={confirm} disabled={phase === 'busy'}
                className="rounded-lg bg-red-600 px-4 py-2 text-sm font-bold text-white hover:bg-red-700 disabled:opacity-60">{t('fieldForce.confirm')}</button>
            </div>
          </>
        ) : (
          <>
            <p className="mt-3 text-sm text-content">{t(phase === 'hasSlip' ? 'fieldForce.rejectedBody' : 'fieldForce.failedBody')}</p>
            <div className="mt-4 flex justify-end">
              <button type="button" autoFocus onClick={onClose}
                className="rounded-lg bg-surface-hover px-4 py-2 text-sm font-bold text-content">{t('fieldForce.close')}</button>
            </div>
          </>
        )}
      </div>
    </div>,
    document.body,
  );
}
