import { useMemo, useState, type FormEvent } from 'react';
import { cashControlApi } from '../../api/cashControl';
import { getApiErrorMessage, isCashCommandOutcomeUncertain } from '../../api/client';
import { useCashCommandKey } from '../../hooks/useCashCommandKey';
import type { CashAccountTask, CashAllowedAction } from '../../types/cashControl';
import { useI18n } from '../../i18n/useI18n';
import type { CashPresentationT } from '../../utils/cashControlPresentation';
import type { TranslationKey } from '../../i18n';
import {
  CASH_DENOMINATION_FIELDS,
  cashDenominationTotal,
  emptyCashDenominationDraft,
  parseCashDenominationDraft,
  type CashDenominationField,
} from '../../utils/cashControlDenominations';
import { cashAccountPresentation, formatCashYen } from '../../utils/cashControlPresentation';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { Button, Modal } from '../ui';
import CashCommandOperatorNotice, { useCashCommandOperatorIdentity } from './CashCommandOperatorNotice';
import { useCashCommandOutcomeGuard } from './useCashCommandOutcomeGuard';
import ReservedSlot from '../ui/ReservedSlot';
import SelectField from '../ui/SelectField';

type MovementAction = Extract<
  CashAllowedAction,
  'TRANSFER_FROM_SAFE' | 'RECORD_EXTERNAL_CASH_IN' | 'RECORD_EXTERNAL_CASH_OUT'
>;

type ExternalLocation = 'BANK' | 'OTHER_WALLET';

type CashMovementDialogProps = {
  action: CashAllowedAction;
  account: CashAccountTask;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
};

const MOVEMENT_ACTIONS = new Set<CashAllowedAction>([
  'TRANSFER_FROM_SAFE',
  'RECORD_EXTERNAL_CASH_IN',
  'RECORD_EXTERNAL_CASH_OUT',
]);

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

const ACTION_TITLE_KEYS: Record<MovementAction, TranslationKey> = {
  TRANSFER_FROM_SAFE: 'cashDialog.movement.actionTitle.transferFromSafe',
  RECORD_EXTERNAL_CASH_IN: 'cashDialog.movement.actionTitle.externalIn',
  RECORD_EXTERNAL_CASH_OUT: 'cashDialog.movement.actionTitle.externalOut',
};

const EXTERNAL_LOCATION_KEYS: Record<ExternalLocation, TranslationKey> = {
  BANK: 'cashDialog.movement.externalLocation.bank',
  OTHER_WALLET: 'cashDialog.movement.externalLocation.otherWallet',
};

function accountLabel(account: CashAccountTask, t: CashPresentationT): string {
  const presentation = cashAccountPresentation(account.accountCode, t);
  return presentation.physicalBox ? `${presentation.name}（${presentation.physicalBox}）` : presentation.name;
}

function isMovementAction(action: CashAllowedAction): action is MovementAction {
  return MOVEMENT_ACTIONS.has(action);
}

function isExternalLocation(value: string): value is ExternalLocation {
  return value === 'BANK' || value === 'OTHER_WALLET';
}

function isValidTarget(action: CashAllowedAction, account: CashAccountTask): boolean {
  if (!isMovementAction(action) || !account.allowedActions.includes(action)) return false;
  if (action === 'TRANSFER_FROM_SAFE') {
    return account.accountCode === 'PURCHASE_DRAWER' || account.accountCode === 'PETTY_CASH';
  }
  return account.accountCode === 'SAFE_RESERVE';
}

export default function CashMovementDialog({
  action,
  account,
  onClose,
  onCompleted,
}: CashMovementDialogProps) {
  const { t } = useI18n();
  const [stage, setStage] = useState<'EDIT' | 'CONFIRM'>('EDIT');
  const [draft, setDraft] = useState(emptyCashDenominationDraft);
  const [externalLocation, setExternalLocation] = useState('');
  const [externalReference, setExternalReference] = useState('');
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [working, setWorking] = useState(false);
  const [commandRecorded, setCommandRecorded] = useState(false);
  const [outcomeUncertain, setOutcomeUncertain] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { getKey, markSucceeded, discardDraft } = useCashCommandKey();
  const { operatorName, hasKnownOperator } = useCashCommandOperatorIdentity();
  useCashCommandOutcomeGuard(outcomeUncertain);

  const validTarget = isValidTarget(action, account);
  const movementAction = isMovementAction(action) ? action : null;
  const transferMode = movementAction === 'TRANSFER_FROM_SAFE';
  const parsedInput = useMemo(() => {
    const parsed = parseCashDenominationDraft(draft);
    if (!parsed.ok) return { ok: false as const };
    try {
      return {
        ok: true as const,
        denominations: parsed.denominations,
        total: cashDenominationTotal(parsed.denominations),
      };
    } catch {
      return { ok: false as const };
    }
  }, [draft]);
  const positiveTotal = parsedInput.ok && parsedInput.total > 0;
  const externalLocationReady = transferMode || isExternalLocation(externalLocation);
  const externalReferenceReady = transferMode || externalReference.trim() !== '';
  const canConfirm =
    validTarget &&
    parsedInput.ok &&
    positiveTotal &&
    externalLocationReady &&
    externalReferenceReady &&
    reason.trim() !== '' &&
    hasKnownOperator &&
    !working;
  const canSubmit = stage === 'CONFIRM' && canConfirm && pin.length === 4 && !commandRecorded;

  const destinationName = accountLabel(account, t);
  const externalName = isExternalLocation(externalLocation)
    ? t(EXTERNAL_LOCATION_KEYS[externalLocation])
    : t('cashDialog.movement.externalUnselected');
  const direction =
    movementAction === 'RECORD_EXTERNAL_CASH_IN'
      ? {
          fromLabel: t('cashDialog.movement.fromInLabel'),
          fromName: externalName,
          toLabel: t('cashDialog.movement.toInLabel'),
          toName: destinationName,
        }
      : movementAction === 'RECORD_EXTERNAL_CASH_OUT'
        ? {
            fromLabel: t('cashDialog.movement.fromOutLabel'),
            fromName: destinationName,
            toLabel: t('cashDialog.movement.toOutLabel'),
            toName: externalName,
          }
        : {
            fromLabel: t('cashDialog.movement.fromOutLabel'),
            fromName: cashAccountPresentation('SAFE_RESERVE', t).name,
            toLabel: t('cashDialog.movement.toInLabel'),
            toName: destinationName,
          };

  const close = () => {
    discardDraft();
    onClose();
  };

  const requestClose = () => {
    if (!working && !outcomeUncertain) close();
  };

  const updateQuantity = (field: CashDenominationField, rawValue: string) => {
    if (outcomeUncertain) return;
    const normalized = toHalfWidthNum(rawValue)
      .replace(/[^0-9]/g, '')
      .slice(0, 12);
    setDraft((current) => ({ ...current, [field]: normalized }));
  };

  const showConfirmation = (event: FormEvent) => {
    event.preventDefault();
    if (!canConfirm) return;
    setError(null);
    setStage('CONFIRM');
  };

  const editAgain = () => {
    if (working || outcomeUncertain) return;
    setPin('');
    setError(null);
    discardDraft();
    setStage('EDIT');
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || !parsedInput.ok || movementAction == null) return;
    setWorking(true);
    setError(null);
    let recorded = false;
    try {
      if (movementAction === 'TRANSFER_FROM_SAFE') {
        await cashControlApi.transfer(
          {
            toAccount: account.accountCode as 'PURCHASE_DRAWER' | 'PETTY_CASH',
            denominations: parsedInput.denominations,
            pin,
            reason: reason.trim(),
          },
          getKey()
        );
      } else {
        await cashControlApi.externalCash(
          {
            direction: movementAction === 'RECORD_EXTERNAL_CASH_IN' ? 'IN' : 'OUT',
            source: externalLocation,
            externalReference: externalReference.trim(),
            denominations: parsedInput.denominations,
            pin,
            reason: reason.trim(),
          },
          getKey()
        );
      }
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
        setError(t('cashDialog.movement.recordedButUpdateFailed'));
      } else if (isCashCommandOutcomeUncertain(requestError)) {
        setOutcomeUncertain(true);
        setError(t('cashDialog.outcomeUncertain'));
      } else {
        setOutcomeUncertain(false);
        setError(getApiErrorMessage(requestError, t('cashDialog.movement.recordFailed')));
      }
    } finally {
      setWorking(false);
    }
  };

  const submitLabel = commandRecorded
    ? t('cashDialog.recorded')
    : working
      ? t('cashDialog.movement.recording')
      : outcomeUncertain
        ? t('cashDialog.movement.retrySame')
        : error
          ? t('cashDialog.retry')
          : t('cashDialog.movement.submitCta');
  const closeInsteadOfEdit = commandRecorded;

  const title = movementAction ? t(ACTION_TITLE_KEYS[movementAction]) : t('cashDialog.movement.defaultTitle');

  return (
    <Modal title={title} ariaLabel={title} maxWidth="max-w-2xl" mobileFull onClose={requestClose}>
      <div className="px-4 pt-4 md:px-5 md:pt-5">
        <CashCommandOperatorNotice operatorName={operatorName} hasKnownOperator={hasKnownOperator} />
      </div>
      {!validTarget || movementAction == null ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{t('cashDialog.movement.cannotConfirmTarget')}</p>
            <p className="mt-1 text-sm text-content-secondary">
              {t('cashDialog.movement.targetChangedNotice')}
            </p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>
            {t('cashDialog.close')}
          </Button>
        </div>
      ) : stage === 'EDIT' ? (
        <form
          className="flex min-h-0 flex-col p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-5"
          onSubmit={showConfirmation}
        >
          <div className="rounded-xl border border-line bg-surface-alt p-4">
            <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
              <dt className="text-content-secondary">{direction.fromLabel}</dt>
              <dd className="font-bold text-content">{direction.fromName}</dd>
              <dt className="text-content-secondary">{direction.toLabel}</dt>
              <dd className="font-bold text-content">{direction.toName}</dd>
            </dl>
            <p className="mt-3 border-t border-line pt-3 text-xs leading-relaxed text-content-secondary">
              {t('cashDialog.movement.denominationNotice')}
            </p>
          </div>

          {!transferMode && (
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <label className="block">
                <span className="text-sm font-semibold text-content">{t('cashDialog.movement.externalLocationLabel')}</span>
                <SelectField
                  aria-label={t('cashDialog.movement.externalLocationLabel')}
                  value={externalLocation}
                  disabled={outcomeUncertain}
                  onChange={(event) => setExternalLocation(event.target.value)}
                  className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                >
                  <option value="">{t('cashDialog.custody.selectPlaceholder')}</option>
                  <option value="BANK">{t('cashDialog.movement.externalLocation.bank')}</option>
                  <option value="OTHER_WALLET">{t('cashDialog.movement.externalLocation.otherWallet')}</option>
                </SelectField>
              </label>
              <label className="block">
                <span className="text-sm font-semibold text-content">{t('cashDialog.movement.referenceLabel')}</span>
                <input
                  aria-label={t('cashDialog.movement.referenceLabel')}
                  value={externalReference}
                  disabled={outcomeUncertain}
                  onChange={(event) => setExternalReference(event.target.value.slice(0, 160))}
                  maxLength={160}
                  className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                  placeholder={t('cashDialog.movement.referencePlaceholder')}
                />
              </label>
            </div>
          )}

          <fieldset className="mt-4 min-h-0">
            <legend className="text-sm font-bold text-content">{t('cashDialog.movement.denomLegend')}</legend>
            <p className="mt-1 text-xs text-content-secondary">
              {t('cashDialog.movement.denomZeroNotice')}
            </p>
            <div className="mt-2 grid grid-cols-1 overflow-hidden rounded-xl border border-line sm:grid-cols-2">
              {CASH_DENOMINATION_FIELDS.map(({ field }) => {
                const label = t(DENOMINATION_LABEL_KEYS[field]);
                return (
                  <label
                    key={field}
                    className="grid min-h-[60px] grid-cols-[minmax(92px,1fr)_112px] items-center gap-3 border-b border-line px-3 sm:[&:nth-last-child(-n+2)]:border-b-0 sm:odd:border-r"
                  >
                    <span className="font-semibold text-content">{label}</span>
                    <input
                      aria-label={t('cashDialog.count.piecesAria', { label })}
                      inputMode="numeric"
                      autoComplete="off"
                      value={draft[field]}
                      disabled={outcomeUncertain}
                      onChange={(event) => updateQuantity(field, event.target.value)}
                      className="min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-right text-base font-bold tabular-nums text-content outline-none placeholder:font-normal placeholder:text-content-tertiary focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                      placeholder={t('cashDialog.count.piecesPlaceholder')}
                    />
                  </label>
                );
              })}
            </div>
          </fieldset>

          <label className="mt-4 block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.movement.reasonLabel')}</span>
            <textarea
              aria-label={t('cashDialog.movement.reasonLabel')}
              value={reason}
              disabled={outcomeUncertain}
              onChange={(event) => setReason(event.target.value.slice(0, 2_000))}
              maxLength={2_000}
              className="mt-1 min-h-20 w-full rounded-lg border border-line bg-surface p-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              placeholder={t('cashDialog.movement.reasonPlaceholder')}
            />
          </label>

          <div className="mt-4 rounded-xl border border-line bg-surface-alt p-3">
            <div className="flex items-baseline justify-between gap-3">
              <span className="text-sm text-content-secondary">{t('cashDialog.movement.inputTotal')}</span>
              <strong className="text-xl tabular-nums text-content">
                {parsedInput.ok ? formatCashYen(parsedInput.total) : '—'}
              </strong>
            </div>
            {!parsedInput.ok && (
              <p className="mt-1 text-xs font-semibold accent-amber">{t('cashDialog.movement.needAllNine')}</p>
            )}
            {parsedInput.ok && !positiveTotal && (
              <p className="mt-1 text-xs font-semibold accent-amber">
                {t('cashDialog.movement.needPositiveTotal')}
              </p>
            )}
          </div>

          <div className="mt-4 grid grid-cols-[minmax(88px,.35fr)_minmax(0,1fr)] gap-2">
            <Button variant="secondary" className="min-h-12" onClick={requestClose}>
              {t('cashDialog.cancel')}
            </Button>
            <Button type="submit" className="min-h-12 font-bold" disabled={!canConfirm}>
              {t('cashDialog.movement.reviewCta')}
            </Button>
          </div>
        </form>
      ) : (
        <form
          className="space-y-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-5"
          onSubmit={(event) => void submit(event)}
        >
          <section aria-label={t('cashDialog.movement.reviewAriaLabel')} className="rounded-xl border border-line bg-surface-alt p-4">
            <h2 className="text-base font-extrabold text-content">{t('cashDialog.movement.finalCheckHeading')}</h2>
            <dl className="mt-3 grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm">
              <dt className="text-content-secondary">{direction.fromLabel}</dt>
              <dd className="font-bold text-content">{direction.fromName}</dd>
              <dt className="text-content-secondary">{direction.toLabel}</dt>
              <dd className="font-bold text-content">{direction.toName}</dd>
              <dt className="text-content-secondary">{t('cashDialog.movement.reasonLabel')}</dt>
              <dd className="min-w-0 break-words font-semibold text-content">{reason.trim()}</dd>
              {!transferMode && externalReference.trim() !== '' && (
                <>
                  <dt className="text-content-secondary">{t('cashDialog.movement.referenceDtLabel')}</dt>
                  <dd className="min-w-0 break-words font-semibold text-content">
                    {externalReference.trim()}
                  </dd>
                </>
              )}
            </dl>

            <div className="mt-4 overflow-hidden rounded-lg border border-line bg-surface">
              {CASH_DENOMINATION_FIELDS.map(({ field, value }) => {
                const quantity = parsedInput.ok ? parsedInput.denominations[field] : 0;
                return (
                  <div
                    key={field}
                    className="grid min-h-12 grid-cols-[minmax(92px,1fr)_72px_minmax(92px,1fr)] items-center gap-2 border-b border-line px-3 text-sm last:border-b-0"
                  >
                    <span className="font-semibold text-content">{t(DENOMINATION_LABEL_KEYS[field])}</span>
                    <span className="text-right font-bold tabular-nums text-content">{t('cashDialog.movement.pieceUnit', { n: quantity })}</span>
                    <span className="text-right tabular-nums text-content-secondary">
                      {formatCashYen(quantity * value)}
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="mt-4 flex items-baseline justify-between gap-3 border-t border-line pt-4">
              <span className="font-semibold text-content-secondary">{t('cashDialog.movement.serverTotalLabel')}</span>
              <strong className="text-2xl font-extrabold tabular-nums text-content">
                {parsedInput.ok ? formatCashYen(parsedInput.total) : '—'}
              </strong>
            </div>
          </section>

          <div className="rounded-xl border accent-amber-border accent-amber-bg p-3 text-sm leading-relaxed accent-amber">
            {t('cashDialog.movement.confirmNotice')}
          </div>

          <label className="block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.movement.currentPinLabel')}</span>
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              aria-label={t('cashDialog.movement.currentPinLabel')}
              value={pin}
              disabled={working || commandRecorded}
              maxLength={4}
              onChange={(event) =>
                setPin(
                  toHalfWidthNum(event.target.value)
                    .replace(/[^0-9]/g, '')
                    .slice(0, 4)
                )
              }
              className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface px-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 disabled:opacity-60"
              placeholder={t('cashDialog.pinPlaceholder')}
            />
          </label>

          <ReservedSlot heightClass="h-12">{error && (
            <div data-no-jump="reserved"
              role="alert"
              className="rounded-lg border accent-red-border accent-red-bg px-3 py-2 text-sm font-semibold accent-red"
            >
              {error}
            </div>
          )}</ReservedSlot>

          <div className="grid grid-cols-[minmax(88px,.35fr)_minmax(0,1fr)] gap-2">
            <Button
              variant="secondary"
              className="min-h-12"
              disabled={working || outcomeUncertain}
              onClick={closeInsteadOfEdit ? requestClose : editAgain}
            >
              {outcomeUncertain ? t('cashDialog.close') : closeInsteadOfEdit ? t('cashDialog.close') : t('cashDialog.movement.editAgain')}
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
