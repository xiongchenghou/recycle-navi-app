import { useState, type FormEvent } from 'react';
import { cashControlApi } from '../../api/cashControl';
import { getApiErrorMessage, isCashCommandOutcomeUncertain } from '../../api/client';
import { useCashCommandKey } from '../../hooks/useCashCommandKey';
import type { CashPrimaryTask, SpotCountResult } from '../../types/cashControl';
import { formatCashYen } from '../../utils/cashControlPresentation';
import { useI18n } from '../../i18n/useI18n';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { Button, Modal } from '../ui';
import CashCommandOperatorNotice, { useCashCommandOperatorIdentity } from './CashCommandOperatorNotice';
import { useCashCommandOutcomeGuard } from './useCashCommandOutcomeGuard';
import ReservedSlot from '../ui/ReservedSlot';

type CashSpotCountSettleDialogProps = {
  task: CashPrimaryTask;
  onClose: () => void;
  onCompleted: () => void | Promise<void>;
};

const PIN_PATTERN = /^[0-9]{4}$/;
const REASON_MAX_LENGTH = 2_000;

/**
 * 金庫の実査を確定する（V72）。月末確定と違い、締めない。
 *
 * 封印袋の照合も次回確認日時も出さないのは意図 —— あれらは「月の帳簿を閉じてよいか」の
 * 確認であって、「今いくら在るか」を帳簿へ反映するのには関係がない。ここで要るのは
 * 理由と管理者PINだけ（帳簿の金額が動くから）。
 *
 * 金額を先に見せないのも意図。差額の確認は確定後に結果として出す —— 先に出すと
 * 「帳簿に合わせて数え直す」ができてしまい、盲点検の意味が消える。
 */
export default function CashSpotCountSettleDialog({
  task,
  onClose,
  onCompleted,
}: CashSpotCountSettleDialogProps) {
  const { t } = useI18n();
  const validLocator = task.type === 'SAFE_ADMIN_APPROVAL_REQUIRED'
    && task.primaryAction === 'SETTLE_SAFE_SPOT_COUNT'
    && task.target.kind === 'COUNT_SESSION'
    && task.target.accountCode === 'SAFE_RESERVE'
    && task.target.countSessionId != null
    && task.target.countSessionId.trim() !== '';
  const sessionId = validLocator ? task.target.countSessionId ?? null : null;
  const [reason, setReason] = useState('');
  const [pin, setPin] = useState('');
  const [working, setWorking] = useState(false);
  const [result, setResult] = useState<SpotCountResult | null>(null);
  const [outcomeUncertain, setOutcomeUncertain] = useState(false);
  const [commandError, setCommandError] = useState<string | null>(null);
  const { getKey, markSucceeded, discardDraft } = useCashCommandKey();
  const { operatorName, hasKnownOperator } = useCashCommandOperatorIdentity();
  useCashCommandOutcomeGuard(outcomeUncertain);

  const normalizedReason = reason.trim();
  const canSubmit = validLocator
    && normalizedReason !== ''
    && normalizedReason.length <= REASON_MAX_LENGTH
    && PIN_PATTERN.test(pin)
    && hasKnownOperator
    && !working
    && result == null;

  const close = () => {
    discardDraft();
    onClose();
  };

  const requestClose = () => {
    if (!working && !outcomeUncertain) close();
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!canSubmit || sessionId == null) return;
    setWorking(true);
    setCommandError(null);
    let recorded = false;
    try {
      const response = await cashControlApi.settleSafeSpotCount(
        sessionId,
        { reason: normalizedReason, pin },
        getKey(),
      );
      recorded = true;
      setOutcomeUncertain(false);
      markSucceeded();
      setResult(response.data);
      setPin('');
      await onCompleted();
    } catch (requestError) {
      setPin('');
      if (recorded) {
        setCommandError(t('cashDialog.spotCount.recordedRefreshFailed'));
      } else if (isCashCommandOutcomeUncertain(requestError)) {
        setOutcomeUncertain(true);
        setCommandError(t('cashDialog.outcomeUncertain'));
      } else {
        setOutcomeUncertain(false);
        setCommandError(getApiErrorMessage(requestError, t('cashDialog.spotCount.failed')));
      }
    } finally {
      setWorking(false);
    }
  };

  const submitLabel = working
    ? t('cashDialog.spotCount.submitting')
    : commandError
      ? t('cashDialog.spotCount.retry')
      : t('cashDialog.spotCount.submit');

  return (
    <Modal
      title={t('cashDialog.spotCount.title')}
      ariaLabel={t('cashDialog.spotCount.title')}
      maxWidth="max-w-2xl"
      mobileFull
      onClose={requestClose}
    >
      {!validLocator ? (
        <div className="p-5">
          <div role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4">
            <p className="font-bold accent-red">{t('cashDialog.spotCount.invalidTarget')}</p>
            <p className="mt-1 text-sm text-content-secondary">
              {t('cashDialog.spotCount.invalidTargetHint')}
            </p>
          </div>
          <Button variant="secondary" className="mt-4 min-h-12 w-full" onClick={close}>
            {t('cashDialog.close')}
          </Button>
        </div>
      ) : result != null ? (
        <div className="space-y-4 p-4 md:p-5">
          <section className="rounded-xl border border-line bg-surface-alt p-4">
            <p className="text-sm font-semibold text-content-secondary">{t('cashDialog.spotCount.resultTitle')}</p>
            <dl className="mt-3 space-y-2 text-sm">
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-content-secondary">{t('cashDialog.spotCount.expected')}</dt>
                <dd className="font-bold tabular-nums text-content">
                  {formatCashYen(result.expectedTotal)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3">
                <dt className="text-content-secondary">{t('cashDialog.spotCount.counted')}</dt>
                <dd className="text-lg font-extrabold tabular-nums text-content">
                  {formatCashYen(result.countedTotal)}
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-3 border-t border-line pt-2">
                <dt className="text-content-secondary">{t('cashDialog.spotCount.variance')}</dt>
                <dd className={`font-extrabold tabular-nums ${
                  result.variance === 0 ? 'text-content' : 'accent-amber'
                }`}>
                  {result.variance > 0 ? '+' : ''}{formatCashYen(result.variance)}
                </dd>
              </div>
            </dl>
            <p className="mt-3 text-sm leading-relaxed text-content-secondary">
              {result.variance === 0
                ? t('cashDialog.spotCount.resultMatched')
                : t('cashDialog.spotCount.resultAdjusted')}
            </p>
          </section>
          <ReservedSlot heightClass="h-12">{commandError && (
            <div data-no-jump="reserved" role="alert" className="rounded-lg border accent-red-border accent-red-bg px-3 py-2 text-sm font-semibold accent-red">
              {commandError}
            </div>
          )}</ReservedSlot>
          <Button className="min-h-12 w-full font-bold" onClick={close}>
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
            <p className="text-sm leading-relaxed text-content-secondary">
              {t('cashDialog.spotCount.intro')}
            </p>
          </section>

          <label className="block">
            <span className="text-sm font-semibold text-content">{t('cashDialog.spotCount.reason')}</span>
            <textarea
              aria-label={t('cashDialog.spotCount.reason')}
              maxLength={REASON_MAX_LENGTH}
              value={reason}
              disabled={working || outcomeUncertain}
              onChange={(event) => setReason(event.target.value)}
              className="mt-1 min-h-12 w-full rounded-lg border border-line bg-surface p-3 text-content outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
              placeholder={t('cashDialog.spotCount.reasonPlaceholder')}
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
              disabled={working}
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
              {t('cashDialog.cancel')}
            </Button>
            <Button
              type="submit"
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
