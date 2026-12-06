import { Badge, Button, Card } from '../ui';
import type { CashAccountTask, CashAllowedAction } from '../../types/cashControl';
import { useI18n } from '../../i18n/useI18n';
import {
  cashAccountPresentation,
  cashAllowedActionLabel,
  cashNextTaskLabel,
  formatCashYen,
} from '../../utils/cashControlPresentation';

type CashAccountCardProps = {
  account: CashAccountTask;
  amountsRedacted: boolean;
  supportedActions?: readonly CashAllowedAction[];
  onAction?: (action: CashAllowedAction) => void;
};

function statusVariant(account: CashAccountTask): 'amber' | 'blue' | 'emerald' {
  if (account.nextTask === 'BLOCKED' || account.pendingCustody) return 'amber';
  if (account.nextTask === 'CLOSED' || account.nextTask === 'NO_CLOSE_REQUIRED') return 'emerald';
  return 'blue';
}

export default function CashAccountCard({
  account,
  amountsRedacted,
  supportedActions,
  onAction,
}: CashAccountCardProps) {
  const { t } = useI18n();
  const copy = cashAccountPresentation(account.accountCode, t);
  const visibleActions = account.allowedActions.flatMap((action) => {
    if (supportedActions && !supportedActions.includes(action)) return [];
    const label = cashAllowedActionLabel(action, t);
    return label ? [{ action, label }] : [];
  });

  return (
    <Card className="flex h-full min-h-[270px] flex-col p-4 md:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-bold text-content">{copy.name}</h3>
          <p className="mt-1 text-xs leading-relaxed text-content-secondary">{copy.meaning}</p>
        </div>
        <Badge variant={statusVariant(account)}>{cashNextTaskLabel(account.nextTask, t)}</Badge>
      </div>

      <div className="mt-5">
        <p className="text-2xs font-semibold uppercase tracking-[0.08em] text-content-tertiary">
          {t('cashDialog.card.bookBalance')}
        </p>
        {amountsRedacted ? (
          <p className="mt-2 text-xl font-extrabold text-content">{t('cashDialog.card.hiddenUntilAdjudicated')}</p>
        ) : (
          <p className="mt-2 text-2xl font-extrabold tabular-nums text-content">
            {formatCashYen(account.controlledTotal)}
          </p>
        )}
      </div>

      {!amountsRedacted && account.accountCode === 'SAFE_RESERVE' && (
        <dl className="mt-3 grid grid-cols-2 gap-2 rounded-xl bg-surface-alt p-3 text-xs">
          <div>
            <dt className="text-content-secondary">{t('cashDialog.card.available')}</dt>
            <dd className="mt-1 font-bold tabular-nums text-content">
              {formatCashYen(account.availableBalance)}
            </dd>
          </div>
          <div>
            <dt className="text-content-secondary">{t('cashDialog.card.restricted')}</dt>
            <dd className="mt-1 font-bold tabular-nums text-content">
              {formatCashYen(account.restrictedBalance)}
            </dd>
          </div>
        </dl>
      )}

      <dl className="mt-4 space-y-2 border-t border-line pt-3 text-sm">
        <div className="flex flex-wrap justify-between gap-2">
          <dt className="text-content-secondary">{t('cashDialog.card.currentCustodian')}</dt>
          <dd className="font-semibold text-content">{account.currentCustodian?.name ?? t('cashDialog.card.notSet')}</dd>
        </div>
        {account.pendingCustody && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
            <dt className="text-xs font-semibold text-amber-800 dark:text-amber-300">{t('cashDialog.card.custodyPending')}</dt>
            <dd className="mt-1 space-y-1 font-bold text-content">
              <span className="block">{t('cashDialog.card.custodyOutgoing', { name: account.pendingCustody.outgoing.name })}</span>
              <span className="block">{t('cashDialog.card.custodyIncoming', { name: account.pendingCustody.incoming.name })}</span>
            </dd>
          </div>
        )}
      </dl>

      {visibleActions.length > 0 && onAction && (
        <div
          role="group"
          aria-label={t('cashDialog.card.actionsAriaLabel', { name: copy.name })}
          className="mt-auto flex flex-wrap gap-2 pt-4"
        >
          {visibleActions.map(({ action, label }, index) => (
            <Button
              key={`${action}-${index}`}
              variant="secondary"
              className="min-h-12 w-full sm:w-auto"
              onClick={() => onAction(action)}
            >
              {label}
            </Button>
          ))}
        </div>
      )}
    </Card>
  );
}
