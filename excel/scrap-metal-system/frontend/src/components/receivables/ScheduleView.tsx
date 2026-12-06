import { useState } from 'react';
import type { ReceivableShipmentRow } from '../../api/payments';
import { formatYen } from '../../utils/money';
import { remainingOf, type ScheduleGroup } from '../../utils/receivableSchedule';
import Badge from '../ui/Badge';
import { useI18n } from '../../i18n/useI18n';

function ymd(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 10).replace(/-/g, '/');
}

function localToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * 回収予定（期日 → 買主 の2段）。「いつ・いくら入るはず」を答える時間視点。
 * 買主行は開いて出荷明細まで追える（買掛の支払予定表と同じ作り）。
 */
export default function ScheduleView({
  schedule,
  onRecordPayment,
}: {
  schedule: ScheduleGroup<ReceivableShipmentRow>[];
  onRecordPayment: (preset: { customerId: number; amount: number }) => void;
}) {
  const { t } = useI18n();
  const [expanded, setExpanded] = useState<string | null>(null);
  const today = localToday();

  if (schedule.length === 0) {
    return (
      <div className="p-10 text-center">
        <svg className="w-10 h-10 mx-auto text-content-tertiary" fill="none" viewBox="0 0 24 24" strokeWidth={1.2} stroke="currentColor" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" d="M6.75 3v2.25M17.25 3v2.25M3 18.75V7.5a2.25 2.25 0 0 1 2.25-2.25h13.5A2.25 2.25 0 0 1 21 7.5v11.25m-18 0A2.25 2.25 0 0 0 5.25 21h13.5A2.25 2.25 0 0 0 21 18.75m-18 0v-7.5A2.25 2.25 0 0 1 5.25 9h13.5A2.25 2.25 0 0 1 21 11.25v7.5" />
        </svg>
        <p className="mt-2 text-sm font-semibold text-content">{t('receivables.schedule.empty')}</p>
        <p className="system-note mt-1 text-xs text-content-tertiary">{t('receivables.schedule.emptyHint')}</p>
      </div>
    );
  }

  return (
    <div className="divide-y divide-line">
      {schedule.map((g) => {
        const isOverdueGroup = g.dueDate != null && g.dueDate < today;
        return (
          <div key={g.dueDate ?? 'none'} className="p-3">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-sm font-semibold text-content">
                {g.dueDate ? ymd(g.dueDate) : t('receivables.schedule.noDueDate')}
              </span>
              {isOverdueGroup && <Badge variant="red" size="sm">{t('receivables.kpi.overdue')}</Badge>}
              {g.dueDate === today && <Badge variant="amber" size="sm">{t('receivables.schedule.today')}</Badge>}
              <span className="system-caption text-xs text-content-tertiary">{t('receivables.count.companies', { count: g.customers.length })}</span>
              <span className="system-number ml-auto text-sm font-bold tabular-nums">{formatYen(g.total)}</span>
            </div>
            <div className="space-y-1">
              {g.customers.map((c) => {
                const key = `${g.dueDate ?? 'none'}:${c.customerId ?? c.customerName}`;
                const isOpen = expanded === key;
                return (
                  <div key={key} className="rounded bg-surface-alt">
                    <button
                      type="button"
                      onClick={() => setExpanded(isOpen ? null : key)}
                      className="system-action w-full flex items-center gap-2 px-2 py-1.5 min-h-[40px] text-left hover:bg-surface-hover rounded"
                      aria-expanded={isOpen}
                    >
                      <span className="system-caption text-content-tertiary text-xs">{isOpen ? '▾' : '▸'}</span>
                      <span className="text-sm text-content">{c.customerName || t('receivables.customer.unnamed')}</span>
                      <span className="system-caption text-xs text-content-tertiary">{t('receivables.count.entries', { count: c.shipments.length })}</span>
                      <span className="system-number ml-auto text-sm tabular-nums font-medium">{formatYen(c.total)}</span>
                    </button>
                    {isOpen && (
                      <div className="px-3 pb-2 space-y-1">
                        {c.shipments.map((s) => (
                          <div key={s.shipmentId} className="system-caption flex items-center gap-3 text-xs">
                            <span className="font-mono text-content-secondary w-40 truncate">{s.shipmentNo}</span>
                            <span className="text-content-tertiary w-20">{ymd(s.shipmentDate)}</span>
                            <span className="system-number ml-auto tabular-nums">{formatYen(remainingOf(s))}</span>
                          </div>
                        ))}
                        {c.customerId != null && (
                          <div className="pt-1">
                            <button
                              type="button"
                              onClick={() =>
                                onRecordPayment({ customerId: c.customerId!, amount: c.total })
                              }
                              className="system-action text-xs font-semibold text-blue-600 hover:underline min-h-[32px]"
                            >
                              {t('receivables.schedule.recordDuePayment', { amount: formatYen(c.total) })}
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
