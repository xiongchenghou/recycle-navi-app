import Badge from '../ui/Badge';
import type { OverdueSeverity } from '../../utils/receivableSchedule';
import { useI18n } from '../../i18n/useI18n';

/**
 * 売掛金の状態・緊急度バッジ。色は買掛側（PayablesPage）と鏡像で揃える:
 * 未収=orange（未払と同格）/ 一部入金=blue / 回収済=emerald / 取消=red。
 */

/** 状態列は空白を作らない — 未到期でも「未収」を出す（旧画面は典型データで全行空白だった） */
export function StatusBadge({ status }: { status: string }) {
  const { t } = useI18n();
  if (status === 'partial_paid') return <Badge variant="blue" size="sm">{t('receivables.status.partial')}</Badge>;
  if (status === 'settled') return <Badge variant="emerald" size="sm">{t('receivables.status.settled')}</Badge>;
  return <Badge variant="orange" size="sm">{t('receivables.status.open')}</Badge>;
}

const SEVERITY_VARIANT: Record<OverdueSeverity, 'gray' | 'amber' | 'orange' | 'red'> = {
  none: 'gray',
  'due-today': 'amber',
  warn: 'orange',
  alert: 'red',
  severe: 'red',
};

const severityKey = {
  'due-today': 'receivables.severity.dueToday',
  warn: 'receivables.severity.warn',
  alert: 'receivables.severity.alert',
  severe: 'receivables.severity.severe',
} as const;

/** 超過の段階バッジ。none は何も出さない（状態バッジ側が「未収」を出す） */
export function SeverityBadge({
  severity,
  overdueDays,
}: {
  severity: OverdueSeverity;
  overdueDays?: number | null;
}) {
  const { t } = useI18n();
  if (severity === 'none') return null;
  const label = t(severityKey[severity]);
  return (
    <Badge
      variant={SEVERITY_VARIANT[severity]}
      size="sm"
      className={severity === 'severe' ? 'font-bold' : undefined}
    >
      {label}
      {overdueDays != null && overdueDays > 0 ? ` ${t('receivables.days', { count: overdueDays })}` : ''}
    </Badge>
  );
}

/** 督促の次回対応。期日到来 = amber バッジ、未来 = 灰字の予告 */
export function FollowUpBadge({ due, date }: { due: boolean; date: string | null }) {
  const { t } = useI18n();
  if (!date) return null;
  if (due) return <Badge variant="amber" size="sm">{t('receivables.followUp.required')}</Badge>;
  return (
    <span className="system-caption text-2xs text-content-tertiary whitespace-nowrap">
      {t('receivables.followUp.next', { date: date.slice(5).replace('-', '/') })}
    </span>
  );
}
