import { useState, type FormEvent } from 'react';
import { cashControlApi } from '../../api/cashControl';
import { getApiErrorMessage, isCashCommandOutcomeUncertain } from '../../api/client';
import { useCashCommandKey } from '../../hooks/useCashCommandKey';
import type { CashPrimaryTask, OutstandingCashOrder } from '../../types/cashControl';
import { useI18n } from '../../i18n/useI18n';
import { formatCashYen } from '../../utils/cashControlPresentation';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { Button, Modal } from '../ui';
import CashCommandOperatorNotice, { useCashCommandOperatorIdentity } from './CashCommandOperatorNotice';
import { useCashCommandOutcomeGuard } from './useCashCommandOutcomeGuard';
import ReservedSlot from '../ui/ReservedSlot';

type CashOrderHandoverDialogProps = {
  task: CashPrimaryTask;
  order: OutstandingCashOrder;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
};

const PIN_PATTERN = /^[0-9]{4}$/;

export default function CashOrderHandoverDialog({
  task,
  order,
  onClose,
  onCompleted,
}: CashOrderHandoverDialogProps) {
  const { t } = useI18n();
  const [confirmationAmount, setConfirmationAmount] = useState('');
  const [delivered, setDelivered] = useState(false);
  const [pin, setPin] = useState('');
  const [working, setWorking] = useState(false);
  const [commandRecorded, setCommandRecorded] = useState(false);
  const [outcomeUncertain, setOutcomeUncertain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { getKey, markSucceeded, discardDraft } = useCashCommandKey();
  const { operatorName, hasKnownOperator } = useCashCommandOperatorIdentity();
  useCashCommandOutcomeGuard(outcomeUncertain);

  const orderAmountKnown = typeof order.amount === 'number';
  const validTarget = task.primaryAction === 'HANDOVER_ORDER_CASH'
    && task.target.kind === 'CASH_ORDER'
    && task.target.slipId === order.slipId
    && task.target.slipVersion === order.slipVersion
    && order.paymentMethod === 'CASH'
    && orderAmountKnown
    && Number.isSafeInteger(order.amount)
    && order.amount! >= 0
    && order.allowedActions.includes('HANDOVER_ORDER_CASH');
  const enteredAmount = confirmationAmount === '' ? null : Number(confirmationAmount);
  const amountMatches = enteredAmount !== null
    && Number.isSafeInteger(enteredAmount)
    && enteredAmount === order.amount;
  const canSubmit = validTarget
    && amountMatches
    && delivered
    && PIN_PATTERN.test(pin)
    && hasKnownOperator
    && !working
    && !commandRecorded;

  const close = () => {
    discardDraft();
    onClose();
  };

  const requestClose = () => {
    if (!working && !outcomeUncertain) close();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || enteredAmount === null) return;
    setWorking(true);
    setError(null);
    let recorded = false;
    try {
      await cashControlApi.handoverOrderCash(
        order.slipId,
        {
          slipVersion: order.slipVersion,
          confirmationAmount: enteredAmount,
          handoverState: 'CASH_DELIVERED',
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
        setError(t('cashDialog.orderHandover.recordedButUpdateFailed'));
      } else if (isCashCommandOutcomeUncertain(requestError)) {
        setOutcomeUncertain(true);
        setError(t('cashDialog.outcomeUncertain'));
      } else {
        setOutcomeUncertain(false);
        setError(getApiErrorMessage(requestError, t('cashDialog.orderHandover.recordFailed')));
      }
    } finally {
      setWorking(false);
    }
  };

  const submitLabel = commandRecorded
    ? t('cashDialog.recorded')
    : working
      ? t('cashDialog.orderHandover.recording')
      : error
        ? t('cashDialog.retry')
        : t('cashDialog.orderHandover.submitCta');

  return (
    <Modal
      title={t('cashDialog.orderHandover.title')}
      ariaLabel={t('cashDialog.orderHandover.title')}
      maxWidth="max-w-xl"
      mobileFull
      onClose={requestClose}
    >
      {!validTarget ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{t('cashDialog.orderHandover.cannotConfirmTarget')}</p>
            <p className="mt-1 text-sm text-content-secondary">
              {t('cashDialog.orderHandover.targetChangedNotice')}
            </p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>
            {t('cashDialog.close')}
          </Button>
        </div>
      ) : (
        <form className="space-y-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-5" onSubmit={(event) => void submit(event)}>
          <div className="rounded-xl border border-line bg-surface-alt p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-content-secondary">{t('cashDialog.orderHandover.slipNoLabel')}</p>
                <p className="mt-1 text-lg font-extrabold text-content">{order.slipNo}</p>
              </div>
              <div className="text-right">
                <p className="text-xs font-semibold text-content-secondary">{t('cashDialog.orderHandover.handoverAmountLabel')}</p>
                <p className="mt-1 text-2xl font-extrabold tabular-nums text-content">
                  {formatCashYen(order.amount)}
                </p>
              </div>
            </div>

            <dl className="mt-4 grid grid-cols-[6.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 border-t border-line pt-4 text-sm">
              <dt className="text-content-secondary">{t('cashDialog.orderHandover.customerLabel')}</dt>
              <dd className="min-w-0 break-words font-semibold text-content">
                {order.customerName?.trim() || t('cashDialog.orderHandover.customerUnregistered')}
              </dd>
              <dt className="text-content-secondary">{t('cashDialog.orderHandover.plateLabel')}</dt>
              <dd className="min-w-0 break-words font-semibold text-content">
                {order.fullPlate?.trim() || t('cashDialog.orderHandover.plateUnregistered')}
              </dd>
              <dt className="text-content-secondary">{t('cashDialog.orderHandover.paymentMethodLabel')}</dt>
              <dd className="font-semibold text-content">{t('cashDialog.orderHandover.paymentMethodCash')}</dd>
              <dt className="text-content-secondary">{t('cashDialog.orderHandover.updateInfoLabel')}</dt>
              <dd className="font-semibold tabular-nums text-content">{t('cashDialog.orderHandover.slipVersionLabel', { version: order.slipVersion })}</dd>
            </dl>
          </div>

          <div className="rounded-xl border accent-amber-border accent-amber-bg p-3 text-sm leading-relaxed accent-amber">
            {t('cashDialog.orderHandover.noticeNotAutoRecorded')}
          </div>

          <CashCommandOperatorNotice
            operatorName={operatorName}
            hasKnownOperator={hasKnownOperator}
          />

          <label className="block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.orderHandover.confirmAmountLabel')}</span>
            <span className="ml-2 text-xs text-content-secondary">{t('cashDialog.orderHandover.confirmAmountHint')}</span>
            <input
              aria-label={t('cashDialog.orderHandover.confirmAmountLabel')}
              inputMode="numeric"
              autoComplete="off"
              value={confirmationAmount}
              disabled={working || commandRecorded || outcomeUncertain}
              onChange={(event) => setConfirmationAmount(
                toHalfWidthNum(event.target.value).replace(/[^0-9]/g, '').slice(0, 16),
              )}
              className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-right text-lg font-bold tabular-nums text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              placeholder={t('cashDialog.orderHandover.confirmAmountPlaceholder')}
            />
          </label>

          <ReservedSlot heightClass="h-12">{confirmationAmount !== '' && !amountMatches && (
            <div data-no-jump="reserved" role="alert" className="rounded-lg border accent-red-border accent-red-bg px-3 py-2 text-sm font-semibold accent-red">
              {t('cashDialog.orderHandover.amountMismatch')}
            </div>
          )}</ReservedSlot>

          <label className="flex min-h-12 cursor-pointer items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2 text-sm font-semibold text-content">
            <input
              type="checkbox"
              aria-label={t('cashDialog.orderHandover.deliveredCheckboxLabel')}
              checked={delivered}
              disabled={working || commandRecorded || outcomeUncertain}
              onChange={(event) => setDelivered(event.target.checked)}
              className="h-5 w-5 shrink-0 accent-blue-600"
            />
            <span>{t('cashDialog.orderHandover.deliveredCheckboxLabel')}</span>
          </label>

          <label className="block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.orderHandover.operatorPinLabel')}</span>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              aria-label={t('cashDialog.orderHandover.operatorPinLabel')}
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
            <Button variant="secondary" className="min-h-12" disabled={working || outcomeUncertain} onClick={requestClose}>
              {t('cashDialog.cancel')}
            </Button>
            <Button type="submit" className="min-h-12 font-bold" disabled={!canSubmit}>
              {submitLabel}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
