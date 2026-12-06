import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { cashControlApi } from '../../api/cashControl';
import { getApiErrorMessage, isCashCommandOutcomeUncertain } from '../../api/client';
import { useCashCommandKey } from '../../hooks/useCashCommandKey';
import type {
  CashPrimaryTask,
  SafeFinalizeContext,
} from '../../types/cashControl';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n';
import { formatCashYen } from '../../utils/cashControlPresentation';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { Button, Modal } from '../ui';
import CashCommandOperatorNotice, { useCashCommandOperatorIdentity } from './CashCommandOperatorNotice';
import { useCashCommandOutcomeGuard } from './useCashCommandOutcomeGuard';
import ReservedSlot from '../ui/ReservedSlot';
import DateField from '../ui/DateField';

type CashSafeFinalizeDialogProps = {
  task: CashPrimaryTask;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
};

const PIN_PATTERN = /^[0-9]{4}$/;
const REASON_MAX_LENGTH = 2_000;

const CLOSE_MODE_KEYS: Record<SafeFinalizeContext['closeMode'], TranslationKey> = {
  BASELINE: 'cashDialog.safeFinalize.closeMode.baseline',
  NO_VARIANCE: 'cashDialog.safeFinalize.closeMode.noVariance',
  OPEN_VARIANCE: 'cashDialog.safeFinalize.closeMode.openVariance',
};

function hasValidEnvelopePayload(context: SafeFinalizeContext): boolean {
  if (!Array.isArray(context.eligibleEnvelopes)) return false;
  const ids = new Set<number>();
  const seals = new Set<string>();
  return context.eligibleEnvelopes.every((envelope) => {
    if (envelope == null || typeof envelope !== 'object') return false;
    const sealNo = typeof envelope.sealNo === 'string' ? envelope.sealNo.trim() : '';
    const valid = Number.isSafeInteger(envelope.envelopeId)
      && envelope.envelopeId > 0
      && Number.isSafeInteger(envelope.amount)
      && envelope.amount > 0
      && sealNo !== ''
      && !ids.has(envelope.envelopeId)
      && !seals.has(sealNo);
    if (valid) {
      ids.add(envelope.envelopeId);
      seals.add(sealNo);
    }
    return valid;
  });
}

function hasValidContextPayload(context: SafeFinalizeContext): boolean {
  return (context.closeMode === 'BASELINE'
      || context.closeMode === 'NO_VARIANCE'
      || context.closeMode === 'OPEN_VARIANCE')
    && typeof context.nextReviewRequired === 'boolean'
    && Array.isArray(context.allowedActions)
    && hasValidEnvelopePayload(context);
}

function normalizeReviewAt(value: string): string | null {
  if (value.trim() === '') return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
}

function isFutureReviewAt(value: string | null): boolean {
  return value != null && new Date(value).getTime() > Date.now();
}

export default function CashSafeFinalizeDialog({
  task,
  onClose,
  onCompleted,
}: CashSafeFinalizeDialogProps) {
  const { t } = useI18n();
  const validLocator = task.type === 'SAFE_ADMIN_APPROVAL_REQUIRED'
    && task.primaryAction === 'APPROVE_SAFE_CLOSE'
    && task.target.kind === 'COUNT_SESSION'
    && task.target.accountCode === 'SAFE_RESERVE'
    && task.target.countSessionId != null
    && task.target.countSessionId.trim() !== '';
  const sessionId = validLocator ? task.target.countSessionId ?? null : null;
  const [loadRevision, setLoadRevision] = useState(0);
  const [loading, setLoading] = useState(validLocator);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [context, setContext] = useState<SafeFinalizeContext | null>(null);
  const [confirmedEnvelopeIds, setConfirmedEnvelopeIds] = useState<Set<number>>(
    () => new Set(),
  );
  const [allEvidenceConfirmed, setAllEvidenceConfirmed] = useState(false);
  const [nextReviewAt, setNextReviewAt] = useState('');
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
    if (!validLocator || sessionId == null) return undefined;
    let active = true;
    setLoading(true);
    setLoadError(null);
    setContext(null);
    setConfirmedEnvelopeIds(new Set());
    setAllEvidenceConfirmed(false);
    cashControlApi.getSafeFinalizeContext(sessionId)
      .then((response) => {
        if (active) setContext(response.data);
      })
      .catch((requestError) => {
        if (active) {
          setLoadError(getApiErrorMessage(
            requestError,
            t('cashDialog.safeFinalize.fetchFailed'),
          ));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadRevision, sessionId, validLocator]);

  const sessionMatches = context != null && context.sessionId === sessionId;
  const accountMatches = context != null && context.accountCode === 'SAFE_RESERVE';
  const payloadValid = context != null && hasValidContextPayload(context);
  const serverAllowsFinalize = payloadValid
    && context.allowedActions.includes('APPROVE_SAFE_CLOSE')
    && (context.blockingReason == null || context.blockingReason.trim() === '');
  const contextReady = sessionMatches && accountMatches && payloadValid && serverAllowsFinalize;
  const everyEnvelopeConfirmed = useMemo(
    () => contextReady && context.eligibleEnvelopes.every(
      (envelope) => confirmedEnvelopeIds.has(envelope.envelopeId),
    ),
    [confirmedEnvelopeIds, context, contextReady],
  );
  const normalizedReviewAt = context?.nextReviewRequired
    ? normalizeReviewAt(nextReviewAt)
    : null;
  const reviewAtIsFuture = isFutureReviewAt(normalizedReviewAt);
  const reviewAtInvalid = context?.nextReviewRequired === true
    && nextReviewAt !== ''
    && !reviewAtIsFuture;
  const normalizedReason = reason.trim();
  const canSubmit = contextReady
    && everyEnvelopeConfirmed
    && allEvidenceConfirmed
    && (!context.nextReviewRequired || reviewAtIsFuture)
    && normalizedReason !== ''
    && normalizedReason.length <= REASON_MAX_LENGTH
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

  const toggleEnvelope = (envelopeId: number, checked: boolean) => {
    setConfirmedEnvelopeIds((current) => {
      const next = new Set(current);
      if (checked) next.add(envelopeId);
      else next.delete(envelopeId);
      return next;
    });
    setAllEvidenceConfirmed(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const reviewAtValidAtSubmit = context?.nextReviewRequired !== true
      || isFutureReviewAt(normalizedReviewAt);
    if (!canSubmit || !reviewAtValidAtSubmit || sessionId == null || context == null) return;
    setWorking(true);
    setCommandError(null);
    let recorded = false;
    try {
      await cashControlApi.finalizeSafe(
        sessionId,
        {
          envelopes: context.eligibleEnvelopes.map((envelope) => ({
            envelopeId: envelope.envelopeId,
            sealNo: envelope.sealNo,
          })),
          ...(context.nextReviewRequired && normalizedReviewAt != null
            ? { nextReviewAt: normalizedReviewAt }
            : {}),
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
        setCommandError(t('cashDialog.safeFinalize.recordedButUpdateFailed'));
      } else if (isCashCommandOutcomeUncertain(requestError)) {
        setOutcomeUncertain(true);
        setCommandError(t('cashDialog.outcomeUncertain'));
      } else {
        setOutcomeUncertain(false);
        setCommandError(getApiErrorMessage(requestError, t('cashDialog.safeFinalize.recordFailed')));
      }
    } finally {
      setWorking(false);
    }
  };

  const submitLabel = commandRecorded
    ? t('cashDialog.recorded')
    : working
      ? t('cashDialog.safeFinalize.confirming')
      : commandError
        ? t('cashDialog.retry')
        : t('cashDialog.safeFinalize.submitCta');

  return (
    <Modal
      title={t('cashDialog.safeFinalize.title')}
      ariaLabel={t('cashDialog.safeFinalize.title')}
      maxWidth="max-w-3xl"
      mobileFull
      onClose={requestClose}
    >
      {!validLocator ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{t('cashDialog.safeFinalize.cannotConfirmTarget')}</p>
            <p className="mt-1 text-sm text-content-secondary">
              {t('cashDialog.safeFinalize.targetChangedNotice')}
            </p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>
            {t('cashDialog.close')}
          </Button>
        </div>
      ) : loading ? (
        <div className="p-6 text-center text-sm font-semibold text-content-secondary">
          {t('cashDialog.safeFinalize.loading')}
        </div>
      ) : loadError ? (
        <div className="space-y-4 p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{loadError}</p>
            <p className="mt-1 text-sm text-content-secondary">
              {t('cashDialog.safeFinalize.cannotSubmitNotConfirmed')}
            </p>
          </div>
          <div className="grid grid-cols-[minmax(88px,.35fr)_minmax(0,1fr)] gap-2">
            <Button variant="secondary" className="min-h-12" onClick={close}>
              {t('cashDialog.cancel')}
            </Button>
            <Button
              className="min-h-12 font-bold"
              onClick={() => setLoadRevision((value) => value + 1)}
            >
              {t('cashDialog.safeFinalize.reloadCta')}
            </Button>
          </div>
        </div>
      ) : !sessionMatches || !accountMatches || !payloadValid ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{t('cashDialog.safeFinalize.infoUnavailable')}</p>
            <p className="mt-1 text-sm leading-relaxed text-content-secondary">
              {t('cashDialog.safeFinalize.mismatchDetail')}
            </p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>
            {t('cashDialog.close')}
          </Button>
        </div>
      ) : !serverAllowsFinalize ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-amber-border accent-amber-bg p-4">
            <p className="font-bold accent-amber">{t('cashDialog.safeFinalize.cannotFinalizeNow')}</p>
            <p className="mt-1 text-sm leading-relaxed text-content-secondary">
              {context.blockingReason ?? t('cashDialog.safeFinalize.adminStateChangedDefault')}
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

          <section className="rounded-xl border border-line bg-surface-alt p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-content-secondary">{t('cashDialog.safeFinalize.closeModeLabel')}</p>
                <p className="mt-0.5 text-lg font-extrabold text-content">
                  {t(CLOSE_MODE_KEYS[context.closeMode])}
                </p>
              </div>
              <div className="rounded-full border border-line bg-surface px-3 py-1 text-sm font-bold text-content">
                {t('cashDialog.safeFinalize.envelopeCountLabel', { n: context.eligibleEnvelopes.length })}
              </div>
            </div>
            <p className="mt-3 text-sm leading-relaxed text-content-secondary">
              {t('cashDialog.safeFinalize.fixedListNotice')}
            </p>
          </section>

          <fieldset className="space-y-3">
            <legend className="text-sm font-bold text-content">{t('cashDialog.safeFinalize.envelopeCheckLegend')}</legend>
            {context.eligibleEnvelopes.length === 0 ? (
              <div className="rounded-xl border border-line bg-surface p-4 text-sm text-content-secondary">
                {t('cashDialog.safeFinalize.zeroEnvelopesNotice')}
              </div>
            ) : context.eligibleEnvelopes.map((envelope) => (
              <label
                key={envelope.envelopeId}
                className="flex min-h-12 cursor-pointer items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3 py-2"
              >
                <span className="flex min-w-0 items-center gap-3">
                  <input
                    type="checkbox"
                    aria-label={t('cashDialog.safeFinalize.envelopeCheckAria', { seal: envelope.sealNo })}
                    checked={confirmedEnvelopeIds.has(envelope.envelopeId)}
                    disabled={working || commandRecorded || outcomeUncertain}
                    onChange={(event) => toggleEnvelope(envelope.envelopeId, event.target.checked)}
                    className="h-5 w-5 shrink-0 accent-blue-600"
                  />
                  <span>
                    <span className="block text-xs font-semibold text-content-secondary">{t('cashDialog.safeFinalize.sealNoLabel')}</span>
                    <span className="block break-all font-extrabold text-content">
                      {envelope.sealNo}
                    </span>
                  </span>
                </span>
                <span className="shrink-0 text-right font-extrabold tabular-nums text-content">
                  {formatCashYen(envelope.amount)}
                </span>
              </label>
            ))}
          </fieldset>

          <label className={`flex min-h-12 items-center gap-3 rounded-xl border p-3 ${
            everyEnvelopeConfirmed
              ? 'cursor-pointer border-blue-500 bg-blue-500/5'
              : 'cursor-not-allowed border-line bg-surface-alt opacity-60'
          }`}>
            <input
              type="checkbox"
              aria-label={t('cashDialog.safeFinalize.allConfirmedCheckboxLabel')}
              checked={allEvidenceConfirmed}
              disabled={!everyEnvelopeConfirmed || working || commandRecorded || outcomeUncertain}
              onChange={(event) => setAllEvidenceConfirmed(event.target.checked)}
              className="h-5 w-5 shrink-0 accent-blue-600"
            />
            <span className="text-sm font-bold text-content">
              {t('cashDialog.safeFinalize.allConfirmedCheckboxLabel')}
            </span>
          </label>

          {context.nextReviewRequired && (
            <label className="block">
              <span className="text-sm font-semibold text-content">{t('cashDialog.safeFinalize.nextReviewLabel')}</span>
              <span className="ml-2 text-xs font-bold accent-red">{t('cashDialog.safeFinalize.required')}</span>
              <DateField
                kind="datetime"
                size="l"
                full
                required
                className="mt-1 h-12 max-md:h-12"
                ariaLabel={t('cashDialog.safeFinalize.nextReviewLabel')}
                invalid={reviewAtInvalid}
                value={nextReviewAt}
                disabled={working || commandRecorded || outcomeUncertain}
                onChange={setNextReviewAt}
              />
              <span className="mt-1 block text-xs leading-relaxed text-content-secondary">
                {t('cashDialog.safeFinalize.nextReviewHint')}
              </span>
              <ReservedSlot heightClass="h-6">{reviewAtInvalid && (
                <span data-no-jump="reserved" role="alert" className="mt-1 block text-sm font-semibold accent-red">
                  {t('cashDialog.safeFinalize.nextReviewInvalid')}
                </span>
              )}</ReservedSlot>
            </label>
          )}

          <label className="block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.safeFinalize.reasonLabel')}</span>
            <textarea
              aria-label={t('cashDialog.safeFinalize.reasonLabel')}
              maxLength={REASON_MAX_LENGTH}
              value={reason}
              disabled={working || commandRecorded || outcomeUncertain}
              onChange={(event) => setReason(event.target.value)}
              className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface p-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              placeholder={t('cashDialog.safeFinalize.reasonPlaceholder')}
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

          <ReservedSlot heightClass="h-12">{commandError && (
            <div data-no-jump="reserved" role="alert" className="rounded-lg border accent-red-border accent-red-bg px-3 py-2 text-sm font-semibold accent-red">
              {commandError}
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
