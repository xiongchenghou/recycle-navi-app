import { useState, type ReactNode } from 'react';
import { useI18n } from '../i18n/useI18n';
import { Button, Modal } from './ui';
import LedgerCancelReasonField from './LedgerCancelReasonField';
import { checkLedgerCancelReason } from '../utils/ledgerCancelReason';

/** 出納帳から外す確認（理由必須）。理由が正しいときだけ確定できる。確定はトリム済みの理由で呼ぶ */
export default function LedgerCancelReasonDialog({ title, summary, confirmText, busy = false, onConfirm, onCancel }: {
  title: string;
  summary: ReactNode;
  confirmText: string;
  busy?: boolean;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const check = checkLedgerCancelReason(reason);
  return (
    <Modal title={title} ariaLabel={title} onClose={() => { if (!busy) onCancel(); }} maxWidth="max-w-md">
      <div className="space-y-4 p-4">
        <div className="text-sm leading-relaxed text-content-secondary" data-testid="ledger-cancel-summary">{summary}</div>
        <LedgerCancelReasonField value={reason} onChange={setReason} disabled={busy} autoFocus />
        <div className="flex gap-2 justify-end">
          <Button variant="secondary" className="min-h-12" disabled={busy} onClick={onCancel}>{t('ledgerCancel.back')}</Button>
          <Button variant="danger" className="min-h-12" disabled={busy || !check.ok}
            onClick={() => { if (check.ok) onConfirm(check.value); }} data-testid="ledger-cancel-confirm">
            {confirmText}
          </Button>
        </div>
      </div>
    </Modal>
  );
}
