import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { cashControlApi } from '../../api/cashControl';
import { getApiErrorMessage, isCashCommandOutcomeUncertain } from '../../api/client';
import { useCashCommandKey } from '../../hooks/useCashCommandKey';
import type {
  AdjudicationView,
  CashDenominations,
  CashPrimaryTask,
} from '../../types/cashControl';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n';
import { CASH_DENOMINATION_FIELDS } from '../../utils/cashControlDenominations';
import {
  cashAccountPresentation,
  formatCashYen,
} from '../../utils/cashControlPresentation';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { Button, Modal } from '../ui';
import CashCommandOperatorNotice, { useCashCommandOperatorIdentity } from './CashCommandOperatorNotice';
import { useCashCommandOutcomeGuard } from './useCashCommandOutcomeGuard';
import ReservedSlot from '../ui/ReservedSlot';

type CashAdjudicationDialogProps = {
  task: CashPrimaryTask;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
};

const PIN_PATTERN = /^[0-9]{4}$/;
const REASON_MAX_LENGTH = 2_000;

const DENOMINATION_LABEL_KEYS: Record<keyof CashDenominations, TranslationKey> = {
  yen10000: 'cashDialog.denomAmount.10000',
  yen5000: 'cashDialog.denomAmount.5000',
  yen1000: 'cashDialog.denomAmount.1000',
  yen500: 'cashDialog.denomAmount.500',
  yen100: 'cashDialog.denomAmount.100',
  yen50: 'cashDialog.denomAmount.50',
  yen10: 'cashDialog.denomAmount.10',
  yen5: 'cashDialog.denomAmount.5',
  yen1: 'cashDialog.denomAmount.1',
};

function hasValidDenominations(
  denominations: CashDenominations | null | undefined,
): boolean {
  if (denominations == null || typeof denominations !== 'object') return false;
  return CASH_DENOMINATION_FIELDS.every(({ field }) => (
    Number.isSafeInteger(denominations[field]) && denominations[field] >= 0
  ));
}

function hasValidAttemptPayload(view: AdjudicationView): boolean {
  if (!Array.isArray(view.attempts) || view.attempts.length !== 3) return false;
  const attemptIds = new Set<number>();
  const attemptNumbers = new Set<number>();
  const attemptsValid = view.attempts.every((attempt) => {
    if (attempt == null || typeof attempt !== 'object') return false;
    if (!Number.isSafeInteger(attempt.attemptId) || attempt.attemptId <= 0) return false;
    if (!Number.isSafeInteger(attempt.attemptNo) || attempt.attemptNo <= 0) return false;
    if (!Number.isSafeInteger(attempt.total) || attempt.total < 0) return false;
    if (!hasValidDenominations(attempt.denominations)) return false;
    if (attemptIds.has(attempt.attemptId) || attemptNumbers.has(attempt.attemptNo)) return false;
    attemptIds.add(attempt.attemptId);
    attemptNumbers.add(attempt.attemptNo);
    return true;
  });
  return attemptsValid
    && attemptNumbers.has(1)
    && attemptNumbers.has(2)
    && attemptNumbers.has(3);
}

export default function CashAdjudicationDialog({
  task,
  onClose,
  onCompleted,
}: CashAdjudicationDialogProps) {
  const { t } = useI18n();
  const validTarget = task.type === 'ADMIN_ADJUDICATION_REQUIRED'
    && task.primaryAction === 'VIEW_COUNT_ADJUDICATION'
    && task.target.kind === 'COUNT_SESSION'
    && task.target.accountCode != null
    && task.target.countSessionId != null
    && task.target.countSessionId.trim() !== '';
  const sessionId = validTarget ? task.target.countSessionId ?? null : null;
  const [loadRevision, setLoadRevision] = useState(0);
  const [loading, setLoading] = useState(validTarget);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [view, setView] = useState<AdjudicationView | null>(null);
  const [selectedAttemptId, setSelectedAttemptId] = useState<number | null>(null);
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [working, setWorking] = useState(false);
  const [commandRecorded, setCommandRecorded] = useState(false);
  const [outcomeUncertain, setOutcomeUncertain] = useState(false);
  const [commandError, setCommandError] = useState<string | null>(null);
  const { getKey, markSucceeded, discardDraft } = useCashCommandKey();
  const { operatorName, hasKnownOperator } = useCashCommandOperatorIdentity();
  useCashCommandOutcomeGuard(outcomeUncertain);

  useEffect(() => {
    if (!validTarget || sessionId == null) return undefined;
    let active = true;
    setLoading(true);
    setLoadError(null);
    setView(null);
    setSelectedAttemptId(null);
    cashControlApi.getAdjudication(sessionId)
      .then((response) => {
        if (active) setView(response.data);
      })
      .catch((requestError) => {
        if (active) {
          setLoadError(getApiErrorMessage(requestError, t('cashDialog.adjudication.fetchFailed')));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadRevision, sessionId, validTarget]);

  const sessionMatches = view != null && view.sessionId === sessionId;
  const payloadValid = view != null && hasValidAttemptPayload(view);
  const serverAllowsAdjudication = Array.isArray(view?.allowedActions)
    && view.allowedActions.includes('ADJUDICATE_COUNT');
  const candidatesAvailable = sessionMatches && payloadValid && serverAllowsAdjudication;
  const selectedAttempt = useMemo(
    () => view?.attempts.find((attempt) => attempt.attemptId === selectedAttemptId) ?? null,
    [selectedAttemptId, view],
  );
  const normalizedReason = reason.trim();
  const canSubmit = candidatesAvailable
    && selectedAttempt != null
    && normalizedReason !== ''
    && normalizedReason.length <= REASON_MAX_LENGTH
    && PIN_PATTERN.test(pin)
    && hasKnownOperator
    && !working
    && !commandRecorded;
  const accountName = task.target.accountCode
    ? cashAccountPresentation(task.target.accountCode, t).name
    : t('cashDialog.count.defaultAccount');

  const close = () => {
    discardDraft();
    onClose();
  };

  const requestClose = () => {
    if (!working && !outcomeUncertain) close();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || sessionId == null || selectedAttempt == null) return;
    setWorking(true);
    setCommandError(null);
    let recorded = false;
    try {
      await cashControlApi.adjudicate(
        sessionId,
        {
          selectedAttemptId: selectedAttempt.attemptId,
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
        setCommandError(t('cashDialog.adjudication.recordedButUpdateFailed'));
      } else if (isCashCommandOutcomeUncertain(requestError)) {
        setOutcomeUncertain(true);
        setCommandError(t('cashDialog.outcomeUncertain'));
      } else {
        setOutcomeUncertain(false);
        setCommandError(getApiErrorMessage(requestError, t('cashDialog.adjudication.recordFailed')));
      }
    } finally {
      setWorking(false);
    }
  };

  const submitLabel = commandRecorded
    ? t('cashDialog.recorded')
    : working
      ? t('cashDialog.adjudication.confirming')
      : commandError
        ? t('cashDialog.retry')
        : t('cashDialog.adjudication.submitCta');

  return (
    <Modal
      title={t('cashDialog.adjudication.title')}
      ariaLabel={t('cashDialog.adjudication.title')}
      maxWidth="max-w-3xl"
      mobileFull
      onClose={requestClose}
    >
      {!validTarget ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{t('cashDialog.adjudication.cannotConfirmTarget')}</p>
            <p className="mt-1 text-sm text-content-secondary">
              {t('cashDialog.adjudication.targetChangedNotice')}
            </p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>
            {t('cashDialog.close')}
          </Button>
        </div>
      ) : loading ? (
        <div className="p-6 text-center text-sm font-semibold text-content-secondary">
          {t('cashDialog.adjudication.loadingCandidates')}
        </div>
      ) : loadError ? (
        <div className="space-y-4 p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{loadError}</p>
            <p className="mt-1 text-sm text-content-secondary">
              {t('cashDialog.adjudication.cannotSubmitCandidates')}
            </p>
          </div>
          <div className="grid grid-cols-[minmax(88px,.35fr)_minmax(0,1fr)] gap-2">
            <Button variant="secondary" className="min-h-12" onClick={close}>
              {t('cashDialog.cancel')}
            </Button>
            <Button className="min-h-12 font-bold" onClick={() => setLoadRevision((value) => value + 1)}>
              {t('cashDialog.adjudication.reloadCandidates')}
            </Button>
          </div>
        </div>
      ) : !sessionMatches ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{t('cashDialog.adjudication.candidatesUnavailable')}</p>
            <p className="mt-1 text-sm text-content-secondary">
              {t('cashDialog.adjudication.sessionMismatchDetail')}
            </p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>
            {t('cashDialog.close')}
          </Button>
        </div>
      ) : !payloadValid ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{t('cashDialog.adjudication.candidatesUnavailable')}</p>
            <p className="mt-1 text-sm text-content-secondary">
              {t('cashDialog.adjudication.payloadInvalidDetail')}
            </p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>
            {t('cashDialog.close')}
          </Button>
        </div>
      ) : !serverAllowsAdjudication ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-amber-border accent-amber-bg p-4">
            <p className="font-bold accent-amber">{t('cashDialog.adjudication.cannotAdjudicateNow')}</p>
            <p className="mt-1 text-sm text-content-secondary">
              {t('cashDialog.adjudication.stateOrPermissionChanged')}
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
          <CashCommandOperatorNotice
            operatorName={operatorName}
            hasKnownOperator={hasKnownOperator}
          />

          <div className="rounded-xl border border-line bg-surface-alt p-4">
            <p className="font-bold text-content">{t('cashDialog.adjudication.candidatesHeading', { account: accountName })}</p>
            <p className="mt-1 text-sm leading-relaxed text-content-secondary">
              {t('cashDialog.adjudication.explain')}
            </p>
          </div>

          <fieldset className="space-y-3">
            <legend className="text-sm font-bold text-content">{t('cashDialog.adjudication.selectLegend')}</legend>
            {view?.attempts.map((attempt) => (
              <article
                key={attempt.attemptId}
                data-testid={`adjudication-attempt-${attempt.attemptId}`}
                className={`rounded-xl border p-3 transition-colors ${
                  selectedAttemptId === attempt.attemptId
                    ? 'border-blue-500 bg-blue-500/5 ring-2 ring-blue-500/20'
                    : 'border-line bg-surface'
                }`}
              >
                <label className="flex min-h-12 cursor-pointer items-center justify-between gap-3">
                  <span className="flex min-w-0 items-center gap-3">
                    <input
                      type="radio"
                      name="selectedAttempt"
                      aria-label={t('cashDialog.adjudication.attemptAria', { n: attempt.attemptNo })}
                      checked={selectedAttemptId === attempt.attemptId}
                      disabled={working || commandRecorded || outcomeUncertain}
                      onChange={() => setSelectedAttemptId(attempt.attemptId)}
                      className="h-5 w-5 shrink-0 accent-blue-600"
                    />
                    <span className="font-extrabold text-content">{t('cashDialog.adjudication.attemptLabel', { n: attempt.attemptNo })}</span>
                  </span>
                  <span className="text-right">
                    <span className="block text-xs font-semibold text-content-secondary">{t('cashDialog.adjudication.serverRecordedTotal')}</span>
                    <span className="block text-xl font-extrabold tabular-nums text-content">
                      {formatCashYen(attempt.total)}
                    </span>
                  </span>
                </label>

                <dl className="mt-3 grid grid-cols-3 gap-2 border-t border-line pt-3 sm:grid-cols-5">
                  {CASH_DENOMINATION_FIELDS.map(({ field }) => (
                    <div key={field} className="rounded-lg bg-surface-alt px-2 py-2 text-right">
                      <dt className="text-[11px] font-semibold text-content-secondary">
                        {t(DENOMINATION_LABEL_KEYS[field])}
                      </dt>
                      <dd
                        data-denomination-quantity
                        className="mt-0.5 text-base font-extrabold tabular-nums text-content"
                      >
                        {attempt.denominations[field]}
                      </dd>
                    </div>
                  ))}
                </dl>
              </article>
            ))}
          </fieldset>

          <label className="block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.adjudication.reasonLabel')}</span>
            <textarea
              aria-label={t('cashDialog.adjudication.reasonLabel')}
              maxLength={REASON_MAX_LENGTH}
              value={reason}
              disabled={working || commandRecorded || outcomeUncertain}
              onChange={(event) => setReason(event.target.value)}
              className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface p-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              placeholder={t('cashDialog.adjudication.reasonPlaceholder')}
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
            />
          </label>

          <ReservedSlot heightClass="h-12">{commandError && (
            <div data-no-jump="reserved" role="alert" className="rounded-lg border accent-red-border accent-red-bg px-3 py-2 text-sm font-semibold accent-red">
              {commandError}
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
