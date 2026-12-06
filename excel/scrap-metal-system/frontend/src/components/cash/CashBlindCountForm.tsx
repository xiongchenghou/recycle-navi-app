import { useMemo, useState, type FormEvent } from 'react';
import { Button } from '../ui';
import type { CashDenominations } from '../../types/cashControl';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n';
import {
  CASH_DENOMINATION_FIELDS,
  cashDenominationTotal,
  emptyCashDenominationDraft,
  parseCashDenominationDraft,
  type CashDenominationField,
} from '../../utils/cashControlDenominations';
import { formatCashYen } from '../../utils/cashControlPresentation';

const DENOMINATION_LABEL_KEYS: Record<CashDenominationField, TranslationKey> = {
  yen10000: 'cashDialog.denom.10000',
  yen5000: 'cashDialog.denom.5000',
  yen1000: 'cashDialog.denom.1000',
  yen500: 'cashDialog.denom.500',
  yen100: 'cashDialog.denom.100',
  yen50: 'cashDialog.denom.50',
  yen10: 'cashDialog.denom.10',
  yen5: 'cashDialog.denom.5',
  yen1: 'cashDialog.denom.1',
};

type CashBlindCountFormProps = {
  accountName: string;
  submitting?: boolean;
  locked?: boolean;
  submitDisabled?: boolean;
  cancelDisabled?: boolean;
  onSubmit: (denominations: CashDenominations) => void;
  onCancel?: () => void;
};

export default function CashBlindCountForm({
  accountName,
  submitting = false,
  locked = false,
  submitDisabled = false,
  cancelDisabled = false,
  onSubmit,
  onCancel,
}: CashBlindCountFormProps) {
  const { t } = useI18n();
  const [draft, setDraft] = useState(emptyCashDenominationDraft);
  const parsed = useMemo(() => parseCashDenominationDraft(draft), [draft]);
  const completed = CASH_DENOMINATION_FIELDS.reduce(
    (count, { field }) => count + (draft[field] !== '' ? 1 : 0),
    0,
  );

  const update = (field: CashDenominationField, value: string) => {
    if (value !== '' && !/^\d+$/.test(value)) return;
    setDraft((current) => ({ ...current, [field]: value }));
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!parsed.ok || submitting || locked || submitDisabled) return;
    onSubmit(parsed.denominations);
  };

  return (
    <form onSubmit={submit} className="flex max-h-[min(860px,92svh)] flex-col bg-surface-card text-content">
      <header className="border-b border-line px-4 py-4 md:px-5">
        <h2 className="text-lg font-extrabold">{t('cashDialog.count.formTitle', { account: accountName })}</h2>
        <p className="mt-1 text-sm leading-relaxed text-content-secondary">
          {t('cashDialog.count.formExplain')}
        </p>
      </header>

      <div className="mx-4 mt-3 rounded-xl bg-blue-500/10 p-3 text-xs leading-relaxed text-blue-800 dark:text-blue-300 md:mx-5">
        {t('cashDialog.count.hiddenUntilAccepted')}
      </div>

      <div className="flex items-center justify-between px-4 py-3 text-xs text-content-secondary md:px-5">
        <span>{t('cashDialog.count.filledOf', { filled: completed })}</span>
        <span>{t('cashDialog.count.blankVsZero')}</span>
      </div>

      <div className="mx-4 min-h-0 flex-1 overflow-y-auto rounded-xl border border-line md:mx-5">
        {CASH_DENOMINATION_FIELDS.map(({ field }) => {
          const label = t(DENOMINATION_LABEL_KEYS[field]);
          return (
            <label
              key={field}
              className="grid min-h-[60px] grid-cols-[minmax(92px,1fr)_120px] items-center gap-3 border-b border-line px-3 last:border-b-0"
            >
              <span className="font-semibold text-content">{label}</span>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                aria-label={t('cashDialog.count.piecesAria', { label })}
                placeholder={t('cashDialog.count.piecesPlaceholder')}
                value={draft[field]}
                disabled={submitting || locked}
                onChange={(event) => update(field, event.target.value)}
                className="min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-right text-base font-bold tabular-nums text-content outline-none placeholder:font-normal placeholder:text-content-tertiary focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
              />
            </label>
          );
        })}
      </div>

      <footer className="mt-3 border-t border-line bg-surface-card px-4 pb-4 pt-3 md:px-5">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <span className="text-sm text-content-secondary">{t('cashDialog.count.thisTotal')}</span>
          <strong className="text-xl tabular-nums text-content">
            {parsed.ok ? formatCashYen(cashDenominationTotal(parsed.denominations)) : '—'}
          </strong>
        </div>
        <div className="grid grid-cols-[minmax(88px,.35fr)_minmax(0,1fr)] gap-2">
          <Button
            type="button"
            variant="secondary"
            className="min-h-12"
            disabled={submitting || cancelDisabled}
            onClick={onCancel}
          >
            {t('cashDialog.cancel')}
          </Button>
          <Button
            type="submit"
            className="min-h-12 font-bold"
            disabled={!parsed.ok || submitting || locked || submitDisabled}
          >
            {submitting ? t('cashDialog.count.submitting') : parsed.ok ? t('cashDialog.count.submitResult') : t('cashDialog.count.fillAllNine')}
          </Button>
        </div>
      </footer>
    </form>
  );
}
