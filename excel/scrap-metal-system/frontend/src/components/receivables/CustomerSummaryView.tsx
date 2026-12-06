import { Fragment, useEffect, useState } from 'react';
import { paymentApi, type CollectionLog, type ReceivableShipmentRow } from '../../api/payments';
import { formatYen } from '../../utils/money';
import {
  collectionMethodLabel,
  nextFollowUp,
  type CustomerReceivable,
} from '../../utils/receivables';
import { daysUntilDue, overdueSeverity, remainingOf } from '../../utils/receivableSchedule';
import { FollowUpBadge, SeverityBadge, StatusBadge } from './ReceivableBadges';
import DueDateEditor from './DueDateEditor';
import { useI18n } from '../../i18n/useI18n';
import { buildHistoryUrl } from '../../utils/historyLinks';

function ymd(iso: string | null | undefined): string {
  if (!iso) return '—';
  return iso.slice(0, 10).replace(/-/g, '/');
}

/**
 * 買主別ビュー — 「誰が・いくら・いつから欠けているか」に最初に答える主視図。
 * 並びは緊急度→残額（1行目 = いま一番電話すべき相手）。行を開くと
 * その買主の全未収出荷・督促履歴・入金/督促の CTA が出る。
 */
export default function CustomerSummaryView({
  summaries,
  latestLogs,
  logsVersion,
  onRecordPayment,
  onRecordLog,
  onOpenCustomer,
  onRowsChanged,
}: {
  summaries: CustomerReceivable<ReceivableShipmentRow>[];
  /** customerId → 最新督促（要フォロー判定用） */
  latestLogs: Map<number, CollectionLog>;
  /** 督促を書き込んだら増える。展開中の履歴キャッシュを捨てる合図 */
  logsVersion: number;
  onRecordPayment: (preset: { customerId: number; amount: number }) => void;
  onRecordLog: (customerId: number, customerName: string) => void;
  onOpenCustomer: (customerId: number) => void;
  onRowsChanged: () => void;
}) {
  const { t } = useI18n();
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [logsByCustomer, setLogsByCustomer] = useState<Record<number, CollectionLog[] | 'loading' | 'error'>>({});
  const [logsOpen, setLogsOpen] = useState<Record<number, boolean>>({});
  const collectionLabel = (method: string | null | undefined) => {
    if (method === 'PHONE') return t('receivables.collection.phone');
    if (method === 'EMAIL') return t('receivables.collection.email');
    if (method === 'VISIT') return t('receivables.collection.visit');
    if (method === 'LETTER') return t('receivables.collection.letter');
    if (method === 'OTHER') return t('receivables.collection.other');
    return collectionMethodLabel(method);
  };

  const keyOf = (c: CustomerReceivable) =>
    c.customerId != null ? `id:${c.customerId}` : `name:${c.customerName}`;

  const loadLogs = (customerId: number) => {
    setLogsByCustomer((m) => ({ ...m, [customerId]: 'loading' }));
    paymentApi
      .collectionLogs(customerId)
      // 失敗を空配列で偽装しない — 「記録なし」と「取れなかった」は催收判断で別物
      .then((r) => setLogsByCustomer((m) => ({ ...m, [customerId]: r.data ?? [] })))
      .catch(() => setLogsByCustomer((m) => ({ ...m, [customerId]: 'error' })));
  };

  useEffect(() => {
    // 督促が増えたらキャッシュを捨て、展開中の買主はその場で取り直す —
    // 捨てるだけだと、いま記録した督促が消えたように見える（閉じて開くまで戻らない）
    setLogsByCustomer({});
    if (expandedKey != null) {
      const open = summaries.find((s) => keyOf(s) === expandedKey);
      if (open?.customerId != null) loadLogs(open.customerId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [logsVersion]);

  const toggle = (c: CustomerReceivable<ReceivableShipmentRow>) => {
    const k = keyOf(c);
    const next = expandedKey === k ? null : k;
    setExpandedKey(next);
    if (next && c.customerId != null && logsByCustomer[c.customerId] == null) {
      loadLogs(c.customerId);
    }
  };

  if (summaries.length === 0) {
    return (
      <div className="p-10 text-center">
        <svg className="w-10 h-10 mx-auto text-content-tertiary" fill="none" viewBox="0 0 24 24" strokeWidth={1.2} stroke="currentColor" aria-hidden>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12.75 11.25 15 15 9.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Z" />
        </svg>
        <p className="mt-2 text-sm font-semibold text-content">{t('receivables.customer.empty')}</p>
        <p className="system-note mt-1 text-xs text-content-tertiary">{t('receivables.customer.emptyHint')}</p>
      </div>
    );
  }

  const renderExpanded = (c: CustomerReceivable<ReceivableShipmentRow>) => {
    const logs = c.customerId != null ? logsByCustomer[c.customerId] : undefined;
    const open = c.customerId != null && logsOpen[c.customerId];
    const shownLogs = Array.isArray(logs) ? (open ? logs : logs.slice(0, 3)) : [];
    return (
      <div className="px-4 py-3 space-y-3">
        {/* 出荷明細 */}
        <div className="system-data-region overflow-x-auto">
          <table className="system-table w-full min-w-[680px] text-xs">
            <thead>
              <tr className="text-content-secondary border-b border-line">
                <th className="py-1.5 pr-3 text-left font-semibold">{t('receivables.customer.shipmentDate')}</th>
                <th className="py-1.5 pr-3 text-left font-semibold">{t('receivables.customer.shipmentNo')}</th>
                <th className="py-1.5 pr-3 text-right font-semibold">{t('receivables.customer.taxIncluded')}</th>
                <th className="py-1.5 pr-3 text-right font-semibold">{t('receivables.customer.paid')}</th>
                <th className="py-1.5 pr-3 text-right font-semibold">{t('receivables.customer.remaining')}</th>
                <th className="py-1.5 pr-3 text-left font-semibold">{t('receivables.customer.dueDate')}</th>
                <th className="py-1.5 pr-3 text-left font-semibold">{t('receivables.customer.status')}</th>
                <th className="py-1.5 text-right font-semibold">{t('receivables.common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {c.shipments.map((s) => {
                const d = daysUntilDue(s);
                return (
                  <tr key={s.shipmentId} className="border-b border-line last:border-b-0">
                    <td className="py-1.5 pr-3 whitespace-nowrap">{ymd(s.shipmentDate)}</td>
                    <td className="py-1.5 pr-3 font-mono text-content-secondary whitespace-nowrap">
                      {s.shipmentNo}
                      {/* 元伝票への導線。「この ¥X は何を売った金か」を催収の場で 1 クリックで
                          確かめられる（以前は文字だけで、伝票番号を控えて履歴で手検索だった F-15②） */}
                      {s.source === 'SLIP' && (
                        s.slipNo != null ? (
                          <a
                            href={buildHistoryUrl({ slipNo: s.slipNo })}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="system-caption ml-1 text-[10px] underline text-blue-600 dark:text-blue-400 hover:no-underline"
                            title={t('receivables.customer.openSourceSlip')}
                          >
                            {t('receivables.customer.slipNo', { no: s.slipNo })}
                          </a>
                        ) : (
                          <span className="system-caption ml-1 text-[10px] text-content-tertiary">{t('receivables.customer.fromSlip')}</span>
                        )
                      )}
                    </td>
                    <td className="system-number py-1.5 pr-3 text-right tabular-nums">{formatYen(s.totalInclTax)}</td>
                    <td className="system-number py-1.5 pr-3 text-right tabular-nums text-content-secondary">
                      {Number(s.paidAmount ?? 0) > 0 ? formatYen(s.paidAmount) : '—'}
                    </td>
                    <td className="system-number py-1.5 pr-3 text-right tabular-nums font-semibold">{formatYen(remainingOf(s))}</td>
                    <td className="py-1.5 pr-3">
                      <DueDateEditor shipmentId={s.shipmentId} value={s.paymentDueDate} onSaved={onRowsChanged} />
                    </td>
                    <td className="py-1.5 pr-3">
                      <span className="inline-flex items-center gap-1">
                        <StatusBadge status={s.status} />
                        <SeverityBadge severity={overdueSeverity(s)} overdueDays={d != null && d < 0 ? -d : null} />
                      </span>
                    </td>
                    <td className="py-1.5 text-right whitespace-nowrap">
                      {c.customerId != null && (
                        <button
                          type="button"
                          onClick={() => onRecordPayment({ customerId: c.customerId!, amount: remainingOf(s) })}
                          className="system-action text-xs font-semibold text-blue-600 hover:underline"
                        >
                          {t('receivables.customer.recordThis')}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* 督促履歴 */}
        {c.customerId != null && (
          <div className="rounded-lg bg-surface-alt px-3 py-2">
            <div className="system-caption flex items-center gap-2 text-xs text-content-secondary">
              <span className="font-semibold">{t('receivables.collection.title')}</span>
              {logs === 'loading' && <span className="text-content-tertiary">{t('receivables.common.loading')}</span>}
              {logs === 'error' && (
                <span className="inline-flex items-center gap-2">
                  <span className="accent-red">{t('receivables.collection.loadFailed')}</span>
                  <button
                    type="button"
                    onClick={() => loadLogs(c.customerId!)}
                    className="system-action font-semibold text-blue-600 hover:underline"
                  >
                    {t('receivables.common.retry')}
                  </button>
                </span>
              )}
              {Array.isArray(logs) && logs.length === 0 && (
                <span className="text-content-tertiary">{t('receivables.collection.empty')}</span>
              )}
              {Array.isArray(logs) && logs.length > 3 && (
                <button
                  type="button"
                  onClick={() => setLogsOpen((m) => ({ ...m, [c.customerId!]: !open }))}
                  className="system-action ml-auto text-blue-600 hover:underline"
                >
                  {open ? t('receivables.common.close') : t('receivables.collection.showAll', { count: logs.length })}
                </button>
              )}
            </div>
            {shownLogs.length > 0 && (
              <ul className="mt-1.5 space-y-1">
                {shownLogs.map((l) => (
                  <li key={l.id} className="text-xs text-content flex flex-wrap items-baseline gap-x-2">
                    <span className="system-number tabular-nums text-content-secondary">{ymd(l.actionDate)}</span>
                    <span className="text-content-secondary">[{collectionLabel(l.method)}]</span>
                    {l.content && <span>{l.content}</span>}
                    {l.response && <span className="text-content-tertiary">→ {l.response}</span>}
                    {l.nextAction && (
                      <span className="text-content-tertiary">{t('receivables.followUp.next', { date: ymd(l.nextAction) })}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* CTA */}
        <div className="flex flex-wrap gap-2">
          {c.customerId != null && (
            <>
              <button
                type="button"
                onClick={() => onRecordPayment({ customerId: c.customerId!, amount: c.total })}
                className="system-action min-h-[44px] px-4 rounded-lg border border-blue-600 text-sm font-semibold text-blue-600 hover:bg-blue-600/5"
              >
                {t('receivables.customer.recordFull', { amount: formatYen(c.total) })}
              </button>
              <button
                type="button"
                onClick={() => onRecordLog(c.customerId!, c.customerName)}
                className="system-action min-h-[44px] px-4 rounded-lg border border-line text-sm font-medium text-content-secondary hover:bg-surface-hover"
              >
                {t('receivables.collection.record')}
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <>
      {/* デスクトップ: テーブル */}
      <div className="system-data-region hidden md:block overflow-x-auto">
        <table className="system-table w-full min-w-[860px] text-sm">
          <thead>
            <tr className="bg-surface-alt border-b border-line text-xs text-content-secondary">
              <th className="px-3 py-2 text-left font-semibold w-8" aria-label={t('receivables.common.expand')} />
              <th className="px-3 py-2 text-left font-semibold">{t('receivables.customer.buyer')}</th>
              <th className="px-3 py-2 text-right font-semibold">{t('receivables.customer.balance')}</th>
              <th className="px-3 py-2 text-right font-semibold">{t('receivables.customer.count')}</th>
              <th className="px-3 py-2 text-left font-semibold">{t('receivables.customer.earliestDue')}</th>
              <th className="px-3 py-2 text-left font-semibold">{t('receivables.customer.status')}</th>
              <th className="px-3 py-2 text-left font-semibold">{t('receivables.customer.followUp')}</th>
              <th className="px-3 py-2 text-right font-semibold">{t('receivables.common.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {summaries.map((c) => {
              const k = keyOf(c);
              const isOpen = expandedKey === k;
              const follow = nextFollowUp(c.customerId != null ? latestLogs.get(c.customerId) ?? null : null);
              return (
                <Fragment key={k}>
                  <tr
                    className="border-b border-line hover:bg-surface-hover cursor-pointer"
                    onClick={() => toggle(c)}
                  >
                    <td className="px-3 py-2.5 text-content-tertiary">{isOpen ? '▾' : '▸'}</td>
                    <td className="px-3 py-2.5">
                      {c.customerId != null ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenCustomer(c.customerId!);
                          }}
                          className="system-action font-medium text-content hover:text-blue-600 hover:underline"
                          title={t('receivables.customer.openDetail')}
                        >
                          {c.customerName}
                        </button>
                      ) : (
                        <span className="font-medium text-content">{c.customerName}</span>
                      )}
                    </td>
                    <td className="system-number px-3 py-2.5 text-right tabular-nums font-bold">{formatYen(c.total)}</td>
                    <td className="system-number px-3 py-2.5 text-right tabular-nums text-content-secondary">{c.count}</td>
                    <td className="px-3 py-2.5 whitespace-nowrap">{ymd(c.earliestDue)}</td>
                    <td className="px-3 py-2.5">
                      <span className="inline-flex items-center gap-1">
                        {c.worstSeverity === 'none' ? (
                          <StatusBadge status="awaiting_payment" />
                        ) : (
                          <SeverityBadge severity={c.worstSeverity} overdueDays={c.maxOverdueDays} />
                        )}
                      </span>
                    </td>
                    <td className="px-3 py-2.5">
                      <FollowUpBadge due={follow.due} date={follow.date} />
                    </td>
                    <td className="px-3 py-2.5 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {c.customerId != null && (
                        <>
                          <button
                            type="button"
                            onClick={() => onRecordPayment({ customerId: c.customerId!, amount: c.total })}
                            className="system-action text-xs font-semibold text-blue-600 hover:underline"
                          >
                            {t('receivables.customer.payment')}
                          </button>
                          <button
                            type="button"
                            onClick={() => onRecordLog(c.customerId!, c.customerName)}
                            className="system-action ml-3 text-xs font-medium text-content-secondary hover:underline"
                          >
                            {t('receivables.collection.short')}
                          </button>
                        </>
                      )}
                    </td>
                  </tr>
                  {isOpen && (
                    <tr className="border-b border-line bg-surface-alt/50">
                      <td colSpan={8} className="p-0">{renderExpanded(c)}</td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* モバイル: カード */}
      <div className="md:hidden divide-y divide-line">
        {summaries.map((c) => {
          const k = keyOf(c);
          const isOpen = expandedKey === k;
          const follow = nextFollowUp(c.customerId != null ? latestLogs.get(c.customerId) ?? null : null);
          return (
            <div key={k}>
              <button
                type="button"
                onClick={() => toggle(c)}
                className="system-action w-full text-left px-4 py-3 min-h-[44px] hover:bg-surface-hover"
                aria-expanded={isOpen}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-medium text-content truncate">{c.customerName}</span>
                  <span className="system-number tabular-nums font-bold text-content shrink-0">{formatYen(c.total)}</span>
                </div>
                <div className="system-caption mt-1 flex flex-wrap items-center gap-1.5 text-xs text-content-tertiary">
                  <span>{t('receivables.count.entries', { count: c.count })}</span>
                  <span>{t('receivables.customer.earliestShort', { date: ymd(c.earliestDue) })}</span>
                  {c.worstSeverity === 'none' ? (
                    <StatusBadge status="awaiting_payment" />
                  ) : (
                    <SeverityBadge severity={c.worstSeverity} overdueDays={c.maxOverdueDays} />
                  )}
                  <FollowUpBadge due={follow.due} date={follow.date} />
                </div>
              </button>
              {isOpen && renderExpanded(c)}
            </div>
          );
        })}
      </div>
    </>
  );
}
