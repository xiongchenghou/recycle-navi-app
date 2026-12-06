import { useEffect, useState, type FormEvent } from 'react';
import { cashControlApi } from '../../api/cashControl';
import { getApiErrorMessage, isCashCommandOutcomeUncertain } from '../../api/client';
import { useCashCommandKey } from '../../hooks/useCashCommandKey';
import type { CashEventDetail } from '../../types/cashControl';
import { useI18n } from '../../i18n/useI18n';
import { cashAccountPresentation, formatCashYen } from '../../utils/cashControlPresentation';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { Button, Modal } from '../ui';
import CashCommandOperatorNotice, { useCashCommandOperatorIdentity } from './CashCommandOperatorNotice';
import { useCashCommandOutcomeGuard } from './useCashCommandOutcomeGuard';
import ReservedSlot from '../ui/ReservedSlot';

type CashReturnDialogProps = {
  payoutEventId: number;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
};

const PIN_PATTERN = /^[0-9]{4}$/;

function validId(value: number): boolean {
  return Number.isSafeInteger(value) && value > 0;
}

export default function CashReturnDialog({
  payoutEventId,
  onClose,
  onCompleted,
}: CashReturnDialogProps) {
  const { t } = useI18n();
  const targetValid = validId(payoutEventId);
  const [loading, setLoading] = useState(targetValid);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [detail, setDetail] = useState<CashEventDetail | null>(null);
  const [confirmationAmount, setConfirmationAmount] = useState('');
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [working, setWorking] = useState(false);
  const [commandRecorded, setCommandRecorded] = useState(false);
  const [outcomeUncertain, setOutcomeUncertain] = useState(false);
  const [commandError, setCommandError] = useState<string | null>(null);
  const [reloadRevision, setReloadRevision] = useState(0);
  const { getKey, markSucceeded, discardDraft } = useCashCommandKey();
  const { operatorName, hasKnownOperator } = useCashCommandOperatorIdentity();
  useCashCommandOutcomeGuard(outcomeUncertain);

  useEffect(() => {
    if (!targetValid) return undefined;
    let active = true;
    setLoading(true);
    setLoadError(null);
    setDetail(null);
    cashControlApi.getEvent(payoutEventId)
      .then((response) => {
        if (active) setDetail(response.data);
      })
      .catch((error) => {
        if (active) setLoadError(getApiErrorMessage(error, t('cashDialog.return.fetchFailed')));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payoutEventId, reloadRevision, targetValid]);

  const context = detail?.cashReturn;
  const contextMatches = detail?.eventId === payoutEventId
    && context?.payoutEventId === payoutEventId
    && validId(context.confirmationAmount)
    && context.accountCode != null;
  const alreadyReturned = contextMatches && context.returnEventId != null;
  const serverAllowsReturn = contextMatches
    && Array.isArray(context.allowedActions)
    && context.allowedActions.includes('RETURN_CASH_PAYOUT');
  const confirmationNumber = confirmationAmount === '' ? null : Number(confirmationAmount);
  const amountMatches = contextMatches
    && confirmationNumber != null
    && Number.isSafeInteger(confirmationNumber)
    && confirmationNumber === context.confirmationAmount;
  const canSubmit = serverAllowsReturn
    && !alreadyReturned
    && amountMatches
    && reason.trim() !== ''
    && PIN_PATTERN.test(pin)
    && hasKnownOperator
    && !working
    && !commandRecorded;

  const close = () => {
    discardDraft();
    onClose();
  };

  const requestClose = () => {
    if (working || outcomeUncertain) return;
    close();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || confirmationNumber == null) return;
    setWorking(true);
    setCommandError(null);
    try {
      await cashControlApi.returnCash(payoutEventId, {
        confirmationAmount: confirmationNumber,
        reason: reason.trim(),
        pin: pin.trim(),
      }, getKey());
      setOutcomeUncertain(false);
      markSucceeded();
      setCommandRecorded(true);
      setPin('');
      try {
        await onCompleted();
        onClose();
      } catch {
        setCommandError(t('cashDialog.return.recordedNoticeBody'));
      }
    } catch (error) {
      setPin('');
      if (isCashCommandOutcomeUncertain(error)) {
        setOutcomeUncertain(true);
        setCommandError(t('cashDialog.outcomeUncertain'));
      } else {
        setOutcomeUncertain(false);
        setCommandError(getApiErrorMessage(error, t('cashDialog.return.recordFailed')));
      }
    } finally {
      setWorking(false);
    }
  };

  const accountLabel = contextMatches
    ? cashAccountPresentation(context.accountCode, t).name
    : t('cashDialog.reopen.cannotConfirmTarget');

  return (
    <Modal
      title={t('cashDialog.return.title')}
      ariaLabel={t('cashDialog.return.title')}
      maxWidth="max-w-xl"
      mobileFull
      onClose={requestClose}
    >
      <div className="px-5 pt-5">
        <CashCommandOperatorNotice operatorName={operatorName} hasKnownOperator={hasKnownOperator} />
      </div>
      {!targetValid ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{t('cashDialog.return.cannotConfirmSource')}</p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>{t('cashDialog.close')}</Button>
        </div>
      ) : loading ? (
        <div role="status" className="p-6 text-center text-sm font-semibold text-content-secondary">
          {t('cashDialog.return.checking')}
        </div>
      ) : loadError ? (
        <div className="space-y-4 p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{loadError}</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" className="min-h-12" onClick={close}>{t('cashDialog.close')}</Button>
            <Button className="min-h-12" onClick={() => setReloadRevision((value) => value + 1)}>
              {t('cashDialog.reload')}
            </Button>
          </div>
        </div>
      ) : !contextMatches ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{t('cashDialog.return.cannotConfirmConditions')}</p>
            <p className="mt-1 text-sm text-content-secondary">{t('cashDialog.return.reopenNotice')}</p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>{t('cashDialog.close')}</Button>
        </div>
      ) : alreadyReturned ? (
        <div className="p-5">
          <div className="rounded-xl border accent-green-border accent-green-bg p-4">
            <p className="font-bold accent-green">{t('cashDialog.return.alreadyReturned')}</p>
            <p className="mt-1 text-sm text-content-secondary">{t('cashDialog.return.eventNo', { id: context.returnEventId ?? '' })}</p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>{t('cashDialog.close')}</Button>
        </div>
      ) : !serverAllowsReturn ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-amber-border accent-amber-bg p-4">
            <p className="font-bold accent-amber">{t('cashDialog.return.currentlyBlocked')}</p>
            <p className="mt-1 text-sm text-content-secondary">
              {context.blockingReason ?? t('cashDialog.return.blockedDefault')}
            </p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>{t('cashDialog.close')}</Button>
        </div>
      ) : (
        <form className="space-y-4 p-5" onSubmit={(event) => void submit(event)}>
          <div className="rounded-xl border border-line bg-surface-alt p-4">
            <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
              <dt className="text-content-secondary">{t('cashDialog.return.targetAccount')}</dt>
              <dd className="font-bold text-content">{accountLabel}</dd>
              <dt className="text-content-secondary">{t('cashDialog.return.targetAmount')}</dt>
              <dd className="system-number font-extrabold tabular-nums text-content">
                {formatCashYen(context.confirmationAmount)}
              </dd>
            </dl>
            <p className="system-note mt-3 border-t border-line pt-3 text-xs leading-relaxed text-content-secondary">
              {t('cashDialog.return.notesShort')}
            </p>
          </div>

          <label className="block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.return.actualAmountLabel')}</span>
            <input
              aria-label={t('cashDialog.return.actualAmountLabel')}
              inputMode="numeric"
              autoComplete="off"
              value={confirmationAmount}
              disabled={working || commandRecorded || outcomeUncertain}
              onChange={(event) => setConfirmationAmount(
                toHalfWidthNum(event.target.value).replace(/[^0-9]/g, '').slice(0, 16),
              )}
              className="system-field system-number mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-right text-base font-bold tabular-nums text-content    "
              placeholder={t('cashDialog.return.actualAmountPlaceholder')}
            />
          </label>
          <ReservedSlot heightClass="h-12">{confirmationAmount !== '' && !amountMatches && (
            <div data-no-jump="reserved" role="alert" className="rounded-lg border accent-red-border accent-red-bg px-3 py-2 text-sm font-semibold accent-red">
              {t('cashDialog.return.amountMismatch')}
            </div>
          )}</ReservedSlot>

          <label className="block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.return.reasonLabel')}</span>
            <textarea
              aria-label={t('cashDialog.return.reasonLabel')}
              value={reason}
              disabled={working || commandRecorded || outcomeUncertain}
              onChange={(event) => setReason(event.target.value)}
              className="system-field mt-1 min-h-20 w-full rounded-lg border border-line bg-surface p-3 text-content    "
            />
          </label>

          <label className="block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.custodianPin')}</span>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              aria-label={t('cashDialog.custodianPin')}
              value={pin}
              disabled={working || commandRecorded}
              onChange={(event) => setPin(
                toHalfWidthNum(event.target.value).replace(/[^0-9]/g, '').slice(0, 12),
              )}
              className="system-field mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-content    "
            />
          </label>

          <ReservedSlot heightClass="h-12">{commandError && (
            <div data-no-jump="reserved" role="alert" className="rounded-lg border accent-red-border accent-red-bg px-3 py-2 text-sm font-semibold accent-red">
              {commandError}
            </div>
          )}</ReservedSlot>

          <div className="grid grid-cols-[minmax(88px,.35fr)_minmax(0,1fr)] gap-2">
            <Button
              variant="secondary"
              className="min-h-12"
              disabled={working || outcomeUncertain}
              onClick={requestClose}
            >
              {outcomeUncertain ? t('cashDialog.custody.cannotClose') : commandRecorded ? t('cashDialog.close') : t('cashDialog.cancel')}
            </Button>
            <Button type="submit" className="min-h-12 font-bold" disabled={!canSubmit}>
              {commandRecorded
                ? t('cashDialog.recorded')
                : working
                  ? t('cashDialog.return.recording')
                  : outcomeUncertain
                    ? t('cashDialog.custody.tryAgainSame')
                    : commandError
                      ? t('cashDialog.retry')
                      : t('cashDialog.return.submit')}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
