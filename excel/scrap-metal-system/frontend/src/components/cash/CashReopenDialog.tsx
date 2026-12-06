import { useState, type FormEvent } from 'react';
import { cashControlApi } from '../../api/cashControl';
import { getApiErrorMessage, isCashCommandOutcomeUncertain } from '../../api/client';
import { useCashCommandKey } from '../../hooks/useCashCommandKey';
import type { CashAccountTask } from '../../types/cashControl';
import { useI18n } from '../../i18n/useI18n';
import type { CashPresentationT } from '../../utils/cashControlPresentation';
import { cashAccountPresentation } from '../../utils/cashControlPresentation';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { Button, Modal } from '../ui';
import CashCommandOperatorNotice, { useCashCommandOperatorIdentity } from './CashCommandOperatorNotice';
import { useCashCommandOutcomeGuard } from './useCashCommandOutcomeGuard';
import ReservedSlot from '../ui/ReservedSlot';

type CashReopenDialogProps = {
  account: CashAccountTask;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
};

const PIN_PATTERN = /^[0-9]{4}$/;
const REASON_MAX_LENGTH = 2_000;

function accountLabel(account: CashAccountTask, t: CashPresentationT): string {
  const presentation = cashAccountPresentation(account.accountCode, t);
  return presentation.physicalBox
    ? `${presentation.name}（${presentation.physicalBox}）`
    : presentation.name;
}

export default function CashReopenDialog({
  account,
  onClose,
  onCompleted,
}: CashReopenDialogProps) {
  const { t } = useI18n();
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [working, setWorking] = useState(false);
  const [commandRecorded, setCommandRecorded] = useState(false);
  const [outcomeUncertain, setOutcomeUncertain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { getKey, markSucceeded, discardDraft } = useCashCommandKey();
  const { operatorName, hasKnownOperator } = useCashCommandOperatorIdentity();
  useCashCommandOutcomeGuard(outcomeUncertain);

  const closeVersionId = account.activeClose?.closeVersionId;
  const validTarget = account.nextTask === 'CLOSED'
    && account.allowedActions.includes('REOPEN_CLOSE')
    && Number.isSafeInteger(closeVersionId)
    && (closeVersionId ?? 0) > 0;
  const normalizedReason = reason.trim();
  const canSubmit = validTarget
    && normalizedReason !== ''
    && normalizedReason.length <= REASON_MAX_LENGTH
    && PIN_PATTERN.test(pin)
    && hasKnownOperator
    && !working
    && !commandRecorded;
  const displayAccount = accountLabel(account, t);

  const close = () => {
    discardDraft();
    onClose();
  };

  const requestClose = () => {
    if (!working && !outcomeUncertain) close();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || closeVersionId == null) return;
    setWorking(true);
    setError(null);
    let recorded = false;
    try {
      await cashControlApi.reopen(
        closeVersionId,
        {
          reason: normalizedReason,
          pin,
        },
        getKey(),
      );
      recorded = true;
      setOutcomeUncertain(false);
      markSucceeded();
      setCommandRecorded(true);
      setPin('');
      await onCompleted();
      onClose();
    } catch (requestError) {
      setPin('');
      if (recorded) {
        setError(t('cashDialog.reopen.recordedButUpdateFailed'));
      } else if (isCashCommandOutcomeUncertain(requestError)) {
        setOutcomeUncertain(true);
        setError(t('cashDialog.outcomeUncertain'));
      } else {
        setOutcomeUncertain(false);
        setError(getApiErrorMessage(requestError, t('cashDialog.reopen.failed')));
      }
    } finally {
      setWorking(false);
    }
  };

  const submitLabel = commandRecorded
    ? t('cashDialog.reopen.recorded')
    : working
      ? t('cashDialog.reopen.working')
      : error
        ? t('cashDialog.retry')
        : t('cashDialog.reopen.submit');

  return (
    <Modal
      title={t('cashDialog.reopen.title')}
      ariaLabel={t('cashDialog.reopen.title')}
      maxWidth="max-w-xl"
      mobileFull
      onClose={requestClose}
    >
      {!validTarget ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{t('cashDialog.reopen.cannotConfirmTarget')}</p>
            <p className="mt-1 text-sm leading-relaxed text-content-secondary">
              {t('cashDialog.reopen.targetChangedNotice')}
            </p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>
            {t('cashDialog.close')}
          </Button>
        </div>
      ) : (
        <form
          className="space-y-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-5"
          onSubmit={(event) => void submit(event)}
        >
          <div className="rounded-xl border border-line bg-surface-alt p-4">
            <dl className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
              <dt className="text-content-secondary">{t('cashDialog.reopen.targetAccount')}</dt>
              <dd className="font-bold text-content">{displayAccount}</dd>
              <dt className="text-content-secondary">{t('cashDialog.reopen.target')}</dt>
              <dd className="font-bold tabular-nums text-content">{t('cashDialog.reopen.confirmedVersion', { id: closeVersionId ?? '' })}</dd>
              <dt className="text-content-secondary">{t('cashDialog.reopen.currentStatus')}</dt>
              <dd className="font-bold text-content">{t('cashDialog.reopen.closedStatus')}</dd>
            </dl>
          </div>

          <div className="rounded-xl border accent-amber-border accent-amber-bg p-4 text-sm leading-relaxed accent-amber">
            {t('cashDialog.reopen.warningNotice')}
          </div>

          <div className="rounded-xl border border-line p-4 text-sm leading-relaxed text-content-secondary">
            {t('cashDialog.reopen.detailNotice')}
          </div>

          <CashCommandOperatorNotice
            operatorName={operatorName}
            hasKnownOperator={hasKnownOperator}
          />

          <label className="block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.reopen.reasonLabel')}</span>
            <textarea
              aria-label={t('cashDialog.reopen.reasonLabel')}
              maxLength={REASON_MAX_LENGTH}
              value={reason}
              disabled={working || commandRecorded || outcomeUncertain}
              onChange={(event) => setReason(event.target.value)}
              className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface p-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              placeholder={t('cashDialog.reopen.reasonPlaceholder')}
            />
          </label>

          <label className="block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.adminPin')}</span>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              aria-label={t('cashDialog.adminPin')}
              value={pin}
              disabled={working || commandRecorded}
              onChange={(event) => setPin(
                toHalfWidthNum(event.target.value).replace(/[^0-9]/g, '').slice(0, 12),
              )}
              className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              placeholder={t('cashDialog.pinPlaceholder')}
            />
          </label>

          <ReservedSlot heightClass="h-12">{error && (
            <div data-no-jump="reserved" role="alert" className="rounded-lg border accent-red-border accent-red-bg px-3 py-2 text-sm font-semibold accent-red">
              {error}
            </div>
          )}</ReservedSlot>

          <div className="grid grid-cols-[minmax(88px,.35fr)_minmax(0,1fr)] gap-2">
            <Button
              type="button"
              variant="secondary"
              className="min-h-12"
              disabled={working || outcomeUncertain}
              onClick={requestClose}
            >
              {commandRecorded ? t('cashDialog.close') : t('cashDialog.cancel')}
            </Button>
            <Button
              type="submit"
              variant="danger"
              className="min-h-12 font-bold"
              disabled={!canSubmit}
            >
              {submitLabel}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
