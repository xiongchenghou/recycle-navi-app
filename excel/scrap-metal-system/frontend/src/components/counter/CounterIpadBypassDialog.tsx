import { useState } from 'react';
import { Button, Modal } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import {
  IPAD_BYPASS_REASONS,
  ipadBypassProblem,
  type IpadBypassReason,
} from '../../utils/counterIpadBypass';

/**
 * 「iPad が使えないので署名なしで進める」（買取・総司令 2026-10-06）。理由は必須、「その他」は備考も必須（200 字まで）。
 *
 * <p>🔴 押しても金額・税・署名の保存は変わらない。法定台帳は署名・提示が無いので「要対応」のまま出る —— それを
 * <b>押す前に</b>小さく言う（法定の「提示済み」にはならない）。受付が無い伝票では記録は伝票の監査ログだけに残る。</p>
 */
export default function CounterIpadBypassDialog({ variant, onSubmit, onClose }: {
  /** `session`＝受付条から（受付に印を押して畳む）／`slip`＝受付が無い伝票（監査ログだけ） */
  variant: 'session' | 'slip';
  onSubmit: (reason: IpadBypassReason, note: string) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState<IpadBypassReason | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const problem = ipadBypassProblem(reason, note);

  const submit = async () => {
    if (busy || problem != null || reason == null) return;
    setBusy(true);
    try {
      await onSubmit(reason, note.trim());
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={t('counterIpad.title')} onClose={onClose} maxWidth="max-w-lg" closeLabel={t('counterIpad.close')}>
      <div className="space-y-3 p-4" data-testid="counter-ipad-bypass">
        <fieldset className="space-y-1">
          <legend className="text-sm font-bold text-content-secondary">{t('counterIpad.reason')}</legend>
          {IPAD_BYPASS_REASONS.map((r) => (
            <label key={r} className="flex min-h-10 max-md:min-h-touch cursor-pointer items-center gap-2 text-sm">
              <input type="radio" name="counter-ipad-reason" checked={reason === r} onChange={() => setReason(r)} />
              {t(`counterIpad.reason.${r}`)}
            </label>
          ))}
        </fieldset>
        <label className="block text-sm">
          <span className="font-bold text-content-secondary">{t('counterIpad.note')}</span>
          <textarea
            className="mt-1 w-full rounded-lg border border-line bg-transparent p-2"
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t('counterIpad.notePlaceholder')}
            data-testid="counter-ipad-note"
          />
        </label>
        {problem === 'noteRequired' || problem === 'noteTooLong' ? (
          <p className="text-sm text-red-600" role="alert">{t(`counterIpad.problem.${problem}`)}</p>
        ) : null}
        <p className="rounded-md border-l-4 border-amber-500 bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-900/20 dark:text-amber-200"
           data-testid="counter-ipad-legal">
          {t('counterIpad.legal')}
        </p>
        <p className="text-xs text-content-secondary" data-testid="counter-ipad-audit">
          {t(variant === 'session' ? 'counterIpad.auditSession' : 'counterIpad.auditSlip')}
        </p>
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>{t('counterIpad.close')}</Button>
          <Button onClick={() => void submit()} disabled={busy || problem != null} data-testid="counter-ipad-record">
            {t('counterIpad.record')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
