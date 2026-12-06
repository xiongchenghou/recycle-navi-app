import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { cashControlApi } from '../../api/cashControl';
import { getApiErrorMessage, isCashCommandOutcomeUncertain } from '../../api/client';
import { operatorApi } from '../../api/statistics';
import { useCashCommandKey } from '../../hooks/useCashCommandKey';
import type { Operator } from '../../types';
import type { CashAccountTask, CashAllowedAction } from '../../types/cashControl';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n';
import { cashAccountPresentation } from '../../utils/cashControlPresentation';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { Button, Modal } from '../ui';
import CashCommandOperatorNotice, { useCashCommandOperatorIdentity } from './CashCommandOperatorNotice';
import { useCashCommandOutcomeGuard } from './useCashCommandOutcomeGuard';
import ReservedSlot from '../ui/ReservedSlot';
import SelectField from '../ui/SelectField';

type CustodyAction = Extract<
  CashAllowedAction,
  'INITIATE_CUSTODY' | 'CONFIRM_CUSTODY' | 'CANCEL_CUSTODY' | 'EMERGENCY_CUSTODY_TAKEOVER'
>;

type CashCustodyDialogProps = {
  action: CustodyAction;
  account: CashAccountTask;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
};

const ACTION_TITLE_KEY: Record<CustodyAction, TranslationKey> = {
  INITIATE_CUSTODY: 'cashDialog.custody.initiateTitle',
  CONFIRM_CUSTODY: 'cashDialog.custody.confirmTitle',
  CANCEL_CUSTODY: 'cashDialog.custody.cancelTitle',
  EMERGENCY_CUSTODY_TAKEOVER: 'cashDialog.custody.emergencyTitle',
};

const MAX_REASON_LENGTH = 2000;

export default function CashCustodyDialog({
  action,
  account,
  onClose,
  onCompleted,
}: CashCustodyDialogProps) {
  const { t } = useI18n();
  const [operators, setOperators] = useState<Operator[]>([]);
  const [operatorsLoading, setOperatorsLoading] = useState(action === 'INITIATE_CUSTODY');
  const [incomingOperatorId, setIncomingOperatorId] = useState('');
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [commandRecorded, setCommandRecorded] = useState(false);
  const [outcomeUncertain, setOutcomeUncertain] = useState(false);
  const { getKey, markSucceeded, discardDraft } = useCashCommandKey();
  const { operatorId, operatorName, hasKnownOperator } = useCashCommandOperatorIdentity();
  useCashCommandOutcomeGuard(outcomeUncertain);
  const copy = cashAccountPresentation(account.accountCode, t);
  const pending = account.pendingCustody;
  const needsPending = action !== 'INITIATE_CUSTODY';
  const validTarget = action === 'INITIATE_CUSTODY'
    ? account.accountCode !== 'SAFE_RESERVE' && pending == null
    : pending != null;
  const operatorMatchesCustody = hasKnownOperator && (
    action === 'EMERGENCY_CUSTODY_TAKEOVER'
      || (action === 'INITIATE_CUSTODY' && account.currentCustodian?.operatorId === operatorId)
      || (action === 'CONFIRM_CUSTODY' && pending?.incoming.operatorId === operatorId)
      || (action === 'CANCEL_CUSTODY' && pending?.outgoing.operatorId === operatorId)
  );
  const identityMismatchMessage = !hasKnownOperator || operatorMatchesCustody
    ? null
    : action === 'INITIATE_CUSTODY'
      ? t('cashDialog.custody.onlyCurrentCustodian')
      : action === 'CONFIRM_CUSTODY'
        ? t('cashDialog.custody.onlyReceiver')
        : action === 'CANCEL_CUSTODY'
          ? t('cashDialog.custody.onlyGiver')
          : null;

  useEffect(() => {
    if (action !== 'INITIATE_CUSTODY') return;
    let active = true;
    operatorApi.getAll()
      .then((response) => {
        if (active) setOperators(response.data);
      })
      .catch((requestError) => {
        if (active) setError(getApiErrorMessage(requestError, t('cashDialog.custody.fetchOperatorsFailed')));
      })
      .finally(() => {
        if (active) setOperatorsLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [action]);

  const canSubmit = useMemo(() => {
    if (!validTarget || !operatorMatchesCustody || working || commandRecorded) return false;
    if (action === 'INITIATE_CUSTODY') return incomingOperatorId !== '';
    if (action === 'CONFIRM_CUSTODY') return pin.length === 4;
    if (action === 'CANCEL_CUSTODY') return reason.trim() !== '';
    return pin.length === 4 && reason.trim() !== '';
  }, [action, commandRecorded, incomingOperatorId, operatorMatchesCustody, pin, reason, validTarget, working]);

  const close = () => {
    discardDraft();
    onClose();
  };

  const requestClose = () => {
    if (working || outcomeUncertain) return;
    close();
  };

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSubmit) return;
    setWorking(true);
    setError(null);
    try {
      if (action === 'INITIATE_CUSTODY') {
        const trimmedReason = reason.trim();
        await cashControlApi.initiateCustody(
          account.accountCode as Exclude<typeof account.accountCode, 'SAFE_RESERVE'>,
          {
            incomingOperatorId: Number(incomingOperatorId),
            ...(trimmedReason ? { reason: trimmedReason } : {}),
          },
          getKey(),
        );
      } else if (pending) {
        if (action === 'CONFIRM_CUSTODY') {
          await cashControlApi.confirmCustody(pending.handoverId, { pin }, getKey());
        } else if (action === 'CANCEL_CUSTODY') {
          await cashControlApi.cancelCustody(
            pending.handoverId,
            { reason: reason.trim() },
            getKey(),
          );
        } else {
          await cashControlApi.emergencyTakeover(
            pending.handoverId,
            { pin, reason: reason.trim() },
            getKey(),
          );
        }
      }
    } catch (requestError) {
      if (action === 'CONFIRM_CUSTODY' || action === 'EMERGENCY_CUSTODY_TAKEOVER') {
        setPin('');
      }
      if (isCashCommandOutcomeUncertain(requestError)) {
        setOutcomeUncertain(true);
        setError(t('cashDialog.outcomeUncertain'));
      } else {
        setOutcomeUncertain(false);
        setError(getApiErrorMessage(requestError, t('cashDialog.custody.recordFailed')));
      }
      setWorking(false);
      return;
    }

    setOutcomeUncertain(false);
    markSucceeded();
    setCommandRecorded(true);
    try {
      await onCompleted();
      onClose();
    } catch {
      setError(t('cashDialog.custody.recordedButUpdateFailed'));
    } finally {
      setWorking(false);
    }
  };

  const submitLabel = outcomeUncertain
    ? t('cashDialog.custody.tryAgainSame')
    : error
      ? t('cashDialog.retry')
    : working
      ? t('cashDialog.custody.working')
      : action === 'INITIATE_CUSTODY'
        ? t('cashDialog.custody.submitInitiate')
        : action === 'CONFIRM_CUSTODY'
          ? t('cashDialog.custody.submitConfirm')
          : action === 'CANCEL_CUSTODY'
            ? t('cashDialog.custody.submitCancel')
            : t('cashDialog.custody.submitEmergency');

  const title = t(ACTION_TITLE_KEY[action]);

  return (
    <Modal title={title} ariaLabel={title} onClose={requestClose} mobileFull>
      <div className="px-5 pt-5">
        <CashCommandOperatorNotice operatorName={operatorName} hasKnownOperator={hasKnownOperator} />
      </div>
      {!validTarget ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
            <p className="font-bold text-red-700 dark:text-red-300">{t('cashDialog.custody.cannotConfirmTarget')}</p>
            <p className="mt-1 text-sm text-content-secondary">{t('cashDialog.custody.retryNotice')}</p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={requestClose}>{t('cashDialog.close')}</Button>
        </div>
      ) : commandRecorded ? (
        <div className="space-y-4 p-5">
          <div
            role={error ? 'alert' : 'status'}
            className={`rounded-xl border p-4 ${
              error
                ? 'border-amber-500/40 bg-amber-500/10'
                : 'border-emerald-500/40 bg-emerald-500/10'
            }`}
          >
            <p className={`font-bold ${
              error
                ? 'text-amber-800 dark:text-amber-300'
                : 'text-emerald-800 dark:text-emerald-300'
            }`}>
              {error ?? t('cashDialog.custody.recorded')}
            </p>
            {!error && (
              <p className="mt-1 text-sm text-content-secondary">{t('cashDialog.custody.refreshingNotice')}</p>
            )}
          </div>
          <Button
            variant="secondary"
            className="min-h-12 w-full"
            disabled={working}
            onClick={requestClose}
          >
            {t('cashDialog.close')}
          </Button>
        </div>
      ) : (
        <form className="space-y-4 p-5" onSubmit={(event) => void submit(event)}>
          <div className="rounded-xl bg-surface-alt p-4">
            <p className="text-xs font-semibold text-content-secondary">{t('cashDialog.custody.targetLabel')}</p>
            <p className="mt-1 font-bold text-content">
              {copy.name}{copy.physicalBox ? `（${copy.physicalBox}）` : ''}
            </p>
            {needsPending && pending && (
              <p className="mt-3 space-y-1 text-lg font-extrabold text-content">
                <span className="block">{t('cashDialog.card.custodyOutgoing', { name: pending.outgoing.name })}</span>
                <span className="block">{t('cashDialog.card.custodyIncoming', { name: pending.incoming.name })}</span>
              </p>
            )}
            <p className="mt-2 text-xs leading-relaxed text-content-secondary">
              {t('cashDialog.custody.notesShort')}
            </p>
          </div>

          {identityMismatchMessage && (
            <div data-no-jump="initial" role="alert" className="rounded-xl border accent-red-border accent-red-bg p-3 text-sm font-semibold accent-red">
              {identityMismatchMessage}
            </div>
          )}

          {action === 'INITIATE_CUSTODY' && (
            <>
              <label className="block">
                <span className="text-sm font-semibold text-content">{t('cashDialog.custody.nextOperator')}</span>
                <SelectField
                  aria-label={t('cashDialog.custody.nextOperator')}
                  value={incomingOperatorId}
                  disabled={operatorsLoading || working || outcomeUncertain}
                  onChange={(event) => setIncomingOperatorId(event.target.value)}
                  className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                >
                  <option value="">{t('cashDialog.custody.selectPlaceholder')}</option>
                  {operators
                    .filter((operator) => operator.id !== account.currentCustodian?.operatorId)
                    .map((operator) => <option key={operator.id} value={operator.id}>{operator.name}</option>)}
                </SelectField>
              </label>
              <label className="block">
                <span className="text-sm font-semibold text-content">{t('cashDialog.custody.noteOptional')}</span>
                <input
                  aria-label={t('cashDialog.custody.noteOptional')}
                  value={reason}
                  disabled={working || outcomeUncertain}
                  maxLength={MAX_REASON_LENGTH}
                  onChange={(event) => setReason(event.target.value.slice(0, MAX_REASON_LENGTH))}
                  className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                />
              </label>
            </>
          )}

          {(action === 'CONFIRM_CUSTODY' || action === 'EMERGENCY_CUSTODY_TAKEOVER') && (
            <label className="block">
              <span className="text-sm font-semibold text-content">
                {action === 'CONFIRM_CUSTODY' ? t('cashDialog.custody.receiverPin') : t('cashDialog.adminPin')}
              </span>
              <input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                aria-label={action === 'CONFIRM_CUSTODY' ? t('cashDialog.custody.receiverPin') : t('cashDialog.adminPin')}
                value={pin}
                disabled={working || commandRecorded}
                maxLength={4}
                onChange={(event) => {
                  setPin(toHalfWidthNum(event.target.value).replace(/[^0-9]/g, ''));
                }}
                className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              />
            </label>
          )}

          {(action === 'CANCEL_CUSTODY' || action === 'EMERGENCY_CUSTODY_TAKEOVER') && (
            <label className="block">
              <span className="text-sm font-semibold text-content">
                {action === 'CANCEL_CUSTODY' ? t('cashDialog.custody.cancelReason') : t('cashDialog.custody.emergencyReason')}
              </span>
              <textarea
                aria-label={action === 'CANCEL_CUSTODY' ? t('cashDialog.custody.cancelReason') : t('cashDialog.custody.emergencyReason')}
                value={reason}
                disabled={working || outcomeUncertain}
                maxLength={MAX_REASON_LENGTH}
                onChange={(event) => setReason(event.target.value.slice(0, MAX_REASON_LENGTH))}
                className="mt-1 min-h-24 w-full rounded-lg border border-line bg-surface p-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              />
            </label>
          )}

          <ReservedSlot heightClass="h-14">{error && (
            <div data-no-jump="reserved" role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm font-semibold text-red-700 dark:text-red-300">
              {error}
            </div>
          )}</ReservedSlot>

          <div className="grid grid-cols-[minmax(88px,.35fr)_minmax(0,1fr)] gap-2 pt-1">
            <Button
              type="button"
              variant="secondary"
              className="min-h-12"
              disabled={working || outcomeUncertain}
              onClick={requestClose}
            >
              {outcomeUncertain ? t('cashDialog.custody.cannotClose') : t('cashDialog.cancel')}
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
