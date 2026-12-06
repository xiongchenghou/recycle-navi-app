import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { cashControlApi } from '../../api/cashControl';
import { getApiErrorMessage, isCashCommandOutcomeUncertain } from '../../api/client';
import { operatorApi } from '../../api/statistics';
import { useCashCommandKey } from '../../hooks/useCashCommandKey';
import type { Operator } from '../../types';
import type { CashPrimaryTask } from '../../types/cashControl';
import { useI18n } from '../../i18n/useI18n';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { Button, Modal } from '../ui';
import CashCommandOperatorNotice, { useCashCommandOperatorIdentity } from './CashCommandOperatorNotice';
import { useCashCommandOutcomeGuard } from './useCashCommandOutcomeGuard';
import ReservedSlot from '../ui/ReservedSlot';
import SelectField from '../ui/SelectField';

type CashBaselineDialogProps = {
  task: CashPrimaryTask;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
};

const PIN_PATTERN = /^[0-9]{4}$/;
const REASON_MAX_LENGTH = 2_000;

export default function CashBaselineDialog({
  task,
  onClose,
  onCompleted,
}: CashBaselineDialogProps) {
  const { t } = useI18n();
  const [operators, setOperators] = useState<Operator[]>([]);
  const [operatorsLoading, setOperatorsLoading] = useState(false);
  const [purchaseOperatorId, setPurchaseOperatorId] = useState('');
  const [pettyOperatorId, setPettyOperatorId] = useState('');
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [working, setWorking] = useState(false);
  const [commandRecorded, setCommandRecorded] = useState(false);
  const [outcomeUncertain, setOutcomeUncertain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { getKey, markSucceeded, discardDraft } = useCashCommandKey();
  const { operatorName, hasKnownOperator } = useCashCommandOperatorIdentity();
  useCashCommandOutcomeGuard(outcomeUncertain);
  const validTarget = task.primaryAction === 'START_BASELINE'
    && task.target.kind === 'WORKSPACE';
  // 同一人が両方の現物箱を持ってよい（大王の裁定 2026-09-01:「每天这些资金都是一个人管理的」）。
  // 職務分離を前提にした「別々の担当者」の強制は、実態に無い統制で初期設定を止めるだけだった。
  const normalizedReason = reason.trim();
  const pinValid = PIN_PATTERN.test(pin);

  useEffect(() => {
    if (!validTarget) return;
    let active = true;
    setOperatorsLoading(true);
    operatorApi.getAll()
      .then((response) => {
        if (active) setOperators(response.data);
      })
      .catch((requestError) => {
        if (active) {
          setError(getApiErrorMessage(requestError, t('cashDialog.baseline.fetchOperatorsFailed')));
        }
      })
      .finally(() => {
        if (active) setOperatorsLoading(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [validTarget]);

  const canSubmit = useMemo(() => validTarget
    && !operatorsLoading
    && !working
    && !commandRecorded
    && hasKnownOperator
    && purchaseOperatorId !== ''
    && pettyOperatorId !== ''
    && normalizedReason !== ''
    && normalizedReason.length <= REASON_MAX_LENGTH
    && pinValid, [
    operatorsLoading,
    commandRecorded,
    hasKnownOperator,
    pettyOperatorId,
    normalizedReason,
    purchaseOperatorId,
    pinValid,
    validTarget,
    working,
  ]);

  const close = () => {
    discardDraft();
    onClose();
  };

  const requestClose = () => {
    if (!working && !outcomeUncertain) close();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit) return;
    setWorking(true);
    setError(null);
    let recorded = false;
    try {
      await cashControlApi.startBaseline(
        {
          purchaseCustodianOperatorId: Number(purchaseOperatorId),
          pettyCustodianOperatorId: Number(pettyOperatorId),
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
        setError(t('cashDialog.baseline.recordedButUpdateFailed'));
      } else if (isCashCommandOutcomeUncertain(requestError)) {
        setOutcomeUncertain(true);
        setError(t('cashDialog.outcomeUncertain'));
      } else {
        setOutcomeUncertain(false);
        setError(getApiErrorMessage(requestError, t('cashDialog.baseline.recordFailed')));
      }
    } finally {
      setWorking(false);
    }
  };

  const submitLabel = commandRecorded
    ? t('cashDialog.baseline.settled')
    : working
      ? t('cashDialog.baseline.settling')
      : error
        ? t('cashDialog.retry')
        : t('cashDialog.baseline.submitCta');

  return (
    <Modal
      title={t('cashDialog.baseline.title')}
      ariaLabel={t('cashDialog.baseline.title')}
      maxWidth="max-w-2xl"
      mobileFull
      onClose={requestClose}
    >
      {!validTarget ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{t('cashDialog.baseline.cannotConfirmTarget')}</p>
            <p className="mt-1 text-sm text-content-secondary">
              {t('cashDialog.baseline.retryLaterNotice')}
            </p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>
            {t('cashDialog.close')}
          </Button>
        </div>
      ) : (
        <form
          className="space-y-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-5"
          onSubmit={submit}
        >
          <div className="rounded-xl border border-line bg-surface-alt p-4">
            <p className="font-bold text-content">{task.label}</p>
            <p className="mt-1 text-sm leading-relaxed text-content-secondary">
              {task.explanation}
            </p>
          </div>

          <div className="rounded-xl border accent-amber-border accent-amber-bg p-4 text-sm leading-relaxed accent-amber">
            {t('cashDialog.baseline.jstNotice')}
          </div>

          <div className="rounded-xl border border-line p-4 text-sm leading-relaxed text-content-secondary">
            {t('cashDialog.baseline.scopeNotice')}
          </div>

          <CashCommandOperatorNotice
            operatorName={operatorName}
            hasKnownOperator={hasKnownOperator}
          />

          <div className="grid gap-4 md:grid-cols-2">
            <label className="block">
              <span className="text-sm font-semibold text-content">
                {t('cashDialog.baseline.boxAOperatorLabel')}
              </span>
              <SelectField
                aria-label={t('cashDialog.baseline.boxAOperatorLabel')}
                value={purchaseOperatorId}
                disabled={operatorsLoading || working || commandRecorded || outcomeUncertain}
                onChange={(event) => setPurchaseOperatorId(event.target.value)}
                className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="">{t('cashDialog.custody.selectPlaceholder')}</option>
                {operators.map((operator) => (
                  <option key={operator.id} value={operator.id}>{operator.name}</option>
                ))}
              </SelectField>
            </label>

            <label className="block">
              <span className="text-sm font-semibold text-content">
                {t('cashDialog.baseline.boxBOperatorLabel')}
              </span>
              <SelectField
                aria-label={t('cashDialog.baseline.boxBOperatorLabel')}
                value={pettyOperatorId}
                disabled={operatorsLoading || working || commandRecorded || outcomeUncertain}
                onChange={(event) => setPettyOperatorId(event.target.value)}
                className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              >
                <option value="">{t('cashDialog.custody.selectPlaceholder')}</option>
                {operators.map((operator) => (
                  <option key={operator.id} value={operator.id}>{operator.name}</option>
                ))}
              </SelectField>
            </label>
          </div>

          <label className="block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.baseline.reasonLabel')}</span>
            <textarea
              aria-label={t('cashDialog.baseline.reasonLabel')}
              maxLength={REASON_MAX_LENGTH}
              value={reason}
              disabled={working || commandRecorded || outcomeUncertain}
              onChange={(event) => setReason(event.target.value)}
              className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface p-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              placeholder={t('cashDialog.baseline.reasonPlaceholder')}
            />
          </label>

          <label className="block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.baseline.currentPinLabel')}</span>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              aria-label={t('cashDialog.baseline.currentPinLabel')}
              value={pin}
              disabled={working || commandRecorded}
              onChange={(event) => setPin(
                toHalfWidthNum(event.target.value).replace(/[^0-9]/g, '').slice(0, 12),
              )}
              className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
            />
          </label>

          <ReservedSlot heightClass="h-12">{error && (
            <div data-no-jump="reserved" role="alert" className="rounded-lg border accent-red-border accent-red-bg px-3 py-2 text-sm font-semibold accent-red">
              {error}
            </div>
          )}</ReservedSlot>

          <div className="grid grid-cols-[minmax(88px,.35fr)_minmax(0,1fr)] gap-2">
            <Button type="button" variant="secondary" className="min-h-12" disabled={working || outcomeUncertain} onClick={requestClose}>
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
