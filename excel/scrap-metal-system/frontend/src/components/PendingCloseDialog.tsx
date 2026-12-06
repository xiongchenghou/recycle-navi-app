import Modal from './ui/Modal';
import { useI18n } from '../i18n/useI18n';
import type { SlipTabState } from '../types';
import { pendingKindKey } from '../utils/pendingConfirm';

/** 未処理の確認が残った標签を閉じようとしたときの注意（Q-20261008-10）。Esc・外側は「戻る」側（閉じてしまわない） */
export default function PendingCloseDialog({ tabs, onBack, onCloseAnyway }: {
  tabs: readonly SlipTabState[]; onBack: () => void; onCloseAnyway: () => void;
}) {
  const { t } = useI18n();
  const what = tabs.map(tab => `${[tab.plateNo, tab.customerName].filter(Boolean).join(' ') || '—'}：${t(pendingKindKey(tab.pendingConfirm!))}`).join(' / ');
  return (
    <Modal title={t('ui.tab.pending.closeTitle')} ariaLabel={t('ui.tab.pending.closeTitle')} maxWidth="max-w-md" onClose={onBack}>
      <div className="space-y-4 p-4 md:p-5" data-testid="pending-close-dialog">
        <p className="text-sm text-content">{t('ui.tab.pending.closeBody', { what })}</p>
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCloseAnyway} className="min-h-[44px] rounded-lg border border-line px-4 text-sm font-semibold text-content">
            {t('ui.tab.pending.closeAnyway')}
          </button>
          <button type="button" autoFocus onClick={onBack} className="min-h-[44px] rounded-lg bg-blue-600 px-4 text-sm font-bold text-white">
            {t('ui.tab.pending.closeBack')}
          </button>
        </div>
      </div>
    </Modal>
  );
}
