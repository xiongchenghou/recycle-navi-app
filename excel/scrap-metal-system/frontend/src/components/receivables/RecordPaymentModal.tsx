import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Button, Modal } from '../ui';
import ConfirmDialog from '../ConfirmDialog';
import { getApiErrorMessage } from '../../api/client';
import { paymentApi, type Payment, type ReceivableShipmentRow } from '../../api/payments';
import { formatYen } from '../../utils/money';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { validateAllocations } from '../../utils/payables';
import { checkReceiptAmount, RECEIVABLE_METHOD_LABELS } from '../../utils/receivables';
import { remainingOf } from '../../utils/receivableSchedule';
import { useI18n } from '../../i18n/useI18n';
import DateField from '../ui/DateField';
import SelectField from '../ui/SelectField';

export interface PaymentPreset {
  customerId?: number;
  amount?: number;
}

function todayIso(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/**
 * 入金登録（予定表/買主行からのプリセット・訂正再登録・手動消込に対応）。
 *
 * <p>買掛の支払モーダル（PayablesPage）を鏡像にしつつ、金額チェックの向きを反転:
 * 売掛は「相手が振込手数料を引いて振り込む」のが正常運用なので、<b>不足は止めない</b>
 * （差額=手数料候補の情報だけ出す）。超過だけ確認を課す（差額は未充当に残る）。</p>
 *
 * <p>手動消込は2段（記録 → 充当）。2段目が落ちても入金は記録済みなので、
 * 入金履歴の「充当」から続けられる旨を必ず伝える。</p>
 */
export default function RecordPaymentModal({
  buyers,
  rows,
  preset,
  revised,
  onClose,
  onSaved,
}: {
  /** 買主候補（売り先マスタ ∪ 未収行の distinct 買主） */
  buyers: { id: number; name: string }[];
  /** 全未収行（買主残高の表示と手動消込の行に使う） */
  rows: ReceivableShipmentRow[];
  /** 買主行・出荷行から開いたときのプリセット */
  preset: PaymentPreset | null;
  /** 訂正再登録（void 済みの元入金。全欄を引き継ぐ） */
  revised: Payment | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { t } = useI18n();
  const [customerId, setCustomerId] = useState<number | ''>(
    preset?.customerId ?? revised?.customerId ?? ''
  );
  const [amount, setAmount] = useState(
    preset?.amount != null ? String(preset.amount) : revised ? String(revised.amount) : ''
  );
  const [paymentDate, setPaymentDate] = useState(revised?.paymentDate ?? todayIso());
  const [dateError, setDateError] = useState('');
  const [method, setMethod] = useState(revised?.paymentMethod ?? 'BANK_TRANSFER');
  const [notes, setNotes] = useState(() => {
    if (!revised) return '';
    const base = revised.notes?.trim();
    const stamp = `訂正再登録（元入金#${revised.id}）`;
    return base ? `${base} / ${stamp}` : stamp;
  });
  const [allocMode, setAllocMode] = useState<'auto' | 'manual'>('auto');
  const [allocInputs, setAllocInputs] = useState<Record<number, string>>({});
  const [overAck, setOverAck] = useState(false);
  // 現金回収はここでは現金箱（三口座）に記録されない — その事実を確認してからでないと出せない。
  // 黙って通すと現物箱に「帳簿にない現金」が増え、次の点鈔で必ず正の差異になる。
  const [cashAck, setCashAck] = useState(false);
  /** 訂正再登録を登録せずに閉じようとしたときの確認（元入金は取消済みのまま残るため） */
  const [abandonConfirm, setAbandonConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const methodLabels: Record<string, string> = {
    BANK_TRANSFER: t('receivables.payment.method.bankTransfer'),
    CASH: t('receivables.payment.method.cash'),
    CHECK: t('receivables.payment.method.check'),
    OFFSET: t('receivables.payment.method.offset'),
  };

  const amountNum = parseInt(toHalfWidthNum(amount), 10) || 0;

  /** 選択買主の未収行（期日の古い順 = おまかせ充当と同じ順） */
  const customerRows = useMemo(() => {
    if (customerId === '') return [];
    return rows
      .filter((r) => r.customerId === customerId)
      .sort((a, b) => (a.paymentDueDate ?? '9999').localeCompare(b.paymentDueDate ?? '9999'));
  }, [rows, customerId]);

  const customerRemaining = useMemo(
    () => customerRows.reduce((n, r) => n + remainingOf(r), 0),
    [customerRows]
  );

  // プリセット額の免除は「その買主のまま」のときだけ。買主を切り替えたら前の買主の
  // 期日ぶんの額がたまたま一致しても超過確認をバイパスさせない
  const effectivePreset =
    preset?.customerId != null && preset.customerId === customerId ? preset.amount : undefined;

  const check = useMemo(
    () => checkReceiptAmount(amountNum, customerRemaining, effectivePreset),
    [amountNum, customerRemaining, effectivePreset]
  );

  const allocValidation = useMemo(() => {
    if (allocMode !== 'manual') return null;
    return validateAllocations(
      amountNum,
      customerRows.map((r) => ({
        payableId: r.shipmentId,
        remaining: remainingOf(r),
        input: allocInputs[r.shipmentId] ?? '',
      })),
      0,
      t('receivables.payment.amount'),
      {
        invalidNumber: t('receivables.allocation.invalidNumber'),
        nonNegative: t('receivables.allocation.nonNegative'),
        integer: t('receivables.allocation.integer'),
        overBalance: t('receivables.allocation.overBalance'),
        overCap: (label) => t('receivables.allocation.overCap', { label }),
        overCapWithPrepaid: (label) => t('receivables.allocation.overCapWithPrepaid', { label }),
      }
    );
  }, [allocMode, amountNum, customerRows, allocInputs, t]);

  const canSubmit =
    customerId !== '' &&
    amountNum > 0 &&
    !saving &&
    !dateError &&
    (allocMode === 'auto' || (allocValidation?.valid ?? false)) &&
    (check.kind !== 'over' || overAck) &&
    (method !== 'CASH' || cashAck);

  const recordFee = () => {
    if (check.kind !== 'short') return;
    const stamp = `振込手数料 ${formatYen(check.diff)}`;
    setNotes((n) => (n.trim() ? `${n.trim()} / ${stamp}` : stamp));
  };

  const submit = async () => {
    // canSubmit が customerId !== '' を含むので、以降 customerId は number に絞れる
    if (!canSubmit) return;
    setSaving(true);
    try {
      const base = {
        customerId: Number(customerId),
        amount: amountNum,
        paymentDate: paymentDate || undefined,
        paymentMethod: method,
        notes: notes.trim() || undefined,
      };
      if (allocMode === 'auto') {
        const res = await paymentApi.record({ ...base, autoAllocate: true });
        const allocated = Number(res.data.allocatedTotal ?? 0);
        const left = Number(res.data.unallocatedAmount ?? 0);
        toast.success(left > 0
          ? t('receivables.payment.autoSuccessPartial', { amount: formatYen(amountNum), allocated: formatYen(allocated), left: formatYen(left) })
          : t('receivables.payment.autoSuccess', { amount: formatYen(amountNum), allocated: formatYen(allocated) }));
      } else {
        const res = await paymentApi.record({ ...base, autoAllocate: false });
        const allocations = Object.entries(allocInputs)
          .map(([sid, v]) => ({ shipmentId: Number(sid), amount: parseInt(toHalfWidthNum(String(v)), 10) || 0 }))
          .filter((a) => a.amount > 0);
        try {
          await paymentApi.allocate(res.data.id, allocations);
          const total = allocations.reduce((n, a) => n + a.amount, 0);
          toast.success(amountNum - total > 0
            ? t('receivables.payment.manualSuccessPartial', { amount: formatYen(amountNum), count: allocations.length, left: formatYen(amountNum - total) })
            : t('receivables.payment.manualSuccess', { amount: formatYen(amountNum), count: allocations.length }));
        } catch (err) {
          // 入金は既に記録済み — 案内文を「必ず」主文にする。getApiErrorMessage を主文にすると
          // サーバーの message が fallback を握り潰し、入金ごと失敗したと誤読されて二重登録を誘う
          toast.error(
            t('receivables.payment.allocationAfterSaveFailed', {
              amount: formatYen(amountNum),
              reason: getApiErrorMessage(err, t('receivables.payment.unknownReason')),
            }),
            { duration: 10000 }
          );
          onSaved();
          onClose();
          return;
        }
      }
      onSaved();
      onClose();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('receivables.payment.saveFailed')));
    } finally {
      setSaving(false);
    }
  };

  // 訂正再登録の元買主が売り先マスタ・未収行のどちらにも居ない場合（精算済み等）でも、
  // セレクトに候補が無くて提交不能にならないよう先頭へ補う
  const buyerList = useMemo(() => {
    if (revised && !buyers.some((b) => b.id === revised.customerId)) {
      return [
        { id: revised.customerId, name: revised.customerName ?? t('receivables.customer.fallback', { id: revised.customerId }) },
        ...buyers,
      ];
    }
    return buyers;
  }, [buyers, revised, t]);

  const inputCls =
    'w-full border border-line rounded-lg px-3 py-2.5 text-sm bg-surface-input text-content min-h-[44px]';

  /**
   * 閉じる要求。訂正再登録（revised）は「元の入金を取消してから開く」二段構えなので、
   * 登録せずに閉じると<b>取消だけが成立した状態</b>が残る。以前は無言で閉じられ、
   * 誤タップ一つで入金が消えたことに誰も気づけなかった（2026-09-01 実測 F-15③）。
   */
  const requestClose = () => {
    if (saving) return;
    if (revised) {
      setAbandonConfirm(true);
      return;
    }
    onClose();
  };

  return (
    <Modal
      title={revised ? t('receivables.payment.reviseTitle') : t('receivables.payment.title')}
      onClose={requestClose}
      maxWidth="max-w-xl"
      mobileFull
    >
      <div className="p-6 space-y-4">
        {revised && (
          <div className="system-caption rounded-lg accent-blue-bg px-3 py-2 text-xs accent-blue">
            {t('receivables.payment.reviseNotice', { id: revised.id, amount: formatYen(revised.amount) })}
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div>
            <label htmlFor="rp-customer" className="system-label block text-xs font-semibold text-content-secondary mb-1">
              {t('receivables.payment.buyerRequired')}
            </label>
            <SelectField
              id="rp-customer"
              value={customerId}
              onChange={(e) => {
                setCustomerId(e.target.value === '' ? '' : Number(e.target.value));
                // 相手が変われば金額の意味も変わる — 確認と手動消込をリセット
                setAllocInputs({});
                setOverAck(false);
              }}
              className={`system-field ${inputCls}`}
            >
              <option value="">{t('receivables.payment.selectBuyer')}</option>
              {buyerList.map((b) => (
                <option key={b.id} value={b.id}>{b.name}</option>
              ))}
            </SelectField>
            {customerId !== '' && (
              <div className="system-caption mt-1 flex items-baseline gap-2 text-xs">
                <span className="text-content-secondary">
                  {t('receivables.customer.balance')} <span className="system-number font-semibold tabular-nums text-content">{formatYen(customerRemaining)}</span>
                  <span className="text-content-tertiary">（{t('receivables.count.entries', { count: customerRows.length })}）</span>
                </span>
                {customerRemaining > 0 && (
                  <button
                    type="button"
                    onClick={() => { setAmount(String(customerRemaining)); setOverAck(false); }}
                    className="system-action font-semibold text-blue-600 hover:underline"
                  >
                    {t('receivables.payment.fillFull')}
                  </button>
                )}
              </div>
            )}
          </div>
          <div>
            <label htmlFor="rp-date" className="system-label block text-xs font-semibold text-content-secondary mb-1">
              {t('receivables.history.paymentDate')}
            </label>
            <DateField id="rp-date" size="l" full value={paymentDate} onChange={setPaymentDate} onErrorChange={setDateError} />
          </div>
          <div>
            <label htmlFor="rp-amount" className="system-label block text-xs font-semibold text-content-secondary mb-1">
              {t('receivables.payment.amountRequired')}
            </label>
            <input
              id="rp-amount"
              type="text"
              inputMode="numeric"
              value={amount}
              onChange={(e) => {
                setAmount(toHalfWidthNum(e.target.value).replace(/[^0-9]/g, ''));
                setOverAck(false);
              }}
              className={`system-field system-number ${inputCls} text-right tabular-nums`}
              placeholder="0"
            />
          </div>
          <div>
            <label htmlFor="rp-method" className="system-label block text-xs font-semibold text-content-secondary mb-1">
              {t('receivables.common.method')}
            </label>
            <SelectField
              id="rp-method"
              value={method}
              onChange={(e) => {
                setMethod(e.target.value);
                setCashAck(false);
              }}
              className={`system-field ${inputCls}`}
            >
              {Object.keys(RECEIVABLE_METHOD_LABELS).map((v) => (
                <option key={v} value={v}>{methodLabels[v] ?? v}</option>
              ))}
            </SelectField>
          </div>
        </div>

        {/* 金額差の案内 — 不足は情報（手数料候補）、超過だけ確認 */}
        {check.kind === 'short' && (
          <div className="system-caption rounded-lg accent-blue-bg px-3 py-2.5 text-xs accent-blue flex flex-wrap items-center gap-2">
            <span>
              {t('receivables.payment.shortDifference', { amount: formatYen(check.diff) })}
            </span>
            <button
              type="button"
              onClick={recordFee}
              className="system-action font-semibold underline hover:no-underline"
            >
              {t('receivables.payment.recordFee')}
            </button>
          </div>
        )}
        {/* 現金回収 — 入金記録と現金箱への入庫は別作業（出納帳は仕入専用・三口座は手動記録） */}
        {method === 'CASH' && (
          <label className="system-label system-choice rounded-lg accent-amber-bg px-3 py-2.5 text-xs accent-amber flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={cashAck}
              onChange={(e) => setCashAck(e.target.checked)}
              className="mt-0.5 w-4 h-4 shrink-0 rounded border-line"
            />
            <span>{t('receivables.payment.cashWarning')}</span>
          </label>
        )}
        {check.kind === 'over' && (
          <label className="system-label system-choice rounded-lg accent-amber-bg px-3 py-2.5 text-xs accent-amber flex items-start gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={overAck}
              onChange={(e) => setOverAck(e.target.checked)}
              className="mt-0.5 w-4 h-4 shrink-0 rounded border-line"
            />
            <span>{t('receivables.payment.overWarning', { amount: formatYen(check.diff) })}</span>
          </label>
        )}

        <div>
          <label htmlFor="rp-notes" className="system-label block text-xs font-semibold text-content-secondary mb-1">
            {t('receivables.common.notes')}
          </label>
          <input
            id="rp-notes"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            className={`system-field ${inputCls}`}
            placeholder={t('receivables.payment.notesPlaceholder')}
          />
        </div>

        {/* 消込方法 */}
        <fieldset>
          <legend className="text-xs font-semibold text-content-secondary mb-1.5">{t('receivables.payment.allocation')}</legend>
          <div className="flex gap-4">
            {(
              [
                ['auto', t('receivables.payment.autoAllocation')],
                ['manual', t('receivables.payment.manualAllocation')],
              ] as const
            ).map(([v, label]) => (
              <label key={v} className="system-label system-choice flex items-center gap-1.5 text-sm text-content cursor-pointer min-h-[32px]">
                <input
                  type="radio"
                  name="alloc-mode"
                  checked={allocMode === v}
                  onChange={() => setAllocMode(v)}
                  className="w-4 h-4"
                />
                {label}
              </label>
            ))}
          </div>

          {allocMode === 'manual' && (
            <div className="mt-2 border border-line rounded-lg overflow-hidden">
              {customerRows.length === 0 ? (
                <p className="system-note p-3 text-xs text-content-tertiary">
                  {customerId === '' ? t('receivables.payment.selectBuyerHint') : t('receivables.payment.noOutstanding')}
                </p>
              ) : (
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
                      const err = allocValidation?.rowErrors[r.shipmentId];
                      return (
                        <tr key={r.shipmentId} className="border-b border-line last:border-b-0">
                          <td className="px-2.5 py-1.5 font-mono text-content-secondary">{r.shipmentNo}</td>
                          <td className="px-2.5 py-1.5 whitespace-nowrap">
                            {r.paymentDueDate ? r.paymentDueDate.replace(/-/g, '/') : '—'}
                          </td>
                          <td className="system-number px-2.5 py-1.5 text-right tabular-nums">
                            <button
                              type="button"
                              className="system-action system-number hover:text-blue-600 hover:underline tabular-nums"
                              title={t('receivables.allocation.useRemaining')}
                              onClick={() =>
                                setAllocInputs((m) => ({ ...m, [r.shipmentId]: String(remainingOf(r)) }))
                              }
                            >
                              {formatYen(remainingOf(r))}
                            </button>
                          </td>
                          <td className="px-2.5 py-1.5">
                            <input
                              type="text"
                              inputMode="numeric"
                              value={allocInputs[r.shipmentId] ?? ''}
                              onChange={(e) =>
                                setAllocInputs((m) => ({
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
                      <td colSpan={2} className="px-2.5 py-1.5 text-content-secondary">{t('receivables.payment.allocationTotal')}</td>
                      <td colSpan={2} className="system-number px-2.5 py-1.5 text-right tabular-nums font-semibold">
                        {formatYen(allocValidation?.totalAllocated ?? 0)}
                        {allocValidation && allocValidation.remainder > 0 && (
                          <span className="ml-2 font-normal text-content-tertiary">
                            {t('receivables.payment.remainder', { amount: formatYen(allocValidation.remainder) })}
                          </span>
                        )}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              )}
              {allocValidation?.totalError && (
                <p className="system-note px-3 py-1.5 text-[11px] accent-red border-t border-line">
                  {allocValidation.totalError}
                </p>
              )}
            </div>
          )}
        </fieldset>
      </div>

      <div className="px-6 py-4 border-t border-line flex justify-end gap-2">
        <Button variant="ghost" onClick={requestClose} disabled={saving} className="text-sm">
          {t('receivables.common.cancel')}
        </Button>
        <Button variant="primary" onClick={submit} disabled={!canSubmit} className="text-sm">
          {saving ? t('receivables.payment.saving') : revised ? t('receivables.payment.resubmit') : t('receivables.payment.submit')}
        </Button>
      </div>
      {abandonConfirm && (
        <ConfirmDialog
          open
          variant="warning"
          title={t('receivables.payment.abandonTitle')}
          message={t('receivables.payment.abandonMessage')}
          confirmText={t('receivables.payment.abandonConfirm')}
          cancelText={t('receivables.payment.backToForm')}
          onConfirm={() => { setAbandonConfirm(false); onClose(); }}
          onCancel={() => setAbandonConfirm(false)}
        />
      )}
    </Modal>
  );
}
