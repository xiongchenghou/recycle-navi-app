import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { invoiceApi } from '../../api/invoices';
import type { Invoice, InvoiceShipment } from '../../types';
import { splitInvoicePaid } from '../../utils/invoicePaidSplit';
import { formatYen } from '../../utils/money';
import ConfirmDialog from '../ConfirmDialog';
import Badge, { type BadgeProps } from '../ui/Badge';
import { Button } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import DateField from '../ui/DateField';

const INVOICE_STATUS_VARIANT: Record<string, NonNullable<BadgeProps['variant']>> = {
  ISSUED: 'blue',
  PARTIAL: 'amber',
  PAID: 'emerald',
  CANCELLED: 'gray',
};

/** 締日の既定値 = 先月末（月が明けてから前月分を締めるのが通常の運用） */
function lastMonthEnd(): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), 0);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function ymd(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}

/**
 * 請求書タブ（旧ページから移設。発行/PDF/内訳/取消の完成機能 — ロジックは温存）。
 * データ取得も自前で行う自己完結ビュー。
 */
export default function InvoicesView() {
  const { t } = useI18n();
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [loading, setLoading] = useState(true);
  const [closingDate, setClosingDate] = useState(lastMonthEnd());
  const [closingError, setClosingError] = useState('');
  const [issuing, setIssuing] = useState(false);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [breakdown, setBreakdown] = useState<InvoiceShipment[] | 'loading' | 'error'>('loading');
  const [cancelTarget, setCancelTarget] = useState<Invoice | null>(null);
  /** 内訳の陳旧応答ガード: 展開を切り替えた後に届いた前の請求書の応答を捨てる */
  const breakdownFor = useRef<number | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setInvoices((await invoiceApi.listIssued()).data ?? []);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('receivables.invoice.loadFailed')));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    load();
  }, [load]);

  /**
   * 月末一括発行。1 社が失敗しても他社は発行される（後端が顧客ごとに握り潰す）ので、
   * 結果は「何件出た・何件落ちた」で伝える。落ちた理由は個別に出す。
   */
  const issueMonthEnd = async () => {
    if (!closingDate) {
      toast.error(t('receivables.invoice.selectClosingDate'));
      return;
    }
    setIssuing(true);
    try {
      const rows = (await invoiceApi.generateMonthEnd(closingDate)).data ?? [];
      const ok = rows.filter((r) => r.status === 'OK');
      const ng = rows.filter((r) => r.status === 'ERROR');
      if (rows.length === 0) {
        toast.info(t('receivables.invoice.noEligible'));
      } else {
        toast.success(t('receivables.invoice.issuedCount', { count: ok.length }));
        ng.forEach((r) => toast.error(`${r.customerName ?? r.customerId}: ${r.message ?? t('receivables.invoice.issueFailed')}`));
      }
      load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('receivables.invoice.monthEndFailed')));
    } finally {
      setIssuing(false);
    }
  };

  const fetchBreakdown = async (invoiceId: number) => {
    setBreakdown('loading');
    breakdownFor.current = invoiceId;
    try {
      const rows = (await invoiceApi.shipments(invoiceId)).data ?? [];
      if (breakdownFor.current === invoiceId) setBreakdown(rows);   // 陳旧応答は捨てる
    } catch (err) {
      if (breakdownFor.current === invoiceId) setBreakdown('error');
      toast.error(getApiErrorMessage(err, t('receivables.invoice.breakdownFailed')));
    }
  };

  const toggleBreakdown = (inv: Invoice) => {
    if (expanded === inv.id) {
      setExpanded(null);
      breakdownFor.current = null;
      return;
    }
    setExpanded(inv.id);
    fetchBreakdown(inv.id);
  };

  const doCancelInvoice = async () => {
    if (!cancelTarget) return;
    try {
      await invoiceApi.cancel(cancelTarget.id);
      toast.success(t('receivables.invoice.cancelled'));
      setCancelTarget(null);
      load();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('receivables.invoice.cancelFailed')));
    }
  };

  const downloadPdf = async (inv: Invoice) => {
    try {
      const res = await invoiceApi.pdf(inv.id);
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `請求書_${inv.invoiceNo}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('receivables.invoice.pdfFailed')));
    }
  };

  return (
    <div>
      <div className="flex flex-wrap items-end gap-3 p-3 border-b border-line bg-surface-alt">
        <div>
          <label htmlFor="inv-closing" className="system-label block text-xs font-semibold text-content-secondary mb-1">
            {t('receivables.invoice.closingDate')}
          </label>
          <DateField id="inv-closing" size="l" value={closingDate} onChange={setClosingDate} onErrorChange={setClosingError} />
        </div>
        <Button variant="secondary" onClick={issueMonthEnd} disabled={issuing || !!closingError} className="text-sm">
          {issuing ? t('receivables.invoice.issuing') : t('receivables.invoice.issueMonthEnd')}
        </Button>
        <p className="system-note text-[11px] leading-snug text-content-tertiary max-w-md">
          {t('receivables.invoice.issueHint')}
        </p>
      </div>

      {loading && invoices.length === 0 ? (
        <div className="p-8 text-center text-sm text-content-tertiary">{t('receivables.common.loading')}</div>
      ) : (
        <div className="system-data-region overflow-x-auto">
          <table className="system-table w-full min-w-[880px] text-sm">
            <thead>
              <tr className="bg-surface-alt border-b border-line text-xs text-content-secondary">
                <th className="px-3 py-2 text-left font-semibold">{t('receivables.invoice.number')}</th>
                <th className="px-3 py-2 text-left font-semibold">{t('receivables.customer.buyer')}</th>
                <th className="px-3 py-2 text-left font-semibold">{t('receivables.invoice.closingDate')}</th>
                <th className="px-3 py-2 text-left font-semibold">{t('receivables.invoice.paymentDue')}</th>
                <th className="px-3 py-2 text-right font-semibold">{t('receivables.invoice.total')}</th>
                <th className="px-3 py-2 text-right font-semibold">{t('receivables.customer.paid')}</th>
                <th className="px-3 py-2 text-center font-semibold">{t('receivables.customer.status')}</th>
                <th className="px-3 py-2 text-center font-semibold">{t('receivables.common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => {
                const statusLabel = inv.status === 'ISSUED' ? t('receivables.invoice.status.issued')
                  : inv.status === 'PARTIAL' ? t('receivables.status.partial')
                    : inv.status === 'PAID' ? t('receivables.invoice.status.paid')
                      : inv.status === 'CANCELLED' ? t('receivables.history.voided') : inv.status;
                const statusVariant = INVOICE_STATUS_VARIANT[inv.status] ?? 'gray';
                const paid = Number(inv.paidAmount ?? 0);
                const totalAmt = Number(inv.totalAmount ?? 0);
                const isOpen = expanded === inv.id;
                return (
                  <Fragment key={inv.id}>
                    <tr className="border-b border-line hover:bg-surface-hover">
                      <td className="px-3 py-2 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => toggleBreakdown(inv)}
                          className="system-action font-mono text-content hover:underline"
                          aria-expanded={isOpen}
                        >
                          {isOpen ? '▾' : '▸'} {inv.invoiceNo}
                        </button>
                        {(inv.shipmentCount ?? 0) > 0 && (
                          <span className="system-caption ml-1.5 text-[10px] text-content-tertiary">{t('receivables.count.entries', { count: inv.shipmentCount ?? 0 })}</span>
                        )}
                      </td>
                      <td className="px-3 py-2">{inv.customerName}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{inv.closingDate ? ymd(inv.closingDate) : '—'}</td>
                      <td className="px-3 py-2 whitespace-nowrap">{inv.dueDate ? ymd(inv.dueDate) : '—'}</td>
                      <td className="system-number px-3 py-2 text-right tabular-nums font-medium">{formatYen(totalAmt)}</td>
                      <td className="system-number px-3 py-2 text-right tabular-nums text-content-secondary">
                        {paid > 0 ? formatYen(paid) : '—'}
                      </td>
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        <Badge variant={statusVariant} size="sm">{statusLabel}</Badge>
                      </td>
                      <td className="px-3 py-2 text-center whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => downloadPdf(inv)}
                          className="system-action text-xs font-medium text-blue-600 hover:underline"
                        >
                          PDF
                        </button>
                        {inv.status !== 'CANCELLED' && paid === 0 && (
                          <button
                            type="button"
                            onClick={() => setCancelTarget(inv)}
                            className="system-action ml-2 text-xs accent-red hover:underline"
                          >
                            {t('receivables.history.void')}
                          </button>
                        )}
                      </td>
                    </tr>
                    {isOpen && (
                      <tr className="border-b border-line bg-surface-alt">
                        <td colSpan={8} className="px-6 py-2">
                          {breakdown === 'loading' ? (
                            <div className="system-caption py-2 text-xs text-content-tertiary">{t('receivables.common.loading')}</div>
                          ) : breakdown === 'error' ? (
                            <div className="system-caption py-2 text-xs">
                              <span className="accent-red">{t('receivables.invoice.breakdownFailed')}</span>
                              <button
                                type="button"
                                onClick={() => fetchBreakdown(inv.id)}
                                className="system-action ml-2 font-semibold text-blue-600 hover:underline"
                              >
                                {t('receivables.common.retry')}
                              </button>
                            </div>
                          ) : breakdown.length === 0 ? (
                            <div className="system-caption py-2 text-xs text-content-tertiary">{t('receivables.invoice.noBreakdown')}</div>
                          ) : (
                            <div className="space-y-1">
                              {breakdown.map((s) => {
                                const paid = splitInvoicePaid(s.paidAmount, s.feeAmount);
                                return (
                                <div key={s.id} className="system-caption flex items-center gap-3 text-xs">
                                  <span className="font-mono text-content-secondary w-40">{s.shipmentNo}</span>
                                  <span className="text-content-tertiary w-24">{ymd(s.shipmentDate)}</span>
                                  <span className="system-number ml-auto tabular-nums">{formatYen(s.totalInclTax)}</span>
                                  <span data-testid="invoice-shipment-paid" className="system-number tabular-nums text-content-tertiary w-24 text-right">
                                    {paid.deposit > 0 && <span className="block">{t('receivables.invoice.paidAmount', { amount: formatYen(paid.deposit) })}</span>}
                                    {paid.fee > 0 && <span className="block">{t('receivables.invoice.feeAmount', { amount: formatYen(paid.fee) })}</span>}
                                  </span>
                                </div>
                                );
                              })}
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
              {invoices.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-3 py-10 text-center">
                    <p className="text-sm font-semibold text-content">{t('receivables.invoice.empty')}</p>
                    <p className="system-note mt-1 text-xs text-content-tertiary">{t('receivables.invoice.emptyHint')}</p>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {cancelTarget && (
        <ConfirmDialog
          open
          variant="warning"
          title={t('receivables.invoice.cancelTitle')}
          message={t('receivables.invoice.cancelMessage', { no: cancelTarget.invoiceNo, name: cancelTarget.customerName, amount: formatYen(Number(cancelTarget.totalAmount ?? 0)) })}
          confirmText={t('receivables.void.confirm')}
          onConfirm={doCancelInvoice}
          onCancel={() => setCancelTarget(null)}
        />
      )}
    </div>
  );
}
