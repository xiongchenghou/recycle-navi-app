import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button, Modal } from '../ui';
import { getApiErrorMessage } from '../../api/client';
import { paymentApi, type Payment, type ReceivableShipmentRow } from '../../api/payments';
import { formatYen } from '../../utils/money';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { validateAllocations } from '../../utils/payables';
import { remainingOf } from '../../utils/receivableSchedule';
import { useI18n } from '../../i18n/useI18n';

/**
 * 記録済み入金の「未充当」を後から消し込む。
 * かつては autoAllocate を切ると充てる手段が無く、宙に浮いた入金が永久に残った —
 * その死路の出口。おまかせ（FIFO）と手動指定の両方を持つ。
 */
export default function AllocateModal({
  payment,
  buyerName,
  rows,
  onClose,
  onSaved,
}: {
  payment: Payment;
  buyerName: string;
  rows: ReceivableShipmentRow[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const unalloc = Number(payment.unallocatedAmount ?? 0);
  const [inputs, setInputs] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState(false);

  const customerRows = useMemo(
    () =>
      rows
        .filter((r) => r.customerId === payment.customerId)
        .sort((a, b) => (a.paymentDueDate ?? '9999').localeCompare(b.paymentDueDate ?? '9999')),
    [rows, payment.customerId]
  );

  const validation = useMemo(
    () =>
      validateAllocations(
        unalloc,
        customerRows.map((r) => ({
          payableId: r.shipmentId,
          remaining: remainingOf(r),
          input: inputs[r.shipmentId] ?? '',
        })),
        0,
        t('receivables.allocation.unallocatedCap'),
        {
          invalidNumber: t('receivables.allocation.invalidNumber'),
          nonNegative: t('receivables.allocation.nonNegative'),
          integer: t('receivables.allocation.integer'),
          overBalance: t('receivables.allocation.overBalance'),
          overCap: (label) => t('receivables.allocation.overCap', { label }),
          overCapWithPrepaid: (label) => t('receivables.allocation.overCapWithPrepaid', { label }),
        }
      ),
    [unalloc, customerRows, inputs, t]
  );

  const totalInput = validation.totalAllocated;

  const submitManual = async () => {
    if (!validation.valid || totalInput <= 0) return;
    setSaving(true);
    try {
      const allocations = Object.entries(inputs)
        .map(([sid, v]) => ({ shipmentId: Number(sid), amount: parseInt(toHalfWidthNum(String(v)), 10) || 0 }))
        .filter((a) => a.amount > 0);
      await paymentApi.allocate(payment.id, allocations);
      toast.success(t('receivables.allocation.manualSuccess', { amount: formatYen(totalInput), count: allocations.length }));
      onSaved();
      onClose();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('receivables.allocation.failed')));
    } finally {
      setSaving(false);
    }
  };

  const submitAuto = async () => {
    setSaving(true);
    try {
      const res = await paymentApi.autoAllocate(payment.id);
      const left = Number(res.data.unallocatedAmount ?? 0);
      toast.success(
        left > 0
          ? t('receivables.allocation.autoPartial', { amount: formatYen(left) })
          : t('receivables.allocation.autoFull')
      );
      onSaved();
      onClose();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('receivables.allocation.failed')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal title={t('receivables.allocation.modalTitle', { name: buyerName })} onClose={() => !saving && onClose()} maxWidth="max-w-lg" mobileFull>
      <div className="p-6 space-y-3">
        <div className="text-sm text-content">
          {t('receivables.allocation.summaryBefore', { date: payment.paymentDate?.replace(/-/g, '/') ?? '—', amount: formatYen(payment.amount) })}
          <b className="system-number tabular-nums accent-amber"> {formatYen(unalloc)} </b>
          {t('receivables.allocation.summaryAfter')}
        </div>

        <div className="flex items-center gap-2">
          <Button variant="secondary" onClick={submitAuto} disabled={saving} className="text-sm">
            {t('receivables.allocation.auto')}
          </Button>
          <span className="system-caption text-xs text-content-tertiary">{t('receivables.allocation.orManual')}</span>
        </div>

        {customerRows.length === 0 ? (
          <p className="system-note text-xs text-content-tertiary border border-line rounded-lg p-3">
            {t('receivables.allocation.noShipments')}
          </p>
        ) : (
          <div className="border border-line rounded-lg overflow-hidden">
            <table className="system-table w-full text-xs">
              <thead>
                <tr className="bg-surface-alt border-b border-line text-content-secondary">
                  <th className="px-2.5 py-1.5 text-left font-semibold">{t('receivables.allocation.shipment')}</th>
                  <th className="px-2.5 py-1.5 text-left font-semibold">{t('receivables.allocation.due')}</th>
                  <th className="px-2.5 py-1.5 text-right font-semibold">{t('receivables.customer.remaining')}</th>
                  <th className="px-2.5 py-1.5 text-right font-semibold w-32">{t('receivables.allocation.amount')}</th>
                </tr>
              </thead>
              <tbody>
                {customerRows.map((r) => {
                  const err = validation.rowErrors[r.shipmentId];
                  return (
                    <tr key={r.shipmentId} className="border-b border-line last:border-b-0">
                      <td className="px-2.5 py-1.5 font-mono text-content-secondary">{r.shipmentNo}</td>
                      <td className="px-2.5 py-1.5 whitespace-nowrap">
                        {r.paymentDueDate ? r.paymentDueDate.replace(/-/g, '/') : '—'}
                      </td>
                      <td className="px-2.5 py-1.5 text-right">
                        <button
                          type="button"
                          className="system-action system-number tabular-nums hover:text-blue-600 hover:underline"
                          title={t('receivables.allocation.useRemaining')}
                          onClick={() =>
                            setInputs((m) => ({
                              ...m,
                              [r.shipmentId]: String(Math.min(remainingOf(r), unalloc)),
                            }))
                          }
                        >
                          {formatYen(remainingOf(r))}
                        </button>
                      </td>
                      <td className="px-2.5 py-1.5">
                        <input
                          type="text"
                          inputMode="numeric"
                          value={inputs[r.shipmentId] ?? ''}
                          onChange={(e) =>
                            setInputs((m) => ({
                              ...m,
                              [r.shipmentId]: toHalfWidthNum(e.target.value).replace(/[^0-9]/g, ''),
                            }))
                          }
                          className={`system-field system-number w-full border rounded px-2 py-1 text-right tabular-nums bg-surface-input text-content ${
                            err ? 'border-red-500' : 'border-line'
                          }`}
                          placeholder="0"
                          aria-label={t('receivables.allocation.rowLabel', { no: r.shipmentNo })}
                        />
                        {err && <p className="system-note mt-0.5 text-[10px] accent-red text-right">{err}</p>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr className="bg-surface-alt">
                  <td colSpan={2} className="px-2.5 py-1.5 text-content-secondary">{t('receivables.allocation.totalAndCap', { amount: formatYen(unalloc) })}</td>
                  <td colSpan={2} className="system-number px-2.5 py-1.5 text-right tabular-nums font-semibold">
                    {formatYen(totalInput)}
                  </td>
                </tr>
              </tfoot>
            </table>
            {validation.totalError && (
              <p className="system-note px-3 py-1.5 text-[11px] accent-red border-t border-line">{validation.totalError}</p>
            )}
          </div>
        )}
      </div>
      <div className="px-6 py-4 border-t border-line flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={saving} className="text-sm">
          {t('receivables.common.close')}
        </Button>
        <Button
          variant="primary"
          onClick={submitManual}
          disabled={saving || !validation.valid || totalInput <= 0 || customerRows.length === 0}
          className="text-sm"
        >
          {saving ? t('receivables.allocation.saving') : t('receivables.allocation.submitManual')}
        </Button>
      </div>
    </Modal>
  );
}
