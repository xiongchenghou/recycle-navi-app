import { useState } from 'react';
import { cashControlApi } from '../../api/cashControl';
import { getApiErrorMessage, isCashCommandOutcomeUncertain } from '../../api/client';
import { useCashCommandKey } from '../../hooks/useCashCommandKey';
import type { CashDenominations, CashPrimaryTask } from '../../types/cashControl';
import { useI18n } from '../../i18n/useI18n';
import { cashAccountPresentation } from '../../utils/cashControlPresentation';
import { Button, Modal } from '../ui';
import CashBlindCountForm from './CashBlindCountForm';
import CashCommandOperatorNotice, { useCashCommandOperatorIdentity } from './CashCommandOperatorNotice';
import { useCashCommandOutcomeGuard } from './useCashCommandOutcomeGuard';
import ReservedSlot from '../ui/ReservedSlot';

type CashCountDialogProps = {
  task: CashPrimaryTask;
  onClose: () => void;
  onStarted: () => void | Promise<void>;
  onCompleted: () => void | Promise<void>;
};

const RECOUNT_TASKS = new Set(['RECOUNT_SECOND', 'RECOUNT_THIRD']);

export default function CashCountDialog({
  task,
  onClose,
  onStarted,
  onCompleted,
}: CashCountDialogProps) {
  const { t } = useI18n();
  const startMode = task.primaryAction === 'START_COUNT';
  const validStartTarget = startMode && task.target.accountCode != null;
  const validSubmitTarget = task.primaryAction === 'SUBMIT_COUNT'
    && task.target.kind === 'COUNT_SESSION'
    && task.target.accountCode != null
    && task.target.countSessionId != null;
  const validTarget = validStartTarget || validSubmitTarget;
  const [sessionId, setSessionId] = useState<string | null>(
    validSubmitTarget ? task.target.countSessionId ?? null : null,
  );
  const [working, setWorking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [commandRecorded, setCommandRecorded] = useState(false);
  const [outcomeUncertain, setOutcomeUncertain] = useState(false);
  const [lastAttempt, setLastAttempt] = useState<CashDenominations | null>(null);
  const [recountNotice, setRecountNotice] = useState(false);
  const [formRevision, setFormRevision] = useState(0);
  const { getKey, markSucceeded, discardDraft } = useCashCommandKey();
  const { operatorName, hasKnownOperator } = useCashCommandOperatorIdentity();
  useCashCommandOutcomeGuard(outcomeUncertain);
  const accountName = task.target.accountCode
    ? (() => {
      const presentation = cashAccountPresentation(task.target.accountCode, t);
      return presentation.physicalBox ? `${presentation.name}（${presentation.physicalBox}）` : presentation.name;
    })()
    : t('cashDialog.count.defaultAccount');

  const close = () => {
    discardDraft();
    onClose();
  };

  const requestClose = () => {
    if (working || outcomeUncertain) return;
    close();
  };

  const start = async () => {
    if (!validStartTarget || !task.target.accountCode || !hasKnownOperator) return;
    setWorking(true);
    setError(null);
    try {
      const response = await cashControlApi.startCount(
        task.target.accountCode,
        { countState: 'COUNT_STARTED' },
        getKey(),
      );
      setOutcomeUncertain(false);
      markSucceeded();
      setSessionId(response.data.sessionId);
      try {
        await onStarted();
      } catch {
        setError(t('cashDialog.count.startedButUpdateFailed'));
      }
    } catch (requestError) {
      if (isCashCommandOutcomeUncertain(requestError)) {
        setOutcomeUncertain(true);
        setError(t('cashDialog.outcomeUncertain'));
      } else {
        setOutcomeUncertain(false);
        setError(getApiErrorMessage(requestError, t('cashDialog.count.startFailed')));
      }
    } finally {
      setWorking(false);
    }
  };

  const submit = async (denominations: CashDenominations) => {
    if (!sessionId || !hasKnownOperator) return;
    setLastAttempt(denominations);
    setWorking(true);
    setError(null);
    try {
      const response = await cashControlApi.submitCountAttempt(
        sessionId,
        { countState: 'COUNT_CONFIRMED', denominations },
        getKey(),
      );
      setOutcomeUncertain(false);
      markSucceeded();
      if (RECOUNT_TASKS.has(response.data.nextTask)) {
        setLastAttempt(null);
        setRecountNotice(true);
        setFormRevision((current) => current + 1);
      } else {
        setCommandRecorded(true);
        try {
          await onCompleted();
          onClose();
        } catch {
          setError(t('cashDialog.count.recordedButUpdateFailed'));
        }
      }
    } catch (requestError) {
      if (isCashCommandOutcomeUncertain(requestError)) {
        setOutcomeUncertain(true);
        setError(t('cashDialog.outcomeUncertain'));
      } else {
        setOutcomeUncertain(false);
        setError(getApiErrorMessage(requestError, t('cashDialog.count.submitFailed')));
      }
    } finally {
      setWorking(false);
    }
  };

  return (
    <Modal
      title={t('cashDialog.count.title')}
      ariaLabel={t('cashDialog.count.title')}
      maxWidth="max-w-xl"
      mobileFull
      onClose={requestClose}
    >
      <div className="px-4 pt-4 md:px-5 md:pt-5">
        <CashCommandOperatorNotice operatorName={operatorName} hasKnownOperator={hasKnownOperator} />
      </div>
      {!validTarget ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-4">
            <p className="font-bold text-red-700 dark:text-red-300">{t('cashDialog.count.cannotConfirmTarget')}</p>
            <p className="mt-1 text-sm text-content-secondary">{t('cashDialog.count.retryNotice')}</p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={requestClose}>
            {t('cashDialog.close')}
          </Button>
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
              {error ?? t('cashDialog.count.recorded')}
            </p>
            {!error && (
              <p className="mt-1 text-sm text-content-secondary">{t('cashDialog.custody.refreshingNotice2')}</p>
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
      ) : sessionId == null ? (
        <div className="space-y-4 p-5">
          <div>
            <h2 className="text-lg font-extrabold text-content">{t('cashDialog.count.startPrompt', { account: accountName })}</h2>
            <p className="mt-2 text-sm leading-relaxed text-content-secondary">
              {t('cashDialog.count.startExplain')}
            </p>
          </div>
          <ReservedSlot heightClass="h-14">{error && (
            <div data-no-jump="reserved" role="alert" className="rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm font-semibold text-red-700 dark:text-red-300">
              {error}
            </div>
          )}</ReservedSlot>
          <div className="grid grid-cols-[minmax(88px,.35fr)_minmax(0,1fr)] gap-2">
            <Button
              variant="secondary"
              className="min-h-12"
              disabled={working || outcomeUncertain}
              onClick={requestClose}
            >
              {outcomeUncertain ? t('cashDialog.custody.cannotClose') : t('cashDialog.cancel')}
            </Button>
            <Button
              className="min-h-12 font-bold"
              disabled={working || !hasKnownOperator}
              onClick={() => void start()}
            >
              {working
                ? t('cashDialog.count.starting')
                : outcomeUncertain
                  ? t('cashDialog.count.tryAgainSame')
                  : error
                  ? t('cashDialog.retry')
                  : t('cashDialog.count.startCta')}
            </Button>
          </div>
        </div>
      ) : (
        <div>
          {recountNotice && (
            <div className="mx-4 mt-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 md:mx-5">
              <p className="font-bold text-amber-800 dark:text-amber-300">
                {t('cashDialog.count.recountTitle')}
              </p>
              <p className="mt-1 text-xs text-content-secondary">
                {t('cashDialog.count.recountBody')}
              </p>
            </div>
          )}
          <ReservedSlot heightClass="h-[4.5rem]">{error && (
            <div data-no-jump="reserved" role="alert" className="mx-4 mt-3 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm font-semibold text-red-700 dark:text-red-300 md:mx-5">
              {error}
            </div>
          )}</ReservedSlot>
          <CashBlindCountForm
            key={formRevision}
            accountName={accountName}
            submitting={working}
            locked={outcomeUncertain}
            submitDisabled={!hasKnownOperator || outcomeUncertain}
            cancelDisabled={outcomeUncertain}
            onCancel={requestClose}
            onSubmit={(denominations) => void submit(denominations)}
          />
          {outcomeUncertain && lastAttempt && (
            <div className="px-4 pb-4 md:px-5">
              <Button
                className="min-h-12 w-full font-bold"
                disabled={working || !hasKnownOperator}
                onClick={() => void submit(lastAttempt)}
              >
                {working ? t('cashDialog.count.submitting') : t('cashDialog.count.resubmitSame')}
              </Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}
