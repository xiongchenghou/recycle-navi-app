import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../../i18n/useI18n';
import { useAuthStore } from '../../stores/useAuthStore';
import type { SlipTabState } from '../../types';
import { fieldDeviceKeyFor } from '../../utils/fieldForceEnd';
import { officeCloseFieldWork, type OfficeCloseOutcome } from '../../utils/fieldParked';

/**
 * 外場へ戻したままの札を閉じるときの一問（大王 2026-10-24 問答卡「关时问一句」）。
 * ①「外場へ戻したまま閉じる」→ onKeep（閉じるのは呼び手・この PC が覚えて、外場が送り直したらもう一度開く）
 * ②「この来場を終わらせる」→ 後端 office-close → 成功したら onEnded（呼び手が札を閉じる）
 * 「やめる」／Esc は何も変えない。断られた理由は釦の上の決まった枠へ出す（釦を動かさない・裁定 111）。
 *
 * mode='open' は戻していない普通の外場の札（大王問答卡「关闭时问一句」・裁定 145〔仮番〕）:
 * 「この来場を終わらせる」を先頭・既定（おすすめ）にし、「来場を残して閉じる」は今までどおり閉じるだけ。
 * 終わらせられなかった（伝票付き・通信失敗）ときは閉じるのを止めない —— onRefused で理由を伝えて呼び手が閉じる。
 */
export default function FieldReturnCloseDialog({ tab, mode = 'returned', onCancel, onKeep, onEnded, onRefused }: {
  tab: SlipTabState;
  mode?: 'returned' | 'open';
  onCancel: () => void;
  onKeep: () => void;
  onEnded: () => void;
  onRefused?: (outcome: Exclude<OfficeCloseOutcome, 'ended'>) => void;
}) {
  const { t } = useI18n();
  const actor = useAuthStore((s) => s.operatorId);
  const [phase, setPhase] = useState<'ask' | 'busy' | Exclude<OfficeCloseOutcome, 'ended'>>('ask');

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && phase !== 'busy') onCancel(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel, phase]);

  const open = mode === 'open';
  const field = tab.fieldWork;
  if (!field) return null;

  const end = async () => {
    const device = fieldDeviceKeyFor(actor, field.shiftId);
    if (device) setPhase('busy');
    // 戻した札の口は open を付けない＝後端が開いた戻しを確かめる（送り直しを見ずに終わらせない）
    const outcome = !device ? 'failed' : open ? await officeCloseFieldWork(device, field.workId, undefined, true) : await officeCloseFieldWork(device, field.workId);
    if (outcome === 'ended') onEnded();
    else if (open) onRefused?.(outcome);
    else setPhase(outcome);
  };
  const k = open ? 'fieldTabClose' : 'fieldReturnClose';
  const busy = phase === 'busy';
  const message = phase === 'hasSlip' || phase === 'notReturned' || phase === 'failed' ? t(`fieldReturnClose.${phase}`) : '';
  const keepButton = (
    <button key="keep" type="button" autoFocus={!open} data-testid="field-return-close-keep" onClick={onKeep} disabled={busy}
      className="rounded-lg border border-line px-4 py-3 text-left hover:bg-surface-hover disabled:opacity-60">
      <span className="block font-bold text-content">{t(`${k}.keep`)}</span>
      <span className="block text-sm text-content-secondary">{t(`${k}.keepHint`)}</span>
    </button>
  );
  const endButton = (
    <button key="end" type="button" autoFocus={open} data-testid="field-return-close-end" onClick={() => void end()} disabled={busy || phase === 'hasSlip' || phase === 'notReturned'}
      className="rounded-lg border border-red-300 px-4 py-3 text-left hover:bg-red-50 disabled:opacity-60 dark:border-red-800 dark:hover:bg-red-950">
      <span className="block font-bold text-red-700 dark:text-red-300">{t(`${k}.end`)}</span>
      <span className="block text-sm text-content-secondary">{t(`${k}.endHint`)}</span>
    </button>
  );

  return createPortal(
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-black/40 p-4" role="presentation">
      <div role="dialog" aria-modal="true" aria-label={t(`${k}.title`, { plate: tab.plateNo })}
        data-testid="field-return-close-dialog" data-phase={phase} data-mode={mode}
        className="w-[560px] max-w-full rounded-xl border-t-4 border-orange-500 bg-surface-card p-5 shadow-2xl">
        <h2 className="text-lg font-bold text-content">{t(`${k}.title`, { plate: tab.plateNo })}</h2>
        <p className="mt-1 text-sm text-content-secondary">{t(`${k}.body`)}</p>
        <div className="mt-4 grid gap-2">
          {open ? [endButton, keepButton] : [keepButton, endButton]}
        </div>
        {/* 断られた理由の枠は最初から高さを取っておく（出ても釦を押し下げない） */}
        <p role="status" data-testid="field-return-close-message" className="mt-3 min-h-[2.5rem] text-sm font-bold text-orange-700 dark:text-orange-300">{message}</p>
        <div className="mt-2 flex justify-end">
          <button type="button" onClick={onCancel} disabled={busy}
            className="rounded-lg px-4 py-2 text-sm text-content-secondary hover:bg-surface-hover">{t('fieldReturnClose.cancel')}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
