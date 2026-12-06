import { Card, Skeleton } from '../ui';
import { formatYen } from '../../utils/money';
import type { ReceivableKpi } from '../../utils/receivables';
import { useI18n } from '../../i18n/useI18n';
import UnknownValue from '../ui/UnknownValue';

/**
 * KPI 4枚。旧4枚（未収/一部入金/期日超過/本日期日）は状態切りと時間切りが
 * 直交していて合計が合わなかった。新4枚は独立した4つの問いに答える:
 * 全部でいくら / どれだけ危険 / 今月いくら入るはず / 入ったのに消えていない金はいくら。
 * 数字は原則無彩（配色憲法§4）— 語義色は「危険が実在するとき」だけ点ける。
 */
function KpiCard({
  label,
  amount,
  count,
  countUnit,
  tone,
  onClick,
  hint,
  viewTitle,
}: {
  label: string;
  /** `null` = 読めなかった（0 と見せない） */
  amount: number | null;
  count: number | null;
  countUnit?: string;
  /** red/amber は amount > 0 のときだけ着色（静かな画面は無彩のまま） */
  tone?: 'red' | 'amber';
  onClick?: () => void;
  hint?: string;
  viewTitle?: string;
}) {
  const toneCls =
    tone === 'red' && (amount ?? 0) > 0
      ? 'accent-red'
      : tone === 'amber' && (amount ?? 0) > 0
        ? 'accent-amber'
        : 'text-content';
  const body = (
    <>
      <div className="system-caption system-label text-xs font-medium text-content-secondary">{label}</div>
      <div className={`system-metric system-number mt-1 text-xl font-bold tabular-nums ${toneCls}`}>{amount == null ? <UnknownValue prefix="¥" /> : formatYen(amount)}</div>
      <div className="system-caption mt-0.5 text-[11px] text-content-tertiary">
        {count == null ? '—' : count} {countUnit ?? ''}
        {hint ? ` ・ ${hint}` : ''}
      </div>
    </>
  );
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className="system-action text-left w-full" title={viewTitle}>
        <Card className="p-4 h-full transition-colors hover:bg-surface-hover">{body}</Card>
      </button>
    );
  }
  return <Card className="p-4 h-full">{body}</Card>;
}

export default function SummaryCards({
  kpi,
  unallocated,
  loading,
  failed = false,
  onGoOverdue,
  onGoUnallocated,
}: {
  kpi: ReceivableKpi | null;
  unallocated: { amount: number; count: number } | null;
  loading: boolean;
  /** 期日超過カード → 買主別（超過が先頭に並ぶ） */
  onGoOverdue: () => void;
  /** 未収を読めなかった（KPI を 0 と見せない） */
  failed?: boolean;
  /** 未充当カード → 入金履歴（充当の続きはそこから） */
  onGoUnallocated: () => void;
}) {
  const { t } = useI18n();
  if (loading && !kpi) {
    return (
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {[0, 1, 2, 3].map((i) => (
          <Skeleton key={i} className="h-[92px] rounded-2xl" />
        ))}
      </div>
    );
  }
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
      <KpiCard label={t('receivables.kpi.openTotal')} amount={failed ? null : kpi?.openTotal ?? 0} count={failed ? null : kpi?.openCount ?? 0} countUnit={t('receivables.count.unit')} />
      <KpiCard
        label={t('receivables.kpi.overdue')}
        amount={failed ? null : kpi?.overdueAmount ?? 0}
        count={failed ? null : kpi?.overdueCount ?? 0}
        tone="red"
        onClick={onGoOverdue}
        countUnit={t('receivables.count.unit')}
        viewTitle={t('receivables.kpi.view', { label: t('receivables.kpi.overdue') })}
      />
      <KpiCard
        label={t('receivables.kpi.monthDue')}
        amount={failed ? null : kpi?.monthDueAmount ?? 0}
        count={failed ? null : kpi?.monthDueCount ?? 0}
        countUnit={t('receivables.count.unit')}
      />
      <KpiCard
        label={t('receivables.kpi.unallocated')}
        amount={!loading && !unallocated ? null : unallocated?.amount ?? 0}
        count={!loading && !unallocated ? null : unallocated?.count ?? 0}
        tone="amber"
        onClick={onGoUnallocated}
        countUnit={t('receivables.count.unit')}
        viewTitle={t('receivables.kpi.view', { label: t('receivables.kpi.unallocated') })}
        hint={unallocated && unallocated.amount > 0 ? t('receivables.kpi.unallocatedHint') : undefined}
      />
    </div>
  );
}
