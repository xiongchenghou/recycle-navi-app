import { useId } from 'react';
import { useI18n } from '../i18n/useI18n';
import { checkLedgerCancelReason, LEDGER_CANCEL_REASON_MAX } from '../utils/ledgerCancelReason';

/** 記帳取消の理由欄（必須）。取消の確認を出す 3 つの画面で共用する */
export default function LedgerCancelReasonField({ value, onChange, disabled = false, autoFocus = false }: {
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const { t } = useI18n();
  const id = useId();
  const check = checkLedgerCancelReason(value);
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-sm font-semibold text-content">{t('ledgerCancel.reason.label')}</label>
      <textarea
        id={id}
        value={value}
        disabled={disabled}
        autoFocus={autoFocus}
        rows={2}
        maxLength={LEDGER_CANCEL_REASON_MAX + 20}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('ledgerCancel.reason.placeholder')}
        aria-required="true"
        aria-invalid={!check.ok && value.length > 0}
        data-testid="ledger-cancel-reason"
        className="w-full rounded-lg border border-line bg-surface-card px-3 py-2 text-base text-content"
      />
      <p className="text-xs text-content-secondary" data-testid="ledger-cancel-reason-hint">
        {!check.ok && check.reason === 'tooLong'
          ? t('ledgerCancel.reason.tooLong', { max: String(LEDGER_CANCEL_REASON_MAX) })
          : t('ledgerCancel.reason.hint', { max: String(LEDGER_CANCEL_REASON_MAX) })}
      </p>
    </div>
  );
}
