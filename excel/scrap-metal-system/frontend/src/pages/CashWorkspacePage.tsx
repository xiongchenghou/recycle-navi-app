import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import PageHeader from '../components/PageHeader';
import CashAccountCard from '../components/cash/CashAccountCard';
import CashAdjudicationDialog from '../components/cash/CashAdjudicationDialog';
import CashBaselineDialog from '../components/cash/CashBaselineDialog';
import CashCountDialog from '../components/cash/CashCountDialog';
import CashCustodyDialog from '../components/cash/CashCustodyDialog';
import CashMovementDialog from '../components/cash/CashMovementDialog';
import CashNextTaskPanel from '../components/cash/CashNextTaskPanel';
import CashOrderHandoverDialog from '../components/cash/CashOrderHandoverDialog';
import CashReopenDialog from '../components/cash/CashReopenDialog';
import CashSafeFinalizeDialog from '../components/cash/CashSafeFinalizeDialog';
import CashSpotCountSettleDialog from '../components/cash/CashSpotCountSettleDialog';
import CashVarianceSettlementDialog from '../components/cash/CashVarianceSettlementDialog';
import { Badge, Button, Card, Skeleton } from '../components/ui';
import { useCashWorkspace } from '../hooks/useCashWorkspace';
import { useAuthStore } from '../stores/useAuthStore';
import { useI18n } from '../i18n/useI18n';
import type { TranslateParams, TranslationKey } from '../i18n';
import type {
  CashAccountTask,
  CashAllowedAction,
  CashPrimaryTask,
  CashPrimaryTaskTarget,
  OutstandingCashOrder,
} from '../types/cashControl';
import {
  formatCashBusinessDate,
  formatCashYen,
} from '../utils/cashControlPresentation';
import FloatingNotice from '../components/ui/FloatingNotice';

type CustodyAction = Extract<
  CashAllowedAction,
  'INITIATE_CUSTODY' | 'CONFIRM_CUSTODY' | 'CANCEL_CUSTODY' | 'EMERGENCY_CUSTODY_TAKEOVER'
>;

type MovementAction = Extract<
  CashAllowedAction,
  'TRANSFER_FROM_SAFE' | 'RECORD_EXTERNAL_CASH_IN' | 'RECORD_EXTERNAL_CASH_OUT'
>;

type ReopenAction = Extract<CashAllowedAction, 'REOPEN_CLOSE'>;

const CUSTODY_ACTIONS: readonly CustodyAction[] = [
  'INITIATE_CUSTODY',
  'CONFIRM_CUSTODY',
  'CANCEL_CUSTODY',
  'EMERGENCY_CUSTODY_TAKEOVER',
];

const MOVEMENT_ACTIONS: readonly MovementAction[] = [
  'RECORD_EXTERNAL_CASH_IN',
  'RECORD_EXTERNAL_CASH_OUT',
  'TRANSFER_FROM_SAFE',
];

// 金庫カードから数え始め、そのまま確定まで行けるようにする（V72 の実査）。
// 金庫だけに出すのは意図 —— 現物箱は日々の締めの流れ（主要タスク）が順番に数えさせるので、
// カードにも同じボタンを置くと二重に出る。金庫は「今日やること」に出ない日でも数えたくなる。
//
// ⚠️ SETTLE_SAFE_SPOT_COUNT を必ずカードに出すこと。主要タスクは現金手渡しや現物箱の
// 締めを金庫より先に出すので、「数え終えた金庫」が主要タスクに現れるとは限らない。
// カードに出口が無いと、数えた金庫が COUNTING のまま誰にも確定できず、
// その間ずっと金庫の収付が止まる（ブラウザ実測で踏んだ）。
const COUNT_ACTIONS: readonly CashAllowedAction[] = ['START_COUNT', 'SETTLE_SAFE_SPOT_COUNT'];

const REOPEN_ACTIONS: readonly ReopenAction[] = ['REOPEN_CLOSE'];
const REQUIRED_ACCOUNT_CODES = new Set(['SAFE_RESERVE', 'PURCHASE_DRAWER', 'PETTY_CASH']);

function primaryActionRoute(action: CashAllowedAction | undefined): string | null {
  if (action === 'RECORD_PETTY_EXPENSE') return '/petty-cash';
  if (action === 'RECORD_PAYABLE_CASH') return '/payables';
  if (action === 'VIEW_EVENT' || action === 'RETURN_CASH_PAYOUT') return '/ledger';
  return null;
}

function orderStatusLabel(status: string, t: (key: TranslationKey, params?: TranslateParams) => string): string {
  if (status === 'PRINTED') return t('cashWorkspace.orderStatus.printed');
  if (status === 'SAVED') return t('cashWorkspace.orderStatus.saved');
  // 出納帳へ記入済みでも現金の手渡しが済むまではこのキューに残る（記入≠手渡し）。
  // 英語の enum を裸で見せない。
  if (status === 'LEDGER_CONFIRMED') return t('cashWorkspace.orderStatus.ledgerConfirmed');
  return status;
}

function isCustodyAction(action: CashAllowedAction): action is CustodyAction {
  return CUSTODY_ACTIONS.includes(action as CustodyAction);
}

function isMovementAction(action: CashAllowedAction): action is MovementAction {
  return MOVEMENT_ACTIONS.includes(action as MovementAction);
}

function LoadingState() {
  const { t } = useI18n();
  return (
    <div
      role="status"
      aria-label={t('cashWorkspace.loadingAriaLabel')}
      className="mx-4 space-y-4 pb-10 md:mx-6"
    >
      <Skeleton className="h-36 rounded-2xl" />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Skeleton className="h-72 rounded-2xl" />
        <Skeleton className="h-72 rounded-2xl" />
        <Skeleton className="h-72 rounded-2xl" />
      </div>
      <span className="sr-only">{t('cashOverview.loadingSr')}</span>
    </div>
  );
}

function InitialError({ onRetry }: { onRetry: () => void }) {
  const { t } = useI18n();
  return (
    <Card role="alert" className="mx-4 p-5 md:mx-6">
      <h2 className="font-bold text-content">{t('cashWorkspace.initialErrorTitle')}</h2>
      <p className="mt-2 text-sm leading-relaxed text-content-secondary">
        {t('cashWorkspace.initialErrorBody')}
      </p>
      <Button variant="secondary" className="mt-4 min-h-12" onClick={onRetry}>
        {t('cashDialog.reload')}
      </Button>
    </Card>
  );
}

function CashRelationship() {
  const { t } = useI18n();
  return (
    <section aria-labelledby="cash-relationship-title">
      <div className="mb-3">
        <p className="text-2xs font-bold uppercase tracking-[0.1em] text-blue-700 dark:text-blue-300">
          {t('cashWorkspace.relationship.eyebrow')}
        </p>
        <h2 id="cash-relationship-title" className="mt-1 text-lg font-bold text-content">
          {t('cashWorkspace.relationship.heading')}
        </h2>
        <p className="mt-1 text-sm leading-relaxed text-content-secondary">
          {t('cashWorkspace.relationship.explain')}
        </p>
      </div>

      <Card className="p-4 md:p-5">
        <ol
          aria-label={t('cashWorkspace.relationship.ariaLabel')}
          className="grid grid-cols-1 gap-3 text-center md:grid-cols-[1fr_auto_1fr_auto_1.35fr] md:items-stretch"
        >
          <li className="min-w-0 flex-1 rounded-xl border border-line bg-surface-alt p-3">
            <strong className="block text-sm text-content">{t('cashWorkspace.relationship.bankWallet')}</strong>
            <span className="mt-1 block text-xs text-content-secondary">{t('cashWorkspace.relationship.bankWalletDetail')}</span>
          </li>
          <li className="flex items-center justify-center px-2 text-xs font-semibold text-content-secondary">
            {t('cashWorkspace.relationship.recordToSafe')}
          </li>
          <li className="min-w-0 flex-1 rounded-xl border border-blue-500/30 bg-blue-500/10 p-3">
            <strong className="block text-sm text-content">{t('cashWorkspace.relationship.safeAccount')}</strong>
            <span className="mt-1 block text-xs text-content-secondary">{t('cashWorkspace.relationship.safeAccountDetail')}</span>
          </li>
          <li className="flex items-center justify-center px-2 text-xs font-semibold text-content-secondary">
            {t('cashWorkspace.relationship.moveNineDenom')}
          </li>
          <li className="min-w-0 flex-[1.35]">
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <li className="rounded-xl border border-line bg-surface-alt p-3">
                <strong className="block text-sm text-content">{t('cashWorkspace.relationship.boxAName')}</strong>
                <span className="mt-1 block text-xs text-content-secondary">{t('cashWorkspace.relationship.boxADetail')}</span>
              </li>
              <li className="rounded-xl border border-line bg-surface-alt p-3">
                <strong className="block text-sm text-content">{t('cashWorkspace.relationship.boxBName')}</strong>
                <span className="mt-1 block text-xs text-content-secondary">{t('cashWorkspace.relationship.boxBDetail')}</span>
              </li>
            </ul>
          </li>
        </ol>
      </Card>
    </section>
  );
}

function CompanyControlledTotal({ redacted, amount }: {
  redacted: boolean;
  amount: number | undefined;
}) {
  const { t } = useI18n();
  return (
    <Card className="p-5 md:p-6">
      <p className="text-2xs font-semibold uppercase tracking-[0.1em] text-content-tertiary">
        {t('cashWorkspace.controlledTotal.label')}
      </p>
      {redacted ? (
        <p className="mt-2 text-xl font-extrabold text-amber-700 dark:text-amber-300">
          {t('cashWorkspace.redactedNotice')}
        </p>
      ) : (
        <p className="mt-2 text-3xl font-extrabold tabular-nums text-content">
          {amount == null ? t('cashWorkspace.controlledTotal.noServerValue') : formatCashYen(amount)}
        </p>
      )}
      <p className="mt-2 text-sm leading-relaxed text-content-secondary">
        {t('cashWorkspace.controlledTotal.notice')}
      </p>
    </Card>
  );
}

function OutstandingOrderCard({
  order,
  amountsRedacted,
}: {
  order: OutstandingCashOrder;
  amountsRedacted: boolean;
}) {
  const { t } = useI18n();
  return (
    <li>
      <Card className="h-full p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="font-bold text-content">{t('cashWorkspace.order.slipLabel', { no: order.slipNo })}</h3>
            <p className="mt-1 text-sm font-semibold text-content">
              {order.customerName ?? t('cashDialog.orderHandover.customerUnregistered')}
            </p>
            <p className="mt-1 break-words text-sm text-content-secondary">
              {order.fullPlate ?? t('cashDialog.orderHandover.plateUnregistered')}
            </p>
          </div>
          {amountsRedacted ? (
            <p className="text-sm font-bold text-amber-700 dark:text-amber-300">
              {t('cashWorkspace.redactedNotice')}
            </p>
          ) : (
            <p className="text-lg font-extrabold tabular-nums text-content">
              {formatCashYen(order.amount)}
            </p>
          )}
        </div>
        <p className="mt-3 flex flex-wrap items-center gap-1.5 text-xs text-content-secondary">
          <span>{order.transactionDate}</span>
          <span>・</span>
          {order.status === 'LEDGER_CONFIRMED' ? (
            <>
              {/* 帳簿は済み・実際の手渡しだけが残っている状態を、未処理の伝票と見分けさせる */}
              <span className="rounded border border-emerald-500/50 bg-emerald-500/10 px-1.5 py-0.5 font-semibold text-emerald-700 dark:text-emerald-300">
                {t('cashWorkspace.orderStatus.ledgerConfirmed')}
              </span>
              <span>{t('cashWorkspace.order.remainingHandoverOnly')}</span>
            </>
          ) : (
            <span>{orderStatusLabel(order.status, t)}</span>
          )}
        </p>
      </Card>
    </li>
  );
}

function QuickLinks() {
  const { t } = useI18n();
  const links = [
    { to: '/ledger', label: t('cashWorkspace.quickLinks.ledgerLabel'), detail: t('cashWorkspace.quickLinks.ledgerDetail') },
    { to: '/petty-cash', label: t('cashWorkspace.quickLinks.pettyCashLabel'), detail: t('cashWorkspace.quickLinks.pettyCashDetail') },
    { to: '/payables', label: t('cashWorkspace.quickLinks.payablesLabel'), detail: t('cashWorkspace.quickLinks.payablesDetail') },
  ];

  return (
    <nav aria-label={t('cashWorkspace.quickLinks.ariaLabel')}>
      <h2 className="mb-3 text-lg font-bold text-content">{t('cashWorkspace.quickLinks.heading')}</h2>
      <ul className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {links.map((link) => (
          <li key={link.to}>
            <Link
              to={link.to}
              aria-label={link.label}
              className="flex min-h-12 h-full items-center justify-between gap-3 rounded-xl border border-line bg-surface-card px-4 py-3 text-content shadow-sm transition-colors hover:bg-surface-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              <span>
                <strong className="block text-sm">{link.label}</strong>
                <span className="mt-1 block text-xs text-content-secondary">{link.detail}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

function useOnlineState() {
  const [online, setOnline] = useState(() => navigator.onLine);

  useEffect(() => {
    const markOnline = () => setOnline(true);
    const markOffline = () => setOnline(false);
    window.addEventListener('online', markOnline);
    window.addEventListener('offline', markOffline);
    return () => {
      window.removeEventListener('online', markOnline);
      window.removeEventListener('offline', markOffline);
    };
  }, []);

  return online;
}

export default function CashWorkspacePage() {
  const { t } = useI18n();
  const { workspace, loading, refreshing, error, refetch } = useCashWorkspace();
  const operatorName = useAuthStore((state) => state.operatorName);
  const online = useOnlineState();
  const [countTask, setCountTask] = useState<CashPrimaryTask | null>(null);
  const [baselineTask, setBaselineTask] = useState<CashPrimaryTask | null>(null);
  const [adjudicationTask, setAdjudicationTask] = useState<CashPrimaryTask | null>(null);
  const [orderTask, setOrderTask] = useState<{
    task: CashPrimaryTask;
    order: OutstandingCashOrder;
  } | null>(null);
  const [custodyTask, setCustodyTask] = useState<{
    action: CustodyAction;
    account: CashAccountTask;
  } | null>(null);
  const [movementTask, setMovementTask] = useState<{
    action: MovementAction;
    account: CashAccountTask;
  } | null>(null);
  const [reopenTask, setReopenTask] = useState<CashAccountTask | null>(null);
  const [varianceTask, setVarianceTask] = useState<CashPrimaryTask | null>(null);
  const [safeFinalizeTask, setSafeFinalizeTask] = useState<CashPrimaryTask | null>(null);
  const [spotCountTask, setSpotCountTask] = useState<CashPrimaryTask | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [blindCountRedactionOverride, setBlindCountRedactionOverride] = useState(false);
  const accountCodes = workspace?.accounts.map((account) => account.accountCode) ?? [];
  const accountStructureValid = accountCodes.length === REQUIRED_ACCOUNT_CODES.size
    && new Set(accountCodes).size === REQUIRED_ACCOUNT_CODES.size
    && accountCodes.every((code) => REQUIRED_ACCOUNT_CODES.has(code));
  const commandsEnabled = online && error == null && !refreshing && accountStructureValid;
  const amountsRedacted = workspace?.controlledTotalRedacted === true
    || blindCountRedactionOverride;
  const primaryAction = workspace?.primaryTask.primaryAction;
  const primaryActionDialogSupported = primaryAction != null
    && (primaryAction === 'START_COUNT'
      || primaryAction === 'SUBMIT_COUNT'
      || primaryAction === 'START_BASELINE'
      || primaryAction === 'HANDOVER_ORDER_CASH'
      || primaryAction === 'VIEW_COUNT_ADJUDICATION'
      || primaryAction === 'SETTLE_VARIANCE'
      || primaryAction === 'APPROVE_SAFE_CLOSE'
      || primaryAction === 'SETTLE_SAFE_SPOT_COUNT'
      || isMovementAction(primaryAction)
      || isCustodyAction(primaryAction));
  const primaryRoute = primaryActionRoute(primaryAction);
  const primaryUnavailableReason = !accountStructureValid
    ? t('cashWorkspace.unavailable.accountStructureInvalid')
    : !online
      ? t('cashWorkspace.unavailable.offline')
      : error != null
        ? t('cashWorkspace.unavailable.staleData')
        : refreshing
          ? t('cashWorkspace.unavailable.refreshing')
          : t('cashWorkspace.unavailable.default');
  const connectionLabel = !online
    ? t('cashWorkspace.connection.offline')
    : error != null
      ? t('cashWorkspace.connection.needsCheck')
      : loading
        ? t('cashWorkspace.connection.connecting')
      : t('cashWorkspace.connection.connected');

  const openPrimaryAction = (action: CashAllowedAction, target: CashPrimaryTaskTarget) => {
    if (!workspace || !commandsEnabled) return;
    if (action === 'START_COUNT' || action === 'SUBMIT_COUNT') {
      setCountTask(workspace.primaryTask);
      return;
    }
    if (action === 'START_BASELINE') {
      if (target.kind !== 'WORKSPACE') return;
      setBaselineTask(workspace.primaryTask);
      return;
    }
    if (action === 'HANDOVER_ORDER_CASH') {
      if (target.kind !== 'CASH_ORDER'
          || target.slipId == null
          || target.slipVersion == null) return;
      const order = workspace.outstandingCashOrders.find((candidate) => (
        candidate.slipId === target.slipId
        && candidate.slipVersion === target.slipVersion
        && candidate.allowedActions.includes(action)
      ));
      if (!order) return;
      setOrderTask({ task: workspace.primaryTask, order });
      return;
    }
    if (action === 'VIEW_COUNT_ADJUDICATION') {
      if (target.kind !== 'COUNT_SESSION'
          || target.countSessionId == null
          || target.accountCode == null) return;
      setAdjudicationTask(workspace.primaryTask);
      return;
    }
    if (action === 'SETTLE_VARIANCE') {
      if (target.kind !== 'COUNT_SESSION'
          || target.countSessionId == null
          || target.accountCode == null
          || target.accountCode === 'SAFE_RESERVE') return;
      setVarianceTask(workspace.primaryTask);
      return;
    }
    if (action === 'APPROVE_SAFE_CLOSE') {
      if (target.kind !== 'COUNT_SESSION'
          || target.countSessionId == null
          || target.accountCode !== 'SAFE_RESERVE') return;
      setSafeFinalizeTask(workspace.primaryTask);
      return;
    }
    if (action === 'SETTLE_SAFE_SPOT_COUNT') {
      if (target.kind !== 'COUNT_SESSION'
          || target.countSessionId == null
          || target.accountCode !== 'SAFE_RESERVE') return;
      setSpotCountTask(workspace.primaryTask);
      return;
    }
    if (isMovementAction(action)) {
      if (target.accountCode == null) return;
      const account = workspace.accounts.find((candidate) => (
        candidate.accountCode === target.accountCode
        && candidate.allowedActions.includes(action)
      ));
      if (!account) return;
      setMovementTask({ action, account });
      return;
    }
    if (!isCustodyAction(action) || !target.accountCode) return;
    const account = workspace.accounts.find((candidate) => candidate.accountCode === target.accountCode);
    if (!account || !account.allowedActions.includes(action)) return;
    if (action !== 'INITIATE_CUSTODY'
        && (target.kind !== 'CUSTODY_HANDOVER'
          || target.handoverId !== account.pendingCustody?.handoverId)) return;
    setCustodyTask({ action, account });
  };

  const openAccountAction = (account: CashAccountTask, action: CashAllowedAction) => {
    if (!commandsEnabled || !account.allowedActions.includes(action)) return;
    if (action === 'START_COUNT') {
      // 口座カードから数え始める導線（V72 の金庫実査）。今日やること（primaryTask）とは別に、
      // 「数えたくなったとき」に押せる必要がある。ダイアログは primaryTask 形の値を読むので、
      // この口座を指す同じ形を作って渡す。
      // ⚠️ CashCountDialog が見るのは primaryAction と target だけで、label / explanation は
      // 自前の文言を出す。ここの 2 つは画面に出ないので、既存キーを充てるにとどめる
      // （出ない文字列のために三言語のキーを増やさない）。
      setCountTask({
        type: 'START_COUNT',
        label: t('cash.action.startCount'),
        explanation: t('cash.task.startCount'),
        target: { kind: 'ACCOUNT', accountCode: account.accountCode },
        urgency: 'INFORMATIONAL',
        primaryAction: 'START_COUNT',
      });
      return;
    }
    if (action === 'SETTLE_SAFE_SPOT_COUNT') {
      // 数え終えた金庫の出口。対象はその点検セッションそのもの
      const session = account.activeCountSession;
      if (account.accountCode !== 'SAFE_RESERVE' || session == null) return;
      setSpotCountTask({
        type: 'SAFE_ADMIN_APPROVAL_REQUIRED',
        // ダイアログ側が自前の文言を出すので、この 2 つも画面には出ない（上と同じ理由）
        label: t('cash.action.settleSafeSpotCount'),
        explanation: t('cash.task.safeAdminApprovalRequired'),
        target: {
          kind: 'COUNT_SESSION',
          accountCode: account.accountCode,
          countSessionId: session.sessionId,
        },
        urgency: 'ACTION_REQUIRED',
        primaryAction: 'SETTLE_SAFE_SPOT_COUNT',
      });
      return;
    }
    if (isMovementAction(action)) {
      setMovementTask({ action, account });
      return;
    }
    if (action === 'REOPEN_CLOSE') {
      if (account.nextTask !== 'CLOSED' || account.activeClose == null) return;
      setReopenTask(account);
      return;
    }
    if (isCustodyAction(action)) setCustodyTask({ action, account });
  };

  const refreshAfterCommand = async () => {
    if (!await refetch()) {
      throw new Error('cash workspace refresh failed after a recorded command');
    }
  };

  return (
    <div className="min-h-full bg-surface text-content">
      <PageHeader
        title={t('cashWorkspace.pageTitle')}
        subtitle={workspace
          ? t('cashWorkspace.businessDateSubtitle', { date: formatCashBusinessDate(workspace.serverBusinessDate) })
          : t('cashWorkspace.relationship.eyebrow')}
        actions={(
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Badge variant={error != null || !online ? 'amber' : loading ? 'blue' : 'emerald'}>
              {connectionLabel}
            </Badge>
            <a
              href="#cash-help"
              aria-label={t('cashWorkspace.usageLabel')}
              aria-expanded={helpOpen}
              onClick={() => setHelpOpen(true)}
              className="inline-flex min-h-12 items-center rounded-lg border border-line bg-surface-card px-4 text-sm font-semibold text-content hover:bg-surface-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"
            >
              {t('cashWorkspace.usageLabel')}
            </a>
            <Button
              variant="secondary"
              className="min-h-12"
              disabled={refreshing}
              aria-label={refreshing ? t('cashWorkspace.refreshingAriaLabel') : t('cashWorkspace.refreshLabel')}
              onClick={() => void refetch()}
            >
              {refreshing ? t('cashWorkspace.refreshing') : t('cashWorkspace.refreshLabel')}
            </Button>
          </div>
        )}
      />

      {loading && !workspace ? (
        <LoadingState />
      ) : !workspace ? (
        <InitialError onRetry={() => void refetch()} />
      ) : (
        <main className="mx-auto max-w-[1600px] space-y-8 px-4 pb-12 md:px-6">
          <Card className="grid grid-cols-1 gap-3 p-4 text-sm sm:grid-cols-2 md:p-5">
            <p>
              <span className="text-content-secondary">{t('cashWorkspace.businessDateLabel')} </span>
              <strong className="text-content">
                {formatCashBusinessDate(workspace.serverBusinessDate)}
              </strong>
            </p>
            <p className="font-semibold text-content">
              {t('cashWorkspace.operatorLabel', { name: operatorName ?? t('cashWorkspace.operatorUnknown') })}
            </p>
          </Card>

          <details
            id="cash-help"
            open={helpOpen}
            onToggle={(event) => setHelpOpen(event.currentTarget.open)}
            className="rounded-2xl border border-line bg-surface-card px-4 shadow-sm md:px-5"
          >
            <summary className="flex min-h-12 cursor-pointer items-center font-bold text-content focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">
              {t('cashWorkspace.helpSummary')}
            </summary>
            <div className="space-y-2 border-t border-line pb-4 pt-3 text-sm leading-relaxed text-content-secondary">
              <p>{t('cashWorkspace.helpBody1')}</p>
              <p>{t('cashWorkspace.helpBody2')}</p>
            </div>
          </details>

          <FloatingNotice>{error != null && (
            <div data-no-jump="float" role="alert" className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
              <p className="font-semibold text-amber-800 dark:text-amber-300">
                {t('cashWorkspace.staleWarningTitle')}
              </p>
              <p className="mt-1 text-xs text-content-secondary">
                {t('cashWorkspace.staleWarningBody')}
              </p>
            </div>
          )}</FloatingNotice>

          <CashNextTaskPanel
            task={workspace.primaryTask}
            onAction={commandsEnabled && primaryActionDialogSupported ? openPrimaryAction : undefined}
            actionHref={commandsEnabled && primaryRoute ? primaryRoute : undefined}
            unavailableReason={primaryUnavailableReason}
          />

          <CashRelationship />

          <CompanyControlledTotal
            redacted={amountsRedacted}
            amount={workspace.companyControlledCashTotal}
          />

          <section aria-labelledby="cash-accounts-title">
            <div className="mb-3">
              <h2 id="cash-accounts-title" className="text-lg font-bold text-content">{t('cashWorkspace.accountsSectionTitle')}</h2>
              <p className="mt-1 text-sm text-content-secondary">
                {t('cashWorkspace.accountsSectionSubtitle')}
              </p>
            </div>
            {!accountStructureValid ? (
              <Card role="alert" className="border-red-500/30 p-5">
                <p className="font-bold text-red-700 dark:text-red-300">
                  {t('cashWorkspace.accountsInvalidTitle')}
                </p>
                <p className="mt-2 text-sm leading-relaxed text-content-secondary">
                  {t('cashWorkspace.accountsInvalidBody')}
                </p>
              </Card>
            ) : (
              <ul aria-label={t('cashWorkspace.accountsSectionTitle')} className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                {workspace.accounts.map((account) => (
                  <li key={account.accountCode} data-testid="cash-workspace-account">
                    <CashAccountCard
                      account={account}
                      amountsRedacted={amountsRedacted}
                      supportedActions={[
                        ...(account.accountCode === 'SAFE_RESERVE' ? COUNT_ACTIONS : []),
                        ...CUSTODY_ACTIONS, ...MOVEMENT_ACTIONS, ...REOPEN_ACTIONS,
                      ].filter((action) => !(
                        workspace.primaryTask.target.accountCode === account.accountCode
                        && workspace.primaryTask.primaryAction === action
                      ))}
                      onAction={commandsEnabled
                        ? (action) => openAccountAction(account, action)
                        : undefined}
                    />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="cash-orders-title">
            <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
              <div>
                <h2 id="cash-orders-title" className="text-lg font-bold text-content">
                  {t('cashWorkspace.ordersSectionTitle')}
                </h2>
                <p className="mt-1 text-sm text-content-secondary">
                  {t('cashWorkspace.ordersSectionSubtitle')}
                </p>
              </div>
              {workspace.outstandingCashOrdersTruncated && (
                <span className="text-xs text-content-secondary">
                  {t('cashWorkspace.ordersTruncatedNotice', {
                    total: workspace.outstandingCashOrderCount,
                    shown: workspace.outstandingCashOrders.length,
                  })}
                </span>
              )}
            </div>
            {workspace.outstandingCashOrders.length === 0 ? (
              <Card className="p-5 text-sm text-content-secondary">{t('cashWorkspace.ordersEmpty')}</Card>
            ) : (
              <ul
                aria-label={t('cashWorkspace.ordersSectionTitle')}
                className="grid grid-cols-1 gap-3 xl:grid-cols-2"
              >
                {workspace.outstandingCashOrders.map((order) => (
                  <OutstandingOrderCard
                    key={`${order.slipId}-${order.slipVersion}`}
                    order={order}
                    amountsRedacted={amountsRedacted}
                  />
                ))}
              </ul>
            )}
          </section>

          <QuickLinks />
        </main>
      )}

      {countTask && (
        <CashCountDialog
          task={countTask}
          onClose={() => setCountTask(null)}
          onStarted={async () => {
            setBlindCountRedactionOverride(true);
            await refreshAfterCommand();
          }}
          onCompleted={async () => {
            await refreshAfterCommand();
            setBlindCountRedactionOverride(false);
          }}
        />
      )}

      {baselineTask && (
        <CashBaselineDialog
          task={baselineTask}
          onClose={() => setBaselineTask(null)}
          onCompleted={refreshAfterCommand}
        />
      )}

      {adjudicationTask && (
        <CashAdjudicationDialog
          task={adjudicationTask}
          onClose={() => setAdjudicationTask(null)}
          onCompleted={refreshAfterCommand}
        />
      )}

      {orderTask && (
        <CashOrderHandoverDialog
          task={orderTask.task}
          order={orderTask.order}
          onClose={() => setOrderTask(null)}
          onCompleted={refreshAfterCommand}
        />
      )}

      {custodyTask && (
        <CashCustodyDialog
          action={custodyTask.action}
          account={custodyTask.account}
          onClose={() => setCustodyTask(null)}
          onCompleted={refreshAfterCommand}
        />
      )}

      {movementTask && (
        <CashMovementDialog
          action={movementTask.action}
          account={movementTask.account}
          onClose={() => setMovementTask(null)}
          onCompleted={refreshAfterCommand}
        />
      )}

      {reopenTask && (
        <CashReopenDialog
          account={reopenTask}
          onClose={() => setReopenTask(null)}
          onCompleted={refreshAfterCommand}
        />
      )}

      {varianceTask && (
        <CashVarianceSettlementDialog
          task={varianceTask}
          onClose={() => setVarianceTask(null)}
          onCompleted={refreshAfterCommand}
        />
      )}

      {safeFinalizeTask && (
        <CashSafeFinalizeDialog
          task={safeFinalizeTask}
          onClose={() => setSafeFinalizeTask(null)}
          onCompleted={refreshAfterCommand}
        />
      )}

      {spotCountTask && (
        <CashSpotCountSettleDialog
          task={spotCountTask}
          onClose={() => setSpotCountTask(null)}
          onCompleted={refreshAfterCommand}
        />
      )}
    </div>
  );
}
