import { Fragment, useState } from 'react';
import type { Payment } from '../../api/payments';
import { formatYen } from '../../utils/money';
import { receivableMethodLabel, type HistoryPeriod } from '../../utils/receivables';
import Badge from '../ui/Badge';
import { useI18n } from '../../i18n/useI18n';
import { DateField } from '../ui';

function ymd(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 10).replace(/-/g, '/');
}

/**
 * 入金履歴 — 何が入って、どの出荷に消えたか。
 * 行を開くと消込明細（データは応答に同梱済み・追加請求なし）。
 * 未充当が残る行は amber で目立たせ、その場で「充当」に進める。
 * 訂正は「取消 + 元値を引き継いだ再登録」（親が ConfirmDialog を経由して実行）。
 */
export default function PaymentHistoryView({
  payments,
  period,
  from,
  to,
  onPeriodChange,
  onCustomChange,
  nameOf,
  onVoid,
  onRevise,
  onAllocate,
}: {
  /** 期間フィルタ適用済みの行 */
  payments: Payment[];
  period: HistoryPeriod;
  from: string | null;
  to: string | null;
  onPeriodChange: (p: HistoryPeriod) => void;
  onCustomChange: (from: string | null, to: string | null) => void;
  nameOf: (customerId: number) => string;
  onVoid: (p: Payment) => void;
  onRevise: (p: Payment) => void;
  onAllocate: (p: Payment) => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState<number | null>(null);
  const periodLabels: { value: HistoryPeriod; label: string }[] = [
    { value: 'thisMonth', label: t('receivables.history.thisMonth') },
    { value: 'lastMonth', label: t('receivables.history.lastMonth') },
    { value: 'all', label: t('receivables.history.all') },
  ];

  const filterBar = (
    <div className="flex flex-wrap items-center gap-2 p-3 border-b border-line bg-surface-alt">
      <div className="system-tab-track system-panel items-center rounded-lg border border-line overflow-hidden bg-surface-card">
        {periodLabels.map((p) => (
          <button
            key={p.value}
            type="button"
            onClick={() => onPeriodChange(p.value)}
            className={`system-action px-3 py-1.5 text-xs font-medium min-h-[36px] ${
              period === p.value
                ? 'bg-blue-600 text-white'
                : 'text-content-secondary hover:bg-surface-hover'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
      <DateField kind="range" allowOpen from={from} to={to}
        ariaLabelFrom={t('receivables.history.startDate')} ariaLabelTo={t('receivables.history.endDate')}
        onChange={r => onCustomChange(r.from || null, r.to || null)} />
      <span className="system-caption ml-auto text-xs text-content-tertiary">{t('receivables.count.entries', { count: payments.length })}</span>
    </div>
  );

  const emptyState = (
    <div className="p-10 text-center">
      <p className="text-sm font-semibold text-content">
        {period === 'all' && !from && !to ? t('receivables.history.empty') : t('receivables.history.noMatch')}
      </p>
      {(period !== 'all' || from || to) && (
        <button
          type="button"
          onClick={() => onPeriodChange('all')}
          className="system-action mt-2 text-xs font-semibold text-blue-600 hover:underline"
        >
          {t('receivables.history.showAll')}
        </button>
      )}
    </div>
  );

  const actions = (p: Payment) => {
    const voided = p.status === 'VOIDED';
    if (voided) return <Badge variant="red" size="sm">{t('receivables.history.voided')}</Badge>;
    const unalloc = Number(p.unallocatedAmount ?? 0);
    return (
      <span className="inline-flex items-center gap-3 whitespace-nowrap">
        {unalloc > 0 && (
          <button type="button" onClick={() => onAllocate(p)} className="system-action text-xs font-semibold text-blue-600 hover:underline">
            {t('receivables.history.allocate')}
          </button>
        )}
        <button type="button" onClick={() => onRevise(p)} className="system-action text-xs font-medium text-content-secondary hover:underline">
          {t('receivables.history.revise')}
        </button>
        <button type="button" onClick={() => onVoid(p)} className="system-action text-xs font-medium accent-red hover:underline">
          {t('receivables.history.void')}
        </button>
      </span>
    );
  };

  const allocationDetail = (p: Payment) => (
    <div className="system-caption px-6 py-2 text-xs">
      {p.allocations.length === 0 ? (
        <span className="text-content-tertiary">{t('receivables.history.noAllocation')}</span>
      ) : (
        <ul className="space-y-0.5">
          {p.allocations.map((a) => (
            <li key={a.id} className="flex items-center gap-3">
              <span className="font-mono text-content-secondary">{a.shipmentNo ?? t('receivables.history.shipmentFallback', { id: a.shipmentId })}</span>
              <span className="system-number tabular-nums">{formatYen(a.allocatedAmount)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div>
      {filterBar}
      {payments.length === 0 ? (
        emptyState
      ) : (
        <>
          {/* デスクトップ */}
          <div className="system-data-region hidden md:block overflow-x-auto">
            <table className="system-table w-full min-w-[860px] text-sm">
              <thead>
                <tr className="bg-surface-alt border-b border-line text-xs text-content-secondary">
                  <th className="px-3 py-2 text-left font-semibold w-8" aria-label={t('receivables.common.expand')} />
                  <th className="px-3 py-2 text-left font-semibold">{t('receivables.history.paymentDate')}</th>
                  <th className="px-3 py-2 text-left font-semibold">{t('receivables.customer.buyer')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('receivables.common.amount')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('receivables.history.allocated')}</th>
                  <th className="px-3 py-2 text-right font-semibold">{t('receivables.history.unallocated')}</th>
                  <th className="px-3 py-2 text-left font-semibold">{t('receivables.common.method')}</th>
                  <th className="px-3 py-2 text-left font-semibold">{t('receivables.common.operator')}</th>
                  <th className="px-3 py-2 text-left font-semibold">{t('receivables.common.notes')}</th>
                  <th className="px-3 py-2 text-center font-semibold">{t('receivables.common.actions')}</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((p) => {
                  const voided = p.status === 'VOIDED';
                  const unalloc = Number(p.unallocatedAmount ?? 0);
                  const isOpen = expanded === p.id;
                  return (
                    <Fragment key={p.id}>
                      <tr className={`border-b border-line hover:bg-surface-hover ${voided ? 'opacity-60' : ''}`}>
                        <td className="px-3 py-2">
                          <button
                            type="button"
                            onClick={() => setExpanded(isOpen ? null : p.id)}
                            className="system-action text-content-tertiary hover:text-content"
                            aria-expanded={isOpen}
                            aria-label={t('receivables.history.allocationDetail')}
                          >
                            {isOpen ? '▾' : '▸'}
                          </button>
                        </td>
                        <td className={`px-3 py-2 whitespace-nowrap ${voided ? 'line-through' : ''}`}>{ymd(p.paymentDate)}</td>
                        <td className="px-3 py-2">{p.customerName || nameOf(p.customerId)}</td>
                        <td className={`system-number px-3 py-2 text-right tabular-nums font-medium ${voided ? 'line-through' : ''}`}>
                          {formatYen(p.amount)}
                        </td>
                        <td className="system-number px-3 py-2 text-right tabular-nums text-content-secondary">
                          {formatYen(p.allocatedTotal)}
                        </td>
                        <td className="px-3 py-2 text-right">
                          {!voided && unalloc > 0 ? (
                            <Badge variant="amber" size="sm" className="system-number tabular-nums">{formatYen(unalloc)}</Badge>
                          ) : (
                            <span className="text-content-tertiary">—</span>
                          )}
                        </td>
                        <td className="px-3 py-2 text-content-secondary whitespace-nowrap">{receivableMethodLabel(p.paymentMethod)}</td>
                        <td className="px-3 py-2 text-content-secondary">{p.operatorName || '—'}</td>
                        <td className="px-3 py-2 text-xs text-content-tertiary max-w-[220px] truncate" title={p.notes ?? ''}>
                          {p.notes || ''}
                        </td>
                        <td className="px-3 py-2 text-center">{actions(p)}</td>
                      </tr>
                      {isOpen && (
                        <tr className="border-b border-line bg-surface-alt/50">
                          <td colSpan={10} className="p-0">{allocationDetail(p)}</td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* モバイル */}
          <div className="md:hidden divide-y divide-line">
            {payments.map((p) => {
              const voided = p.status === 'VOIDED';
              const unalloc = Number(p.unallocatedAmount ?? 0);
              const isOpen = expanded === p.id;
              return (
                <div key={p.id} className={voided ? 'opacity-60' : ''}>
                  <button
                    type="button"
                    onClick={() => setExpanded(isOpen ? null : p.id)}
                    className="system-action w-full text-left px-4 py-3 min-h-[44px] hover:bg-surface-hover"
                    aria-expanded={isOpen}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className={`text-sm text-content ${voided ? 'line-through' : ''}`}>
                        {ymd(p.paymentDate)} ・ {p.customerName || nameOf(p.customerId)}
                      </span>
                      <span className={`system-number tabular-nums font-bold shrink-0 ${voided ? 'line-through' : ''}`}>
                        {formatYen(p.amount)}
                      </span>
                    </div>
                    <div className="system-caption mt-1 flex flex-wrap items-center gap-1.5 text-xs text-content-tertiary">
                      <span>{receivableMethodLabel(p.paymentMethod)}</span>
                      <span>{t('receivables.history.allocatedAmount', { amount: formatYen(p.allocatedTotal) })}</span>
                      {!voided && unalloc > 0 && (
                        <Badge variant="amber" size="sm" className="system-number tabular-nums">{t('receivables.history.unallocatedAmount', { amount: formatYen(unalloc) })}</Badge>
                      )}
                      {voided && <Badge variant="red" size="sm">{t('receivables.history.voided')}</Badge>}
                    </div>
                  </button>
                  {isOpen && (
                    <div className="pb-2">
                      {allocationDetail(p)}
                      {!voided && <div className="px-6 pb-1">{actions(p)}</div>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
