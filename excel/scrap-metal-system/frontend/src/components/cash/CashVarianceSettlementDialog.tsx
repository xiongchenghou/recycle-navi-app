import { useEffect, useMemo, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import { cashControlApi } from '../../api/cashControl';
import { getApiErrorMessage, isCashCommandOutcomeUncertain } from '../../api/client';
import { operatorApi } from '../../api/statistics';
import { useCashCommandKey } from '../../hooks/useCashCommandKey';
import type { Operator } from '../../types';
import type {
  CashDenominations,
  CashPrimaryTask,
  VarianceSettlementContext,
  VarianceSettlementRequest,
} from '../../types/cashControl';
import { useI18n } from '../../i18n/useI18n';
import type { TranslationKey } from '../../i18n';
import {
  CASH_DENOMINATION_FIELDS,
  cashDenominationTotal,
  emptyCashDenominationDraft,
  parseCashDenominationDraft,
  type CashDenominationDraft,
  type CashDenominationField,
} from '../../utils/cashControlDenominations';
import { cashAccountPresentation, formatCashYen } from '../../utils/cashControlPresentation';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { Button, Modal } from '../ui';
import CashCommandOperatorNotice, { useCashCommandOperatorIdentity } from './CashCommandOperatorNotice';
import { useCashCommandOutcomeGuard } from './useCashCommandOutcomeGuard';
import ReservedSlot from '../ui/ReservedSlot';
import SelectField from '../ui/SelectField';

type CashVarianceSettlementDialogProps = {
  task: CashPrimaryTask;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
};

type ProviderMode = '' | 'OPERATOR' | 'EXTERNAL';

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

function validId(value: number | undefined): value is number {
  return Number.isSafeInteger(value) && (value ?? 0) > 0;
}

function validMoney(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0;
}

function validDenominations(value: CashDenominations | null | undefined): value is CashDenominations {
  return value != null && CASH_DENOMINATION_FIELDS.every(({ field }) => (
    Number.isSafeInteger(value[field]) && value[field] >= 0 && value[field] <= 2_147_483_647
  ));
}

function validContext(
  context: VarianceSettlementContext | null,
  sessionId: string,
  accountCode: string,
): context is VarianceSettlementContext {
  if (context == null) return false;
  if (context.sessionId !== sessionId || context.accountCode !== accountCode) return false;
  if (context.varianceKind !== 'SHORTAGE' && context.varianceKind !== 'OVERAGE') return false;
  if (!validMoney(context.expectedTotal) || !validMoney(context.actualTotal)) return false;
  if (!Number.isSafeInteger(context.absoluteVariance) || context.absoluteVariance <= 0) return false;
  if (!validDenominations(context.acceptedDenominations)) return false;
  if (!Array.isArray(context.allowedActions)) return false;
  if (context.currentCustodian != null && !validId(context.currentCustodian.operatorId)) return false;
  return true;
}

function DenominationInputs({
  legend,
  ariaPrefix,
  draft,
  setDraft,
  disabled,
}: {
  legend: string;
  ariaPrefix: string;
  draft: CashDenominationDraft;
  setDraft: Dispatch<SetStateAction<CashDenominationDraft>>;
  disabled: boolean;
}) {
  const { t } = useI18n();
  return (
    <fieldset className="rounded-xl border border-line" aria-label={legend}>
      <legend className="ml-3 px-1 text-sm font-bold text-content">{legend}</legend>
      <p className="px-3 pb-2 text-xs leading-relaxed text-content-secondary">
        {t('cashDialog.movement.denomZeroNotice')}
      </p>
      <div className="grid grid-cols-1 overflow-hidden border-t border-line sm:grid-cols-2">
        {CASH_DENOMINATION_FIELDS.map(({ field }) => {
          const label = t(DENOMINATION_LABEL_KEYS[field]);
          return (
            <label
              key={field}
              className="grid min-h-[60px] grid-cols-[minmax(92px,1fr)_112px] items-center gap-3 border-b border-line px-3 sm:[&:nth-last-child(-n+2)]:border-b-0 sm:odd:border-r"
            >
              <span className="font-semibold text-content">{label}</span>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="off"
                maxLength={10}
                aria-label={t('cashDialog.count.piecesAria', { label: `${ariaPrefix}${label}` })}
                placeholder={t('cashDialog.count.piecesPlaceholder')}
                value={draft[field]}
                disabled={disabled}
                onChange={(event) => {
                  const normalized = toHalfWidthNum(event.target.value)
                    .replace(/[^0-9]/g, '')
                    .slice(0, 10);
                  setDraft((current) => ({ ...current, [field]: normalized }));
                }}
                className="min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-right text-base font-bold tabular-nums text-content outline-none placeholder:font-normal placeholder:text-content-tertiary focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
              />
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

function AcceptedCount({ denominations }: { denominations: CashDenominations }) {
  const { t } = useI18n();
  return (
    <div className="rounded-xl border border-line bg-surface-alt p-3">
      <p className="text-xs font-bold text-content">{t('cashDialog.variance.acceptedHeading')}</p>
      <dl className="mt-2 grid grid-cols-3 gap-2 sm:grid-cols-5">
        {CASH_DENOMINATION_FIELDS.map(({ field }) => (
          <div key={field} className="rounded-lg bg-surface px-2 py-2 text-right">
            <dt className="text-[11px] font-semibold text-content-secondary">
              {t(DENOMINATION_LABEL_KEYS[field])}
            </dt>
            <dd className="mt-0.5 font-extrabold tabular-nums text-content">
              {t('cashDialog.movement.pieceUnit', { n: denominations[field] })}
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export default function CashVarianceSettlementDialog({
  task,
  onClose,
  onCompleted,
}: CashVarianceSettlementDialogProps) {
  const { t } = useI18n();
  const validTarget = task.type === 'VARIANCE_SETTLEMENT_REQUIRED'
    && task.primaryAction === 'SETTLE_VARIANCE'
    && task.target.kind === 'COUNT_SESSION'
    && task.target.accountCode != null
    && task.target.accountCode !== 'SAFE_RESERVE'
    && task.target.countSessionId != null
    && task.target.countSessionId.trim() !== '';
  const sessionId = validTarget ? task.target.countSessionId ?? '' : '';
  const accountCode = validTarget ? task.target.accountCode ?? '' : '';
  const [loadRevision, setLoadRevision] = useState(0);
  const [loading, setLoading] = useState(validTarget);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [context, setContext] = useState<VarianceSettlementContext | null>(null);
  const [settlementDraft, setSettlementDraft] = useState(emptyCashDenominationDraft);
  const [finalDraft, setFinalDraft] = useState(emptyCashDenominationDraft);
  const [providerMode, setProviderMode] = useState<ProviderMode>('');
  const [operators, setOperators] = useState<Operator[]>([]);
  const [operatorsLoading, setOperatorsLoading] = useState(false);
  const [operatorsError, setOperatorsError] = useState<string | null>(null);
  const [providerOperatorId, setProviderOperatorId] = useState('');
  const [providerName, setProviderName] = useState('');
  const [sealNo, setSealNo] = useState('');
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
    if (!validTarget) return undefined;
    let active = true;
    setLoading(true);
    setLoadError(null);
    setContext(null);
    cashControlApi.getVarianceSettlementContext(sessionId)
      .then((response) => {
        if (active) setContext(response.data);
      })
      .catch((error) => {
        if (active) setLoadError(getApiErrorMessage(error, t('cashDialog.variance.fetchFailed')));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loadRevision, sessionId, validTarget]);

  const contextMatches = validContext(context, sessionId, accountCode);
  const serverAllows = contextMatches
    && context.allowedActions.includes('SETTLE_VARIANCE');
  const shortageContextReady = contextMatches && context.varianceKind === 'SHORTAGE';

  useEffect(() => {
    if (!shortageContextReady) return undefined;
    let active = true;
    setOperatorsLoading(true);
    setOperatorsError(null);
    setOperators([]);
    setProviderOperatorId('');
    operatorApi.getAll()
      .then((response) => {
        if (!active) return;
        const seen = new Set<number>();
        const activeOperators = (Array.isArray(response.data) ? response.data : [])
          .filter((operator) => {
            if (!validId(operator.id)
                || typeof operator.name !== 'string'
                || operator.name.trim() === ''
                || seen.has(operator.id)) {
              return false;
            }
            seen.add(operator.id);
            return true;
          });
        setOperators(activeOperators);
      })
      .catch((error) => {
        if (active) {
          setOperatorsError(getApiErrorMessage(error, t('cashDialog.variance.operatorsFetchFailed')));
        }
      })
      .finally(() => {
        if (active) setOperatorsLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shortageContextReady, sessionId]);

  const settlement = useMemo(
    () => parseCashDenominationDraft(settlementDraft),
    [settlementDraft],
  );
  const finalCount = useMemo(() => parseCashDenominationDraft(finalDraft), [finalDraft]);
  const settlementTotal = settlement.ok ? cashDenominationTotal(settlement.denominations) : null;
  const finalTotal = finalCount.ok ? cashDenominationTotal(finalCount.denominations) : null;
  const selectedActiveOperator = providerOperatorId === ''
    ? undefined
    : operators.find((operator) => String(operator.id) === providerOperatorId);
  const currentCustodianIsActive = contextMatches
    && context.currentCustodian != null
    && operators.some((operator) => operator.id === context.currentCustodian?.operatorId);
  const movementTotalMatches = contextMatches
    && settlementTotal === context.absoluteVariance;
  const finalTotalMatches = contextMatches
    && finalTotal === context.expectedTotal;
  const denominationVectorMatches = contextMatches
    && settlement.ok
    && finalCount.ok
    && CASH_DENOMINATION_FIELDS.every(({ field }) => {
      const accepted = context.acceptedDenominations[field];
      const movement = settlement.denominations[field];
      const expectedFinal = context.varianceKind === 'SHORTAGE'
        ? accepted + movement
        : accepted - movement;
      return expectedFinal >= 0
        && expectedFinal <= 2_147_483_647
        && finalCount.denominations[field] === expectedFinal;
    });
  const inputComplete = settlement.ok && finalCount.ok;
  const inputConsistent = inputComplete
    && movementTotalMatches
    && finalTotalMatches
    && denominationVectorMatches;
  const providerReady = contextMatches && context.varianceKind === 'OVERAGE'
    ? sealNo.trim() !== '' && sealNo.trim().length <= 80
    : providerMode === 'OPERATOR'
      ? selectedActiveOperator != null
      : providerMode === 'EXTERNAL'
        && providerName.trim() !== ''
        && providerName.trim().length <= 100;
  const pinValid = /^\d{4}$/.test(pin);
  const reasonValid = reason.trim() !== '' && reason.trim().length <= 2_000;
  const canSubmit = serverAllows
    && inputConsistent
    && providerReady
    && reasonValid
    && pinValid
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
    if (!canSubmit || !contextMatches || !settlement.ok || !finalCount.ok) return;
    setWorking(true);
    setCommandError(null);
    let recorded = false;
    try {
      const requestBase = {
        settlementDenominations: settlement.denominations,
        finalDenominations: finalCount.denominations,
        reason: reason.trim(),
        pin,
      };
      let command: VarianceSettlementRequest;
      if (context.varianceKind === 'OVERAGE') {
        command = { ...requestBase, sealNo: sealNo.trim() };
      } else if (providerMode === 'OPERATOR' && selectedActiveOperator != null) {
        command = { ...requestBase, fundsProviderOperatorId: selectedActiveOperator.id };
      } else if (providerMode === 'EXTERNAL') {
        command = { ...requestBase, fundsProviderName: providerName.trim() };
      } else {
        return;
      }
      await cashControlApi.settleVariance(sessionId, command, getKey());
      recorded = true;
      setOutcomeUncertain(false);
      markSucceeded();
      setCommandRecorded(true);
      setPin('');
      await onCompleted();
      onClose();
    } catch (error) {
      setPin('');
      if (recorded) {
        setCommandError(t('cashDialog.variance.recordedButUpdateFailed'));
      } else if (isCashCommandOutcomeUncertain(error)) {
        setOutcomeUncertain(true);
        setCommandError(t('cashDialog.outcomeUncertain'));
      } else {
        setOutcomeUncertain(false);
        setCommandError(getApiErrorMessage(error, t('cashDialog.variance.recordFailed')));
      }
    } finally {
      setWorking(false);
    }
  };

  const title = t('cashDialog.variance.title');
  const movementLegend = contextMatches && context.varianceKind === 'OVERAGE'
    ? t('cashDialog.variance.movementLegendOverage')
    : t('cashDialog.variance.movementLegendShortage');
  const movementPrefix = contextMatches && context.varianceKind === 'OVERAGE'
    ? t('cashDialog.variance.movementPrefixOverage')
    : t('cashDialog.variance.movementPrefixShortage');

  return (
    <Modal title={title} ariaLabel={title} maxWidth="max-w-4xl" mobileFull onClose={requestClose}>
      {!validTarget ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{t('cashDialog.variance.cannotConfirmTarget')}</p>
            <p className="mt-1 text-sm text-content-secondary">{t('cashDialog.variance.retryNotice')}</p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>{t('cashDialog.close')}</Button>
        </div>
      ) : loading ? (
        <div role="status" className="p-6 text-center text-sm font-semibold text-content-secondary">
          {t('cashDialog.variance.checking')}
        </div>
      ) : loadError ? (
        <div className="space-y-4 p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{loadError}</p>
            <p className="mt-1 text-sm text-content-secondary">{t('cashDialog.variance.cannotSubmitUnconfirmed')}</p>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button variant="secondary" className="min-h-12" onClick={close}>{t('cashDialog.close')}</Button>
            <Button className="min-h-12" onClick={() => setLoadRevision((value) => value + 1)}>{t('cashDialog.reload')}</Button>
          </div>
        </div>
      ) : !contextMatches ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{t('cashDialog.variance.cannotConfirmTarget')}</p>
            <p className="mt-1 text-sm text-content-secondary">{t('cashDialog.variance.contextChangedDetail')}</p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>{t('cashDialog.close')}</Button>
        </div>
      ) : !serverAllows ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-amber-border accent-amber-bg p-4">
            <p className="font-bold accent-amber">{t('cashDialog.variance.cannotSettleNow')}</p>
            <p className="mt-1 text-sm text-content-secondary">
              {context.blockingReason ?? t('cashDialog.variance.blockedDefault')}
            </p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>{t('cashDialog.close')}</Button>
        </div>
      ) : (
        <form className="space-y-5 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-5" onSubmit={(event) => void submit(event)}>
          <CashCommandOperatorNotice
            operatorName={operatorName}
            hasKnownOperator={hasKnownOperator}
          />

          <section className="rounded-xl border border-line bg-surface-alt p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-content-secondary">
                  {cashAccountPresentation(context.accountCode, t).name}
                </p>
                <p className="mt-1 text-xl font-extrabold text-content">
                  {context.varianceKind === 'SHORTAGE' ? t('cashDialog.variance.shortageLabel') : t('cashDialog.variance.overageLabel')}
                </p>
              </div>
              <p className="text-xl font-extrabold tabular-nums text-content">
                {context.varianceKind === 'SHORTAGE' ? t('cashDialog.variance.shortageAmountLabel') : t('cashDialog.variance.overageAmountLabel')} {formatCashYen(context.absoluteVariance)}
              </p>
            </div>
            <div className="mt-3 grid grid-cols-1 gap-2 border-t border-line pt-3 text-sm sm:grid-cols-2">
              <p>{t('cashDialog.variance.bookBalance')} <strong className="tabular-nums text-content">{formatCashYen(context.expectedTotal)}</strong></p>
              <p>{t('cashDialog.variance.countResult')} <strong className="tabular-nums text-content">{formatCashYen(context.actualTotal)}</strong></p>
            </div>
            <p className="mt-3 text-xs leading-relaxed text-content-secondary">
              {t('cashDialog.variance.serverConfirmedNotice')}
            </p>
          </section>

          <AcceptedCount denominations={context.acceptedDenominations} />

          <DenominationInputs
            legend={movementLegend}
            ariaPrefix={movementPrefix}
            draft={settlementDraft}
            setDraft={setSettlementDraft}
            disabled={working || commandRecorded || outcomeUncertain}
          />
          <p className="text-right text-sm text-content-secondary">
            {t('cashDialog.variance.movementInputTotal')} <strong className="tabular-nums text-content">{settlementTotal == null ? t('cashDialog.variance.incomplete') : formatCashYen(settlementTotal)}</strong>
          </p>

          {context.varianceKind === 'SHORTAGE' ? (
            <fieldset className="rounded-xl border border-line p-4">
              <legend className="px-1 text-sm font-bold text-content">{t('cashDialog.variance.shortageProviderLegend')}</legend>
              <p className="mt-1 text-xs leading-relaxed text-content-secondary">
                {t('cashDialog.variance.shortageProviderExplain')}
              </p>
              <div className="mt-1 space-y-2">
                <label className="flex min-h-12 items-center gap-3 rounded-lg border border-line px-3">
                  <input
                    type="radio"
                    name="provider"
                    checked={providerMode === 'OPERATOR'}
                    disabled={working || commandRecorded || outcomeUncertain}
                    onChange={() => setProviderMode('OPERATOR')}
                  />
                  <span className="font-semibold text-content">{t('cashDialog.variance.chooseOperator')}</span>
                </label>

                {providerMode === 'OPERATOR' && (
                  <div className="space-y-2 rounded-lg bg-surface-alt p-3">
                    <label className="block">
                      <span className="text-sm font-semibold text-content">{t('cashDialog.variance.activeOperatorLabel')}</span>
                      <SelectField
                        aria-label={t('cashDialog.variance.activeOperatorLabel')}
                        value={providerOperatorId}
                        disabled={operatorsLoading || working || commandRecorded || outcomeUncertain}
                        onChange={(event) => setProviderOperatorId(event.target.value)}
                        className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
                      >
                        <option value="">
                          {operatorsLoading ? t('cashDialog.variance.loadingOperators') : t('cashDialog.custody.selectPlaceholder')}
                        </option>
                        {operators.map((operator) => (
                          <option key={operator.id} value={operator.id}>
                            {operator.name}
                            {context.currentCustodian?.operatorId === operator.id
                              ? t('cashDialog.variance.currentHolderSuffix')
                              : ''}
                          </option>
                        ))}
                      </SelectField>
                    </label>
                    <ReservedSlot heightClass="h-10">{operatorsError && (
                      <p data-no-jump="reserved" role="alert" className="text-sm font-semibold accent-red">
                        {operatorsError}{t('cashDialog.variance.operatorsErrorSuffix')}
                      </p>
                    )}</ReservedSlot>
                    {!operatorsLoading
                      && operatorsError == null
                      && context.currentCustodian != null
                      && !currentCustodianIsActive && (
                        <p className="text-xs leading-relaxed accent-amber">
                          {t('cashDialog.variance.currentCustodianNotActive', { name: context.currentCustodian.name })}
                        </p>
                    )}
                  </div>
                )}

                <label className="flex min-h-12 items-center gap-3 rounded-lg border border-line px-3">
                  <input
                    type="radio"
                    name="provider"
                    checked={providerMode === 'EXTERNAL'}
                    disabled={working || commandRecorded || outcomeUncertain}
                    onChange={() => setProviderMode('EXTERNAL')}
                  />
                  <span className="font-semibold text-content">{t('cashDialog.variance.externalProviderChoice')}</span>
                </label>
                {providerMode === 'EXTERNAL' && (
                  <label className="block">
                    <span className="text-sm font-semibold text-content">{t('cashDialog.variance.externalProviderNameLabel')}</span>
                    <input
                      aria-label={t('cashDialog.variance.externalProviderNameLabel')}
                      value={providerName}
                      disabled={working || commandRecorded || outcomeUncertain}
                      maxLength={100}
                      onChange={(event) => setProviderName(event.target.value.slice(0, 100))}
                      className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </label>
                )}
              </div>
            </fieldset>
          ) : (
            <label className="block rounded-xl border border-line p-4">
              <span className="text-sm font-semibold text-content">{t('cashDialog.variance.sealNoLabel')}</span>
              <input
                aria-label={t('cashDialog.variance.sealNoLabel')}
                value={sealNo}
                disabled={working || commandRecorded || outcomeUncertain}
                maxLength={80}
                onChange={(event) => setSealNo(event.target.value.slice(0, 80))}
                className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                placeholder={t('cashDialog.variance.sealNoPlaceholder')}
              />
            </label>
          )}

          <DenominationInputs
            legend={t('cashDialog.variance.recountLegend')}
            ariaPrefix={t('cashDialog.variance.recountPrefix')}
            draft={finalDraft}
            setDraft={setFinalDraft}
            disabled={working || commandRecorded || outcomeUncertain}
          />
          <p className="text-right text-sm text-content-secondary">
            {t('cashDialog.variance.recountInputTotal')} <strong className="tabular-nums text-content">{finalTotal == null ? t('cashDialog.variance.incomplete') : formatCashYen(finalTotal)}</strong>
          </p>

          <ReservedSlot heightClass="h-28">{inputComplete && !inputConsistent && (
            <div data-no-jump="reserved" role="status" className="rounded-xl border accent-amber-border accent-amber-bg p-3">
              <p className="text-sm font-bold accent-amber">{t('cashDialog.variance.preSubmitCheckTitle')}</p>
              <ul className="mt-1 list-disc space-y-1 pl-5 text-sm text-content-secondary">
                {!movementTotalMatches && (
                  <li>{t('cashDialog.variance.movementTotalMismatch', { amount: formatCashYen(context.absoluteVariance) })}</li>
                )}
                {!finalTotalMatches && (
                  <li>{t('cashDialog.variance.finalTotalMismatch', { amount: formatCashYen(context.expectedTotal) })}</li>
                )}
                {!denominationVectorMatches && (
                  <li>{t('cashDialog.variance.denomVectorMismatch')}</li>
                )}
              </ul>
              <p className="mt-2 text-xs leading-relaxed text-content-secondary">
                {t('cashDialog.variance.preSubmitCheckNotice')}
              </p>
            </div>
          )}</ReservedSlot>

          <label className="block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.variance.reasonLabel')}</span>
            <textarea
              aria-label={t('cashDialog.variance.reasonLabel')}
              value={reason}
              disabled={working || commandRecorded || outcomeUncertain}
              maxLength={2000}
              onChange={(event) => setReason(event.target.value.slice(0, 2000))}
              className="mt-1 min-h-20 w-full rounded-lg border border-line bg-surface p-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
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
              maxLength={12}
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
              {commandRecorded ? t('cashDialog.close') : t('cashDialog.cancel')}
            </Button>
            <Button type="submit" variant="danger" className="min-h-12 font-bold" disabled={!canSubmit}>
              {commandRecorded ? t('cashDialog.recorded') : working ? t('cashDialog.variance.confirming') : commandError ? t('cashDialog.retry') : t('cashDialog.variance.submitCta')}
            </Button>
          </div>
        </form>
      )}
    </Modal>
  );
}
