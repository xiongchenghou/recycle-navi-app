import { useState } from 'react';
import { useI18n } from '../../i18n/useI18n';
import ReservedSlot from '../ui/ReservedSlot';
import type { CounterCompanyCheckCue } from '../../api/counter';

type Result = 'ok' | 'failed';

/**
 * 客が OCR で「会社名が違う」を押した受付の札（琥珀・大王 2026-10-18 草稿 v2）。署名到着の札と同じ列に積む。
 * 直して戻すか、このままで戻すか。🔴 勝手に消えない・焦点を奪わない（入力欄に autoFocus を付けない）。
 */
export function CompanyDisputedCard({ cue, onResolve }: {
  cue: CounterCompanyCheckCue;
  onResolve: (name?: string) => Promise<Result>;
}) {
  const { t } = useI18n();
  const current = cue.name?.trim() ?? '';
  const [draft, setDraft] = useState(current);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const send = async (name?: string) => {
    setBusy(true); setFailed(false);
    const r = await onResolve(name);
    setBusy(false);
    if (r === 'failed') setFailed(true);
  };
  const next = draft.trim();
  return (
    <div className="rounded-xl border-2 border-amber-500 bg-surface-card p-3 shadow-lg dark:border-amber-400"
      data-testid="company-cue-disputed" data-session-id={cue.sessionId}>
      <p className="flex items-start gap-2 font-bold text-content">
        <span aria-hidden="true" className="grid h-6 w-6 flex-none place-items-center rounded-full bg-amber-500 text-sm text-white">!</span>
        <span className="min-w-0 break-words">{t('counterCompanyPc.disputed.title', { no: cue.plateNo ?? '—' })}</span>
      </p>
      <p className="mt-1 text-sm text-content-secondary">{t('counterCompanyPc.disputed.body')}</p>
      <label className="mt-2 block text-xs text-content-secondary">
        {t('counterCompanyPc.current')}
        <input value={draft} onChange={(e) => setDraft(e.target.value)} disabled={busy}
          className="mt-0.5 w-full rounded-lg border border-line bg-surface-card px-2 py-1.5 text-base text-content max-md:min-h-touch"
          data-testid="company-cue-disputed-input" />
      </label>
      <ReservedSlot heightClass="h-4" className="mt-1">
        {failed && <p role="alert" data-no-jump="reserved" className="text-xs font-bold text-red-600 dark:text-red-400">{t('counterCompanyPc.failed')}</p>}
      </ReservedSlot>
      <div className="mt-2 flex flex-col gap-1.5">
        <button type="button" disabled={busy || !next || next === current} onClick={() => void send(next)}
          className="rounded-lg bg-[#0071e3] px-3 py-1.5 text-sm font-bold text-white hover:bg-[#0062c4] disabled:opacity-40 max-md:min-h-touch"
          data-testid="company-cue-fix">{t('counterCompanyPc.fixAndReturn')}</button>
        <button type="button" disabled={busy} onClick={() => void send()}
          className="rounded-lg border border-line px-3 py-1.5 text-sm text-content hover:bg-surface-hover disabled:opacity-40 max-md:min-h-touch"
          data-testid="company-cue-ok">{t('counterCompanyPc.okAsIs')}</button>
      </div>
    </div>
  );
}

/** 客が自分で会社名を直した（顧客マスタは直り済み）の札（青）。知らせだけ ——「閉じる」1 つ */
export function CompanyEditedCard({ cue, onClose }: {
  cue: CounterCompanyCheckCue;
  onClose: () => Promise<Result>;
}) {
  const { t } = useI18n();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  return (
    <div className="rounded-xl border-2 border-blue-600 bg-surface-card p-3 shadow-lg dark:border-blue-400"
      data-testid="company-cue-edited" data-session-id={cue.sessionId}>
      <p className="flex items-start gap-2 font-bold text-content">
        <span aria-hidden="true" className="grid h-6 w-6 flex-none place-items-center rounded-full bg-blue-600 text-sm text-white">✎</span>
        <span className="min-w-0 break-words">{t('counterCompanyPc.edited.title', { no: cue.plateNo ?? '—' })}</span>
      </p>
      <p className="mt-1 break-words text-sm text-content" data-testid="company-cue-edited-names">
        <s className="text-content-tertiary">{cue.oldName}</s>
        <span aria-hidden="true" className="mx-1.5 text-content-tertiary">→</span>
        <b>{cue.name}</b>
      </p>
      <p className="mt-0.5 text-xs text-content-secondary">{t('counterCompanyPc.edited.formerKept')}</p>
      <ReservedSlot heightClass="h-4" className="mt-1">
        {failed && <p role="alert" data-no-jump="reserved" className="text-xs font-bold text-red-600 dark:text-red-400">{t('counterCompanyPc.failed')}</p>}
      </ReservedSlot>
      <div className="mt-2 flex justify-end">
        <button type="button" disabled={busy}
          onClick={async () => { setBusy(true); setFailed(false); const r = await onClose(); setBusy(false); if (r === 'failed') setFailed(true); }}
          className="rounded-lg border border-line px-3 py-1.5 text-sm text-content hover:bg-surface-hover disabled:opacity-40 max-md:min-h-touch"
          data-testid="company-cue-close">{t('counterCompanyPc.close')}</button>
      </div>
    </div>
  );
}
