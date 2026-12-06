import { Link } from 'react-router-dom';
import { Button, Card } from '../ui';
import type {
  CashAllowedAction,
  CashPrimaryTask,
  CashPrimaryTaskTarget,
} from '../../types/cashControl';
import { useI18n } from '../../i18n/useI18n';
import type { CashPresentationT } from '../../utils/cashControlPresentation';
import {
  cashAccountPresentation,
  cashAllowedActionLabel,
} from '../../utils/cashControlPresentation';

type CashNextTaskPanelProps = {
  task: CashPrimaryTask;
  onAction?: (action: CashAllowedAction, target: CashPrimaryTaskTarget) => void;
  actionHref?: string;
  unavailableReason?: string;
};

function targetLabel(target: CashPrimaryTaskTarget, t: CashPresentationT): string | null {
  if (!target.accountCode) return null;
  return cashAccountPresentation(target.accountCode, t).name;
}

export default function CashNextTaskPanel({
  task,
  onAction,
  actionHref,
  unavailableReason,
}: CashNextTaskPanelProps) {
  const { t } = useI18n();
  const actionLabel = task.primaryAction ? cashAllowedActionLabel(task.primaryAction, t) : null;
  const target = targetLabel(task.target, t);
  const blocking = task.urgency === 'BLOCKING';
  const eyebrow = task.primaryAction
    ? t('cashDialog.nextTask.eyebrowSingle')
    : task.urgency === 'INFORMATIONAL'
      ? t('cashDialog.nextTask.eyebrowInfo')
      : t('cashDialog.nextTask.eyebrowConfirm');

  return (
    <Card
      role={blocking ? 'alert' : undefined}
      aria-live="polite"
      className={[
        'overflow-hidden border-l-4 p-5 md:p-6',
        blocking
          ? 'border-red-500 bg-red-500/5'
          : task.urgency === 'ACTION_REQUIRED'
            ? 'border-l-blue-600 border-blue-500/30 bg-blue-500/5'
            : 'border-l-emerald-600 border-emerald-500/30 bg-emerald-500/5',
      ].join(' ')}
    >
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_auto] lg:items-center">
        <div className="min-w-0">
          <p className="text-2xs font-bold uppercase tracking-[0.1em] text-blue-700 dark:text-blue-300">
            {eyebrow}
          </p>
          {/* task.label / task.explanation / task.blockingReason はサーバーが組み立てる業務文言。
              画面の言語設定では訳さない（サーバー生成メッセージは対象外の既定方針） */}
          <h2 className="mt-2 text-xl font-extrabold leading-snug text-content md:text-2xl">
            {task.label}
          </h2>
          <p className="mt-2 max-w-4xl text-sm leading-relaxed text-content-secondary">
            {task.explanation}
          </p>
          {target && <p className="mt-3 text-sm font-semibold text-content">{t('cashDialog.nextTask.target', { target })}</p>}
          {task.blockingReason && (
            <p className="mt-3 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm font-semibold text-red-700 dark:text-red-300">
              {task.blockingReason}
            </p>
          )}
        </div>

        {task.primaryAction && actionLabel && (
          onAction ? (
            <Button
              className="min-h-12 w-full px-6 text-sm font-bold lg:w-auto"
              onClick={() => onAction(task.primaryAction as CashAllowedAction, task.target)}
            >
              {actionLabel}
            </Button>
          ) : actionHref ? (
            <Link
              to={actionHref}
              className="inline-flex min-h-12 w-full items-center justify-center rounded-lg bg-blue-600 px-6 text-sm font-bold text-white transition-colors hover:bg-blue-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:ring-offset-2 lg:w-auto"
            >
              {actionLabel}
            </Link>
          ) : (
            <div className="max-w-sm">
              <Button className="min-h-12 w-full px-6 text-sm font-bold" disabled>
                {actionLabel}
              </Button>
              <p className="mt-2 text-xs leading-relaxed text-content-secondary">
                {unavailableReason ?? t('cashDialog.nextTask.unavailableDefault')}
              </p>
            </div>
          )
        )}

        {task.primaryAction && !actionLabel && (
          <div className="max-w-sm rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-sm font-semibold text-red-700 dark:text-red-300">
            {t('cashDialog.nextTask.cannotShowAction')}
          </div>
        )}
      </div>
    </Card>
  );
}
