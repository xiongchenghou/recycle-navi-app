import { useState } from 'react';
import type { TaxMaterialUnconfirmedReminder } from '../../hooks/useTaxMaterialUnconfirmed';
import { useI18n } from '../../i18n/useI18n';
import TaxMaterialUnconfirmedDialog from './TaxMaterialUnconfirmedDialog';

const ROW = 'w-full text-left bg-surface-card rounded-xl shadow-sm border p-4 flex flex-wrap items-center gap-x-4 gap-y-1';

/** ダッシュボードの提醒行（裁定 207）。0 件の日は出さない。開単には何も影響しない */
export default function TaxMaterialReminderRow({ reminder }: { reminder: TaxMaterialUnconfirmedReminder }) {
  const { t } = useI18n();
  const [dialogOpen, setDialogOpen] = useState(false);

  if (reminder.state === 'hidden') return null;

  if (reminder.state === 'failed') {
    return (
      <div className={`${ROW} border-line`} data-testid="tax-material-reminder">
        <span className="system-note text-sm text-content-secondary">{t('taxMaterial.reminder.failed')}</span>
        <button type="button" onClick={() => void reminder.reload()} className="system-action ml-auto min-h-[44px] shrink-0 rounded-lg border border-line px-3 text-xs font-medium text-content hover:bg-surface-hover">
          {t('common.retry')}
        </button>
      </div>
    );
  }

  if (reminder.state === 'allDone') {
    return (
      <div className={`${ROW} border-line`} data-testid="tax-material-reminder">
        <span className="system-note text-sm text-content-secondary">{t('taxMaterial.reminder.allDone')}</span>
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => setDialogOpen(true)}
        data-testid="tax-material-reminder"
        className={`system-action ${ROW} border-amber-500/30 hover:shadow-md transition-shadow`}
      >
        <span className="system-section-title text-sm font-bold accent-amber">
          {t('taxMaterial.reminder.title', { count: reminder.count ?? 0 })}
        </span>
        <span className="system-note text-xs text-content-secondary">{t('taxMaterial.reminder.body')}</span>
        <span className="system-caption ml-auto shrink-0 text-xs accent-amber">{t('taxMaterial.reminder.open')} →</span>
      </button>
      {dialogOpen && (
        <TaxMaterialUnconfirmedDialog
          onClose={(changed) => {
            setDialogOpen(false);
            if (changed) void reminder.reload();
          }}
        />
      )}
    </>
  );
}
