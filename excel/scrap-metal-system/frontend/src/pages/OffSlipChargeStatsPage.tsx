import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import PageHeader from '../components/PageHeader';
import { Button, Skeleton } from '../components/ui';
import { offSlipChargeApi } from '../api/offSlipCharges';
import { getApiErrorMessage } from '../api/client';
import { useI18n } from '../i18n/useI18n';
import { useAuthStore } from '../stores/useAuthStore';
import { jstToday } from '../utils/transitionalDeduction';
import { downloadBlob } from '../utils/downloadBlob';
import { monthRange, normalizeOffSlipQuantity, offSlipViewFloor, summarizeOffSlipRows } from '../utils/offSlipCharges';
import type { OffSlipChargeStatRow } from '../types';
import DateField from '../components/ui/DateField';

const PAYMENT_KEY: Record<string, 'slip.payment.cash' | 'slip.payment.monthly' | 'slip.payment.transfer' | 'slip.payment.payLater'> = {
  CASH: 'slip.payment.cash', MONTHLY: 'slip.payment.monthly', TRANSFER: 'slip.payment.transfer', PAY_LATER: 'slip.payment.payLater',
};

const yen = (n: number) => `¥${n.toLocaleString()}`;
const hhmm = (iso?: string | null) => (iso && iso.length >= 16 ? iso.slice(11, 16) : '—');

/**
 * 別収費用の数え（裁定 138〔仮番〕・D 草稿 SRLjKLm638AWxJNFJjtcA9 ⑤）。
 * 本日は全員が見られる・他の日／直近 7 日と CSV は管理者だけ（後端で落実）。作廃は灰色で残し合計から外す。
 * 画面は本日を含む直近 7 日だけ（大王 2026-11-19 問答卡）。行は消さず、それより前は管理者が月を選んで CSV で出す。
 */
export default function OffSlipChargeStatsPage() {
  const { t } = useI18n();
  const isAdmin = useAuthStore((s) => s.role) === 'ADMIN';
  const today = jstToday();
  const floor = offSlipViewFloor(today);
  const [mode, setMode] = useState<'day' | 'week'>('day');
  const [day, setDay] = useState(today);
  const [csvMonth, setCsvMonth] = useState(today.slice(0, 7));
  const [rows, setRows] = useState<OffSlipChargeStatRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [exporting, setExporting] = useState(false);

  const range = isAdmin && mode === 'week' ? { from: floor, to: today } : { from: isAdmin ? day : today, to: isAdmin ? day : today };
  const multiDay = isAdmin && mode === 'week';
  const isToday = range.from === today && range.to === today;

  const load = useCallback(async (from: string, to: string) => {
    setRows(null);
    setFailed(false);
    try {
      const res = await offSlipChargeApi.rows(from, to);
      setRows(res.data ?? []);
    } catch {
      setFailed(true);
    }
  }, []);
  useEffect(() => { void load(range.from, range.to); }, [load, range.from, range.to]);

  const exportCsv = async () => {
    setExporting(true);
    try {
      const m = monthRange(`${csvMonth}-01`);
      const res = await offSlipChargeApi.exportCsv(m.from, m.to);
      downloadBlob(res.data as BlobPart, 'text/csv', `off-slip-charges-${m.from}_${m.to}.csv`,
        (res.headers as Record<string, string> | undefined)?.['content-disposition']);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('offSlip.stats.exportFailed')));
    } finally {
      setExporting(false);
    }
  };

  const summary = summarizeOffSlipRows(rows ?? []);
  const pill = (value: 'day' | 'week') => (
    <button type="button" aria-pressed={mode === value} onClick={() => setMode(value)}
      className={`h-9 rounded-full px-4 text-sm font-bold ${mode === value ? 'bg-purple-600 text-white' : 'border border-line text-content'}`}>
      {t(value === 'day' ? 'offSlip.stats.day' : 'offSlip.stats.week')}
    </button>
  );

  return (
    <div>
      <PageHeader title={t('offSlip.stats.title')}
        actions={isAdmin ? (
          <span className="flex flex-wrap items-center gap-2">
            {pill('day')}{pill('week')}
            <DateField required value={day} min={floor} max={today} disabled={mode === 'week'} onChange={(v) => { if (v) setDay(v); }} ariaLabel={t('offSlip.stats.date')} />
            <DateField kind="month" required value={csvMonth} max={today.slice(0, 7)} onChange={(v) => { if (v) setCsvMonth(v); }} ariaLabel={t('offSlip.stats.csvMonth')} testId="off-slip-csv-month" />
            <Button variant="secondary" disabled={exporting} onClick={() => void exportCsv()} data-testid="off-slip-csv">{t('offSlip.stats.csv')}</Button>
          </span>
        ) : <span className="text-sm text-content-secondary">{t('offSlip.stats.todayOnly')}</span>} />
      <div className="max-w-6xl space-y-4 px-4 pb-4 md:px-6 md:pb-6">
        {isAdmin && <p className="text-sm text-content-secondary" data-testid="off-slip-view-limit">{t('offSlip.stats.viewLimit')}</p>}
        <div className="grid gap-3 sm:grid-cols-3">
          <div className="rounded-xl border-2 border-red-500 bg-red-50 p-4 dark:bg-red-950/30" data-testid="off-slip-drawer-total">
            <div className="text-sm font-bold text-red-700 dark:text-red-300">{t(isToday ? 'offSlip.stats.drawerToday' : 'offSlip.stats.drawer')}</div>
            <div className="mt-1 text-3xl font-extrabold tabular-nums text-red-700 dark:text-red-300">{rows ? yen(summary.drawerTotal) : '—'}</div>
          </div>
          <div className="rounded-xl border border-line bg-surface-card p-4">
            <div className="text-sm text-content-secondary">{t('offSlip.stats.count')}</div>
            <div className="mt-1 text-3xl font-bold tabular-nums text-content" data-testid="off-slip-count">{rows ? summary.slipCount : '—'}</div>
          </div>
          <div className="rounded-xl border border-line bg-surface-card p-4">
            <div className="text-sm text-content-secondary">{t('offSlip.stats.nonCash')}</div>
            <div className="mt-1 text-3xl font-bold tabular-nums text-content" data-testid="off-slip-noncash">{rows ? yen(summary.nonCashInCash) : '—'}</div>
          </div>
        </div>
        {failed && <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700">{t('offSlip.entry.loadFailed')}</p>}
        {!rows && !failed && <Skeleton className="h-40 w-full" />}
        {rows && (
          <div className="overflow-x-auto rounded-xl border border-line bg-surface-card">
            <table className="w-full text-sm">
              <thead className="bg-surface-alt text-content-secondary">
                <tr>
                  {multiDay && <th className="px-3 py-2 text-left">{t('offSlip.stats.col.date')}</th>}
                  <th className="px-3 py-2 text-left">{t('offSlip.stats.col.time')}</th>
                  <th className="px-3 py-2 text-left">{t('offSlip.stats.col.slipNo')}</th>
                  <th className="px-3 py-2 text-left">{t('offSlip.stats.col.customer')}</th>
                  <th className="px-3 py-2 text-left">{t('offSlip.stats.col.type')}</th>
                  <th className="px-3 py-2 text-right">{t('offSlip.stats.col.quantity')}</th>
                  <th className="px-3 py-2 text-right">{t('offSlip.stats.col.unitPrice')}</th>
                  <th className="px-3 py-2 text-right">{t('offSlip.stats.col.amount')}</th>
                  <th className="px-3 py-2 text-left">{t('offSlip.stats.col.payment')}</th>
                  <th className="px-3 py-2 text-left">{t('offSlip.stats.col.operator')}</th>
                </tr>
              </thead>
              <tbody>
                {rows.length === 0 && (
                  <tr><td colSpan={10} className="px-3 py-6 text-center text-content-secondary">{t('offSlip.stats.empty')}</td></tr>
                )}
                {rows.map((r) => {
                  const pay = r.paymentMethod ? t(PAYMENT_KEY[r.paymentMethod] ?? 'slip.payment.cash') : '—';
                  const nonCash = !!r.paymentMethod && r.paymentMethod !== 'CASH';
                  return (
                    <tr key={r.id} data-testid="off-slip-stat-row" data-voided={r.voided ? 'true' : 'false'}
                      className={`border-t border-line ${r.voided ? 'bg-surface-alt text-content-tertiary' : 'text-content'}`}>
                      {multiDay && <td className="px-3 py-2 tabular-nums">{r.transactionDate?.slice(5, 10) ?? '—'}</td>}
                      <td className="px-3 py-2 tabular-nums">{hhmm(r.createdAt)}</td>
                      <td className="px-3 py-2 tabular-nums">{r.slipNo ?? '—'}{r.voided && <span className="ml-1 rounded bg-neutral-200 px-1 text-xs dark:bg-neutral-700">{t('offSlip.stats.voided')}</span>}</td>
                      <td className="px-3 py-2">{r.customerName || '—'}</td>
                      <td className="px-3 py-2">{r.name}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{normalizeOffSlipQuantity(Number(r.quantity), r.unitKind === 'KG' ? 'KG' : 'PIECE')}{r.unitLabel}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{yen(r.unitPrice)}</td>
                      <td className="px-3 py-2 text-right font-bold tabular-nums">{yen(r.amount)}</td>
                      <td className="px-3 py-2">
                        {nonCash
                          ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900">{t('offSlip.stats.nonCashPill', { method: pay })}</span>
                          : pay}
                      </td>
                      <td className="px-3 py-2">{r.operatorName || r.createdBy || '—'}</td>
                    </tr>
                  );
                })}
              </tbody>
              {rows.length > 0 && (
                <tfoot>
                  <tr className="border-t-2 border-line bg-surface-alt font-bold text-content" data-testid="off-slip-stat-total">
                    <td className="px-3 py-2" colSpan={multiDay ? 7 : 6}>{t('offSlip.stats.total')}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{yen(summary.drawerTotal)}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
