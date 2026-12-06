import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import PageHeader from '../components/PageHeader';
import { Badge, Button, Card, Skeleton } from '../components/ui';
import { useCashManagerOverview } from '../hooks/useCashManagerOverview';
import { useAuthStore } from '../stores/useAuthStore';
import { useI18n } from '../i18n/useI18n';
import type {
  CashAccountCode,
  CashAccountTask,
  CashAllowedAction,
  CashManagerAnomaly,
  CashManagerEnvelope,
  CashManagerEvent,
  CashVarianceCaseSummary,
  OutstandingCashOrder,
} from '../types/cashControl';
import {
  cashAccountPresentation,
  cashAllowedActionLabel,
  cashEventTypeLabel,
  cashNextTaskLabel,
  cashOrderStatusLabel,
  cashPeriodStateLabel,
  cashReadinessLabel,
  cashSeverityLabel,
  formatCashBusinessDate,
  formatCashYen,
  type CashPresentationT,
} from '../utils/cashControlPresentation';
import FloatingNotice from '../components/ui/FloatingNotice';

function dateTime(value: string | undefined): string {
  if (!value) return '—';
  return value.replace('T', ' ').slice(0, 16);
}

function accountName(accountCode: CashAccountCode | undefined, t: CashPresentationT): string {
  if (!accountCode) return '全体';
  const presentation = cashAccountPresentation(accountCode, t);
  return presentation.physicalBox
    ? `${presentation.name}（${presentation.physicalBox}）`
    : presentation.name;
}

function ActionLabel({ action, variant = 'gray' }: {
  action: CashAllowedAction;
  variant?: 'gray' | 'blue';
}) {
  const { t } = useI18n();
  const label = cashAllowedActionLabel(action, t);
  return (
    <Badge variant={label == null ? 'amber' : variant}>
      {label ?? t('cashOverview.actionUnavailable')}
    </Badge>
  );
}

function anomalyLabel(code: string, t: CashPresentationT): string {
  if (code === 'CUSTODY_PENDING') return t('cashOverview.anomaly.custodyPending');
  if (code === 'VARIANCE_OPEN') return t('cashOverview.anomaly.varianceOpen');
  if (code === 'VARIANCE_TEMP_SETTLED') return t('cashOverview.anomaly.varianceTempSettled');
  if (code.startsWith('VARIANCE_')) return t('cashOverview.anomaly.varianceGeneric');
  return t('cashOverview.anomaly.unknown');
}

function anomalyGuidance(code: string, t: CashPresentationT): string | null {
  if (code === 'VARIANCE_TEMP_SETTLED') {
    return t('cashOverview.guidance.varianceTempSettled');
  }
  if (code === 'VARIANCE_OPEN') {
    return t('cashOverview.guidance.varianceOpen');
  }
  if (code === 'CUSTODY_PENDING') {
    return t('cashOverview.guidance.custodyPending');
  }
  return null;
}

function varianceKindLabel(kind: string, t: CashPresentationT): string {
  if (kind === 'SHORTAGE') return t('cashOverview.variance.shortage');
  if (kind === 'OVERAGE') return t('cashOverview.variance.overage');
  return kind;
}

function varianceStateLabel(state: string, t: CashPresentationT): string {
  if (state === 'TEMP_SETTLED') return t('cashOverview.variance.tempSettled');
  if (state === 'ENVELOPE_SEALED') return t('cashOverview.variance.envelopeSealed');
  if (state === 'OPEN') return t('cashOverview.variance.open');
  if (state === 'RESOLVED') return t('cashOverview.variance.resolved');
  return state;
}

function SeverityBadge({ severity }: { severity: string }) {
  const { t } = useI18n();
  const variant = severity === 'CRITICAL' || severity === 'ERROR'
    ? 'red'
    : severity === 'WARNING' ? 'amber' : 'gray';
  return <Badge variant={variant}>{cashSeverityLabel(severity, t)}</Badge>;
}

function LoadingState() {
  const { t } = useI18n();
  return (
    <div
      role="status"
      aria-label={t('cashOverview.loadingAria')}
      className="mx-4 space-y-4 pb-8 md:mx-6"
    >
      <Skeleton className="h-28 rounded-2xl" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Skeleton className="h-56 rounded-2xl" />
        <Skeleton className="h-56 rounded-2xl" />
        <Skeleton className="h-56 rounded-2xl" />
      </div>
      <span className="sr-only">{t('cashOverview.loadingSr')}</span>
    </div>
  );
}

function InitialError({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <Card className="mx-4 p-5 md:mx-6" role="alert">
      <h2 className="text-base font-bold text-content">{t('cashOverview.initialErrorTitle')}</h2>
      <p className="mt-2 text-sm text-content-secondary">
        {t('cashOverview.initialErrorBody')}
      </p>
      <Button className="mt-4 min-h-12" variant="secondary" onClick={onRetry}>
        {t('cashOverview.retry')}
      </Button>
    </Card>
  );
}

function ProblemQueue({ anomalies }: { anomalies: CashManagerAnomaly[] }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="cash-problems-title">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-2xs font-semibold uppercase tracking-[0.1em] text-red-600 dark:text-red-400">
            {t('cashOverview.problemQueue.eyebrow')}
          </p>
          <h2 id="cash-problems-title" className="mt-1 text-lg font-bold text-content">
            {t('cashOverview.problemQueue.title')}
          </h2>
        </div>
        <Badge variant={anomalies.length > 0 ? 'red' : 'emerald'}>{anomalies.length}{t('ledger.kpi.countUnit')}</Badge>
      </div>
      {anomalies.length === 0 ? (
        <Card className="border-emerald-500/30 p-5">
          <p className="font-semibold text-emerald-700 dark:text-emerald-400">
            {t('cashOverview.problemQueue.empty')}
          </p>
        </Card>
      ) : (
        <ul aria-label={t('cashOverview.problemQueue.ariaLabel')} className="space-y-3">
          {anomalies.map((anomaly, index) => (
            <li key={`${anomaly.code}-${anomaly.detectedAt}-${index}`}>
              <Card className={`${anomaly.severity === 'CRITICAL' || anomaly.severity === 'ERROR'
                ? 'border-red-500/30'
                : 'border-amber-500/40'} p-4`}>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-bold text-content">{anomalyLabel(anomaly.code, t)}</p>
                    <p className="mt-1 text-sm text-content-secondary">
                      {t('cashOverview.problemQueue.target', { name: accountName(anomaly.accountCode, t) })}
                    </p>
                    {anomalyGuidance(anomaly.code, t) && (
                      <p className="mt-2 max-w-3xl text-sm leading-relaxed text-content-secondary">
                        {anomalyGuidance(anomaly.code, t)}
                      </p>
                    )}
                    {anomaly.code.startsWith('VARIANCE_') && (
                      <Link
                        to="/ledger"
                        className="mt-3 inline-flex min-h-12 items-center rounded-lg border border-line bg-surface-card px-4 text-sm font-semibold text-content hover:bg-surface-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
                      >
                        {t('cashOverview.problemQueue.checkLedger')}
                      </Link>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <SeverityBadge severity={anomaly.severity} />
                    <span className="text-xs tabular-nums text-content-tertiary">
                      {dateTime(anomaly.detectedAt)}
                    </span>
                  </div>
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function BalanceRow({ label, value }: { label: string; value: number | null | undefined }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-b border-line py-2 last:border-b-0">
      <dt className="text-xs text-content-secondary">{label}</dt>
      <dd className="text-sm font-bold tabular-nums text-content">{formatCashYen(value)}</dd>
    </div>
  );
}

function AccountSummary({ account }: { account: CashAccountTask }) {
  const { t } = useI18n();
  const copy = cashAccountPresentation(account.accountCode, t);
  const formalName = accountName(account.accountCode, t);
  return (
    <li data-testid="cash-account-summary">
      <Card className="h-full p-4 md:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-bold text-content">{formalName}</h3>
            <p className="mt-1 text-xs leading-relaxed text-content-secondary">{copy.meaning}</p>
          </div>
          <Badge variant={account.nextTask === 'BLOCKED' || account.pendingCustody ? 'amber' : 'blue'}>
            {cashNextTaskLabel(account.nextTask, t)}
          </Badge>
        </div>

        <dl className="mt-4 rounded-xl bg-surface-alt px-3">
          <BalanceRow label={t('cashOverview.balanceRow.available')} value={account.availableBalance} />
          {account.accountCode === 'SAFE_RESERVE' && (
            <BalanceRow label={t('cashOverview.balanceRow.restricted')} value={account.restrictedBalance} />
          )}
          <BalanceRow label={t('cashOverview.balanceRow.controlled')} value={account.controlledTotal} />
        </dl>

        <div className="mt-4 space-y-2 text-sm">
          <p className="flex flex-wrap justify-between gap-2">
            <span className="text-content-secondary">{t('cashOverview.account.currentCustodian')}</span>
            <strong className="text-content">{account.currentCustodian?.name ?? '—'}</strong>
          </p>
          <p className="flex flex-wrap justify-between gap-2">
            <span className="text-content-secondary">{t('cashOverview.account.status')}</span>
            <span className="font-medium text-content">{cashReadinessLabel(account.readiness, t)}</span>
          </p>
          {account.currentPeriod && (
            <p className="flex flex-wrap justify-between gap-2">
              <span className="text-content-secondary">{t('cashOverview.account.closingPeriod')}</span>
              <span className="font-medium text-content">{cashPeriodStateLabel(account.currentPeriod.state, t)}</span>
            </p>
          )}
        </div>

        {account.pendingCustody && (
          <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
            <p className="text-xs font-semibold text-amber-800 dark:text-amber-300">{t('cashOverview.account.custodyPendingLabel')}</p>
            <p className="mt-1 space-y-1 text-sm font-bold text-content">
              <span className="block">{t('cashOverview.account.custodyOutgoing', { name: account.pendingCustody.outgoing.name })}</span>
              <span className="block">{t('cashOverview.account.custodyIncoming', { name: account.pendingCustody.incoming.name })}</span>
            </p>
            <p className="mt-1 text-xs text-content-secondary">
              {t('cashOverview.account.custodyRecordedAt', { time: dateTime(account.pendingCustody.initiatedAt) })}
            </p>
          </div>
        )}

        <div className="mt-4 border-t border-line pt-3">
          <p className="text-2xs font-semibold uppercase tracking-[0.08em] text-content-tertiary">
            {t('cashOverview.account.currentActions')}
          </p>
          {account.allowedActions.length === 0 ? (
            <p className="mt-2 text-xs text-content-secondary">{t('cashOverview.account.noActions')}</p>
          ) : (
            <ul
              aria-label={t('cashOverview.account.actionsAriaLabel', { name: formalName })}
              className="mt-2 flex flex-wrap gap-2"
            >
              {account.allowedActions.map((action, index) => (
                <li key={`${action}-${index}`}>
                  <ActionLabel action={action} />
                </li>
              ))}
            </ul>
          )}
        </div>
      </Card>
    </li>
  );
}

function AccountSection({ accounts }: { accounts: CashAccountTask[] }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="cash-accounts-title">
      <div className="mb-3">
        <p className="text-2xs font-semibold uppercase tracking-[0.1em] text-content-tertiary">
          {t('cashOverview.section.accountsEyebrow')}
        </p>
        <h2 id="cash-accounts-title" className="mt-1 text-lg font-bold text-content">{t('cashOverview.section.accountsTitle')}</h2>
        <p className="mt-1 text-sm text-content-secondary">
          {t('cashOverview.section.accountsSubtitle')}
        </p>
      </div>
      {accounts.length === 0 ? (
        <Card className="p-5 text-sm text-content-secondary">{t('cashOverview.section.noAccounts')}</Card>
      ) : (
        <ul aria-label={t('cashOverview.section.accountsAriaLabel')} className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {accounts.map((account) => <AccountSummary key={account.accountCode} account={account} />)}
        </ul>
      )}
    </section>
  );
}

function CashOrder({ order }: { order: OutstandingCashOrder }) {
  const { t } = useI18n();
  return (
    <li>
      <Card className="p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-bold text-content">{t('cashOverview.order.slipLabel', { no: order.slipNo })}</h3>
            <p className="mt-1 text-sm text-content-secondary">
              {order.customerName ?? t('cashOverview.order.noCustomerName')} ・ {order.fullPlate ?? t('cashOverview.order.noVehicleInfo')}
            </p>
          </div>
          <p className="text-lg font-extrabold tabular-nums text-content">{formatCashYen(order.amount)}</p>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Badge variant="gray">{cashOrderStatusLabel(order.status, t)}</Badge>
          {order.allowedActions.map((action, index) => (
            <ActionLabel key={`${action}-${index}`} action={action} variant="blue" />
          ))}
        </div>
      </Card>
    </li>
  );
}

function OutstandingOrders({ orders, total, truncated }: {
  orders: OutstandingCashOrder[];
  total: number;
  truncated: boolean;
}) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="cash-orders-title">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-2xs font-semibold uppercase tracking-[0.1em] text-content-tertiary">{t('cashOverview.section.ordersEyebrow')}</p>
          <h2 id="cash-orders-title" className="mt-1 text-lg font-bold text-content">{t('cashOverview.section.ordersTitle')}</h2>
        </div>
        {truncated && <span className="text-xs text-content-secondary">{t('cashOverview.section.ordersTruncated', { total, shown: orders.length })}</span>}
      </div>
      {orders.length === 0 ? (
        <Card className="p-5 text-sm text-content-secondary">{t('cashOverview.section.ordersEmpty')}</Card>
      ) : (
        <ul aria-label={t('cashOverview.section.ordersTitle')} className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {orders.map((order) => <CashOrder key={order.slipId} order={order} />)}
        </ul>
      )}
    </section>
  );
}

function VarianceQueue({ variances, truncated }: {
  variances: CashVarianceCaseSummary[];
  truncated: boolean;
}) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="cash-variance-title">
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <h2 id="cash-variance-title" className="text-lg font-bold text-content">{t('cashOverview.section.varianceTitle')}</h2>
        {truncated && <Badge variant="amber">{t('cashOverview.section.varianceOver100')}</Badge>}
      </div>
      {variances.length === 0 ? (
        <Card className="p-5 text-sm text-content-secondary">{t('cashOverview.section.varianceEmpty')}</Card>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {variances.map((variance, index) => (
            <li key={`${variance.varianceCaseId}-${index}`}>
              <Card className="flex items-center justify-between gap-3 p-4">
                <div>
                  <p className="font-bold text-content">{t('cashOverview.variance.caseLabel', { id: variance.varianceCaseId })}</p>
                  <p className="mt-1 text-xs text-content-secondary">{varianceKindLabel(variance.kind, t)}</p>
                </div>
                <Badge variant="amber">{varianceStateLabel(variance.state, t)}</Badge>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function EnvelopeList({ envelopes }: { envelopes: CashManagerEnvelope[] }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="cash-envelopes-title">
      <h2 id="cash-envelopes-title" className="mb-3 text-lg font-bold text-content">{t('cashOverview.section.envelopesTitle')}</h2>
      {envelopes.length === 0 ? (
        <Card className="p-5 text-sm text-content-secondary">{t('cashOverview.section.envelopesEmpty')}</Card>
      ) : (
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {envelopes.map((envelope, index) => (
            <li key={`${envelope.envelopeId}-${index}`}>
              <Card className="p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-bold text-content">{t('cashOverview.envelope.sealNo', { no: envelope.sealNo })}</p>
                    <p className="mt-1 text-xs text-content-secondary">{t('cashOverview.variance.caseLabel', { id: envelope.varianceCaseId })}</p>
                  </div>
                  <p className="font-extrabold tabular-nums text-content">
                    {envelope.amount == null ? t('cashOverview.envelope.redacted') : formatCashYen(envelope.amount)}
                  </p>
                </div>
                <dl className="mt-3 grid grid-cols-1 gap-1 text-xs text-content-secondary sm:grid-cols-2">
                  <div><dt className="inline">{t('cashOverview.envelope.sealedBy')}</dt><dd className="inline text-content">{envelope.sealedBy.name}</dd></div>
                  <div><dt className="inline">{t('cashOverview.envelope.receivedBy')}</dt><dd className="inline text-content">{envelope.receivedBy?.name ?? '—'}</dd></div>
                </dl>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RecentEvents({ events }: { events: CashManagerEvent[] }) {
  const { t } = useI18n();
  return (
    <section aria-labelledby="cash-events-title">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="cash-events-title" className="text-lg font-bold text-content">{t('cashOverview.section.eventsTitle')}</h2>
          <p className="mt-1 text-xs text-content-secondary">{t('cashOverview.section.eventsSubtitle')}</p>
        </div>
        <Link
          to="/ledger"
          className="inline-flex min-h-12 items-center rounded-lg border border-line bg-surface-card px-4 text-sm font-semibold text-content hover:bg-surface-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
        >
          {t('cashOverview.section.eventsViewAll')}
        </Link>
      </div>
      {events.length === 0 ? (
        <Card className="p-5 text-sm text-content-secondary">{t('cashOverview.section.eventsEmpty')}</Card>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface-card">
          {events.map((event, index) => (
            <li key={`${event.eventId}-${index}`} className="flex flex-wrap items-center justify-between gap-3 p-4">
              <div>
                <p className="font-semibold text-content">{cashEventTypeLabel(event.eventType, t)}</p>
                <p className="mt-1 text-xs text-content-secondary">
                  {accountName(event.accountCode, t)} ・ {dateTime(event.occurredAt)}
                </p>
              </div>
              <p className="font-bold tabular-nums text-content">
                {event.signedAmount == null ? t('cashOverview.amountHidden') : formatCashYen(event.signedAmount)}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export default function CashOverviewPage() {
  const { t } = useI18n();
  const { overview, loading, refreshing, error, refetch } = useCashManagerOverview();
  const operatorName = useAuthStore((state) => state.operatorName);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  useEffect(() => {
    if (!overview) return;
    setLastUpdatedAt(new Date().toLocaleTimeString('ja-JP', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }));
  }, [overview]);

  return (
    <div className="min-h-full bg-surface text-content">
      <PageHeader
        title={t('cashOverview.pageTitle')}
        subtitle={overview
          ? t('cashOverview.subtitleBusinessDate', { date: formatCashBusinessDate(overview.workspace.serverBusinessDate) })
          : t('cashOverview.subtitleAdminOnly')}
        actions={(
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-content-secondary" aria-live="polite">
              {t('cashOverview.screenUpdated', { time: lastUpdatedAt ?? '—' })}
            </span>
            <Button
              variant="secondary"
              className="min-h-12"
              disabled={refreshing}
              aria-label={refreshing ? t('cashOverview.refreshingAria') : t('cashOverview.refreshAria')}
              onClick={() => void refetch()}
            >
              {refreshing ? t('cashOverview.refreshingLabel') : t('cashOverview.refreshLabel')}
            </Button>
          </div>
        )}
      />

      {loading && !overview ? (
        <LoadingState />
      ) : !overview ? (
        <InitialError onRetry={() => void refetch()} />
      ) : (
        <main className="mx-auto max-w-[1600px] space-y-8 px-4 pb-12 md:px-6">
          <FloatingNotice>{error != null && (
            <div data-no-jump="float" role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
              <p className="font-semibold text-amber-800 dark:text-amber-300">
                {t('cashOverview.staleNoticeTitle')}
              </p>
              <p className="mt-1 text-xs text-content-secondary">{t('cashOverview.staleNoticeBody')}</p>
            </div>
          )}</FloatingNotice>

          <Card className="overflow-hidden p-5 md:p-6">
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
              <div>
                <p className="text-2xs font-semibold uppercase tracking-[0.1em] text-content-tertiary">
                  {t('cashOverview.bookTotalTitle')}
                </p>
                {overview.workspace.controlledTotalRedacted ? (
                  <p className="mt-2 text-xl font-bold text-amber-700 dark:text-amber-400">{t('cashOverview.envelope.redacted')}</p>
                ) : (
                  <p className="mt-2 text-3xl font-extrabold tabular-nums text-content">
                    {overview.workspace.companyControlledCashTotal == null
                      ? t('cashOverview.bookTotalNoServerValue')
                      : formatCashYen(overview.workspace.companyControlledCashTotal)}
                  </p>
                )}
                <p className="mt-2 text-sm text-content-secondary">
                  {t('cashOverview.bookTotalNote')}
                </p>
              </div>
              <div className="rounded-xl bg-surface-alt px-4 py-3 text-sm">
                <p className="font-semibold text-content">
                  {t('cashOverview.subtitleBusinessDate', { date: formatCashBusinessDate(overview.workspace.serverBusinessDate) })}
                </p>
                <p className="mt-1 text-content-secondary">
                  {t('cashOverview.viewingAs', { name: operatorName?.trim() || t('cashOverview.viewingAsUnknown') })}
                </p>
                <p className="mt-1 text-content-secondary">
                  {t('cashOverview.operationalHorizon', {
                    date: overview.workspace.operationalHorizon
                      ? formatCashBusinessDate(overview.workspace.operationalHorizon)
                      : t('cashOverview.operationalHorizonUnset'),
                  })}
                </p>
                <p className="mt-3 text-2xs font-semibold uppercase tracking-[0.08em] text-content-tertiary">
                  {t('cashOverview.account.currentActions')}
                </p>
                {overview.workspace.globalAllowedActions.length === 0 ? (
                  <p className="mt-1 text-xs text-content-secondary">{t('cashOverview.account.noActions')}</p>
                ) : (
                  <ul aria-label={t('cashOverview.globalActionsAriaLabel')} className="mt-2 flex max-w-md flex-wrap gap-2">
                    {overview.workspace.globalAllowedActions.map((action, index) => (
                      <li key={`${action}-${index}`}><ActionLabel action={action} /></li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </Card>

          <ProblemQueue anomalies={overview.anomalies} />
          <AccountSection accounts={overview.workspace.accounts} />
          <OutstandingOrders
            orders={overview.workspace.outstandingCashOrders}
            total={overview.workspace.outstandingCashOrderCount}
            truncated={overview.workspace.outstandingCashOrdersTruncated}
          />
          <VarianceQueue
            variances={overview.varianceQueue}
            truncated={overview.varianceQueueTruncated}
          />
          <EnvelopeList envelopes={overview.envelopes} />
          <RecentEvents events={overview.recentEvents} />
        </main>
      )}
    </div>
  );
}
