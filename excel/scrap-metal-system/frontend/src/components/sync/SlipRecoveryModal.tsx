import { useState, useMemo, useCallback, useEffect, useRef } from 'react';
import { toast } from 'sonner';
import type { RecoverSlipRequest } from '../../types';
import { slipApi } from '../../api/slips';
import { getApiErrorMessage } from '../../api/client';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { calcItemAmount, calcTax } from '../../utils/calculation';
import { createReentryGuard } from '../../utils/batchPrint';
import {
  formatSlipNo,
  validateRecoveryForm,
  RECOVERY_MAX_ITEMS,
  type RecoveryItemInput,
} from '../../utils/syncHealth';
import { useAuthStore } from '../../stores/useAuthStore';
import { useI18n } from '../../i18n/useI18n';
import DateField from '../ui/DateField';

interface Props {
  /** 補完する伝票番号（固定・変更不可） */
  slipNo: number;
  /** 欠番を検出した業務日（取引日の初期値） */
  businessDate: string;
  /** 取引日の上限（本日） */
  today: string;
  onClose: () => void;
  /** 補完成功 — 呼び出し側は当日レポートを読み直して欠番を消す */
  onRecovered: (slipNo: number) => void;
}

const emptyItem = (): RecoveryItemInput => ({ productName: '', weight: '', unitPrice: '' });

const inputBase =
  'system-field w-full border border-line px-3 py-2 bg-surface-input text-content';
const itemInputBase =
  'system-field w-full border border-line px-2.5 py-2 bg-surface-input text-content';

/**
 * 欠番の補完入力（POST /slips/recover, ADMIN 限定）。
 *
 * 「見つけた」で終わらせず解決まで運ぶための唯一の入口。伝票番号は固定、
 * 取引日は<b>元の取引日</b>を必須で入力させる（本日で登録すると日次集計・税務CSVがずれる）。
 * ダスト引は 0 で送るため、重量欄には正味重量を入れる。
 */
export default function SlipRecoveryModal({
  slipNo,
  businessDate,
  today,
  onClose,
  onRecovered,
}: Props) {
  const { locale, t } = useI18n();
  const operatorName = useAuthStore((s) => s.operatorName);

  const [transactionDate, setTransactionDate] = useState(businessDate);
  const [dateTypoError, setDateTypoError] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [plateNo, setPlateNo] = useState('');
  const [region, setRegion] = useState('');
  const [items, setItems] = useState<RecoveryItemInput[]>([emptyItem()]);
  const [submitting, setSubmitting] = useState(false);

  // 二重送信ガード（state 更新を待たない同期ガード。BatchPrintRunner と同じ作法）
  const submitGuardRef = useRef(createReentryGuard());

  const validation = useMemo(
    () => validateRecoveryForm({ transactionDate, customerName, items }, today, t),
    [transactionDate, customerName, items, today, t]
  );

  const rows = useMemo(
    () =>
      items.map((it) => {
        const w = Number(it.weight.trim());
        const p = Number(it.unitPrice.trim());
        const ready =
          it.weight.trim() !== '' &&
          it.unitPrice.trim() !== '' &&
          Number.isFinite(w) &&
          Number.isFinite(p) &&
          w >= 0 &&
          p >= 0;
        // ダスト引 0 で登録するため 正味 = 入力重量。金額は伝票と同じ切り捨て
        return { ...it, amount: ready ? calcItemAmount(w, p) : null };
      }),
    [items]
  );

  const totalAmount = useMemo(
    () => rows.reduce((s, r) => s + (r.amount ?? 0), 0),
    [rows]
  );

  const setItem = (index: number, patch: Partial<RecoveryItemInput>) =>
    setItems((prev) => prev.map((it, i) => (i === index ? { ...it, ...patch } : it)));

  const addRow = () =>
    setItems((prev) => (prev.length >= RECOVERY_MAX_ITEMS ? prev : [...prev, emptyItem()]));

  const removeRow = (index: number) =>
    setItems((prev) => (prev.length <= 1 ? prev : prev.filter((_, i) => i !== index)));

  const handleSubmit = useCallback(async () => {
    if (!validation.valid) return;
    if (!submitGuardRef.current.tryEnter()) return; // 二重送信 — 番号は1回しか埋められない
    setSubmitting(true);

    const request: RecoverSlipRequest = {
      slipNo,
      transactionDate,
      customerName: customerName.trim(),
      operatorName: operatorName?.trim() || '不明',
      plateNo: plateNo.trim() || undefined,
      region: region.trim() || undefined,
      items: validation.filledRows.map((i) => ({
        productName: items[i].productName.trim(),
        grossWeight: Number(items[i].weight.trim()),
        unitPrice: Number(items[i].unitPrice.trim()),
        // 商品マスタの既定ダスト率が勝手に効いて金額が変わるのを防ぐ
        dustRate: 0,
      })),
    };

    try {
      await slipApi.recover(request);
      toast.success(t('slipRecovery.toast.success', { slipNo: formatSlipNo(slipNo) }));
      onRecovered(slipNo);
    } catch (err) {
      // 409（番号使用済み / 予約中 / 再利用予定）は後端が理由を説明している。
      // 独自の文言に置き換えると、なぜ登録できないのかが伝わらなくなる。
      toast.error(getApiErrorMessage(err, t('slipRecovery.toast.failed')));
    } finally {
      submitGuardRef.current.exit();
      setSubmitting(false);
    }
  }, [
    validation,
    slipNo,
    transactionDate,
    customerName,
    operatorName,
    plateNo,
    region,
    items,
    onRecovered,
    t,
  ]);

  // Escape で閉じる（送信中は閉じない — 結果が分からなくなる）
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitGuardRef.current.busy()) onClose();
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, [onClose]);

  const dateChangedFromBusinessDate = transactionDate !== businessDate;

  return (
    <div
      role="presentation"
      className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-sm flex items-center justify-center"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t('slipRecovery.dialogAria', { slipNo: formatSlipNo(slipNo) })}
        className="system-modal system-modal--mobile-full bg-surface-card shadow-2xl w-full md:w-[720px] overflow-hidden flex flex-col"
      >
        {/* ヘッダー */}
        <div className="system-modal__header border-b border-line bg-surface-card shrink-0">
          <h3 className="system-modal__title font-bold text-content">
            {t('slipRecovery.title', { slipNo: formatSlipNo(slipNo) })}
          </h3>
          <button
            onClick={onClose}
            disabled={submitting}
            className="system-modal__close system-action disabled:opacity-40"
            aria-label={t('ui.common.close')}
          >
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={2} stroke="currentColor">
              <path strokeLinecap="round" strokeLinejoin="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div className="p-5 space-y-4 overflow-y-auto">
          {/* ── これは何をするのか ── */}
          <div className="rounded-lg border border-line bg-surface-alt px-3 py-2.5">
            <p className="text-xs text-content-secondary leading-relaxed">
              {t('slipRecovery.intro', { slipNo: formatSlipNo(slipNo) })}
            </p>
          </div>

          {/* ── 伝票番号（固定） ── */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <span className="text-xs text-content-secondary mb-1 block">
                {t('slipRecovery.slipNo')}
              </span>
              <div className="border border-line rounded-lg px-3 py-2 min-h-[44px] flex items-center bg-surface-alt">
                <span className="font-mono font-bold tabular-nums text-content">
                  {formatSlipNo(slipNo)}
                </span>
              </div>
            </div>

            {/* ── 取引日 ── */}
            <div>
              <label htmlFor="rec-date" className="text-xs text-content-secondary mb-1 block">
                {t('slipRecovery.transactionDate')}
              </label>
              <DateField id="rec-date" size="l" full value={transactionDate} max={today} onChange={setTransactionDate} onErrorChange={setDateTypoError}
                invalid={Boolean(validation.errors.transactionDate)} />
            </div>
          </div>

          <div className="rounded-lg border accent-amber-border accent-amber-bg px-3 py-2.5 space-y-1">
            <p className="text-xs accent-amber leading-relaxed font-medium">
              {t('slipRecovery.dateWarning')}
            </p>
            <p className="text-2xs text-content-secondary leading-relaxed">
              {t('slipRecovery.dateHelp', { businessDate })}
              {dateChangedFromBusinessDate && (
                <span className="block mt-1 font-medium text-content">
                  {t('slipRecovery.dateChanged', {
                    date: transactionDate || t('slipRecovery.notEntered'),
                  })}
                </span>
              )}
            </p>
          </div>
          {validation.errors.transactionDate && (
            <p className="text-xs accent-red">{validation.errors.transactionDate}</p>
          )}

          {/* ── 顧客・車番・地域 ── */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label htmlFor="rec-customer" className="text-xs text-content-secondary mb-1 block">
                {t('slipRecovery.customerName')}
              </label>
              <input
                id="rec-customer"
                type="text"
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
                placeholder={t('slipRecovery.customerPlaceholder')}
                aria-invalid={Boolean(validation.errors.customerName)}
                className={`${inputBase} ${validation.errors.customerName ? 'border-red-500' : ''}`}
              />
            </div>
            <div>
              <label htmlFor="rec-plate" className="text-xs text-content-secondary mb-1 block">
                {t('slipRecovery.plateNo')}
              </label>
              <input
                id="rec-plate"
                type="text"
                inputMode="numeric"
                value={plateNo}
                onChange={(e) =>
                  setPlateNo(toHalfWidthNum(e.target.value).replace(/[^0-9]/g, '').slice(0, 4))
                }
                placeholder="1234"
                className={inputBase}
              />
            </div>
            <div>
              <label htmlFor="rec-region" className="text-xs text-content-secondary mb-1 block">
                {t('slipRecovery.region')}
              </label>
              <input
                id="rec-region"
                type="text"
                value={region}
                onChange={(e) => setRegion(e.target.value)}
                placeholder={t('slipRecovery.regionPlaceholder')}
                className={inputBase}
              />
            </div>
          </div>
          {validation.errors.customerName && (
            <p className="text-xs accent-red">{validation.errors.customerName}</p>
          )}

          {/* ── 明細 ── */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <h4 className="text-sm font-bold text-content">
                {t('slipRecovery.itemsTitle', { count: RECOVERY_MAX_ITEMS })}
              </h4>
              <button
                type="button"
                onClick={addRow}
                disabled={items.length >= RECOVERY_MAX_ITEMS}
                className="system-action px-3 py-1.5 rounded-lg font-semibold text-content-secondary bg-surface-alt border border-line hover:bg-surface-hover disabled:opacity-40"
              >
                {t('slipRecovery.addRow')}
              </button>
            </div>
            <div className="hidden md:block rounded-lg border border-line overflow-x-auto">
              <table className="w-full text-xs min-w-[520px]">
                <thead>
                  <tr className="bg-surface-alt border-b border-line">
                    <th className="px-2 py-1.5 text-left font-semibold text-content-secondary">#</th>
                    <th className="px-2 py-1.5 text-left font-semibold text-content-secondary">{t('slipRecovery.product')}</th>
                    <th className="px-2 py-1.5 text-right font-semibold text-content-secondary w-28">{t('slipRecovery.weight')}</th>
                    <th className="px-2 py-1.5 text-right font-semibold text-content-secondary w-28">{t('slipRecovery.unitPrice')}</th>
                    <th className="px-2 py-1.5 text-right font-semibold text-content-secondary">{t('slipRecovery.amount')}</th>
                    <th className="px-2 py-1.5" />
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, i) => (
                    <tr key={i} className="border-b border-line last:border-b-0">
                      <td className="px-2 py-1.5 text-content-tertiary tabular-nums">{i + 1}</td>
                      <td className="px-2 py-1">
                        <input
                          type="text"
                          value={r.productName}
                          onChange={(e) => setItem(i, { productName: e.target.value })}
                          aria-label={t('slipRecovery.productAria', { row: i + 1 })}
                          placeholder={t('slipRecovery.productPlaceholder')}
                          className={itemInputBase}
                        />
                      </td>
                      <td className="px-2 py-1">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={r.weight}
                          onChange={(e) =>
                            setItem(i, {
                              weight: toHalfWidthNum(e.target.value).replace(/[^0-9.]/g, ''),
                            })
                          }
                          aria-label={t('slipRecovery.weightAria', { row: i + 1 })}
                          className={`${itemInputBase} text-right tabular-nums`}
                        />
                      </td>
                      <td className="px-2 py-1">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={r.unitPrice}
                          onChange={(e) =>
                            setItem(i, {
                              unitPrice: toHalfWidthNum(e.target.value).replace(/[^0-9.]/g, ''),
                            })
                          }
                          aria-label={t('slipRecovery.unitPriceAria', { row: i + 1 })}
                          className={`${itemInputBase} text-right tabular-nums`}
                        />
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums font-semibold text-content">
                        {r.amount != null ? `¥${r.amount.toLocaleString(locale)}` : '-'}
                      </td>
                      <td className="px-2 py-1 text-right">
                        <button
                          type="button"
                          onClick={() => removeRow(i)}
                          disabled={items.length <= 1}
                          aria-label={t('slipRecovery.deleteRowAria', { row: i + 1 })}
                          className="system-action system-action--inline px-2 py-1.5 rounded text-2xs font-medium accent-red hover:bg-surface-hover disabled:opacity-30"
                        >
                          {t('slipRecovery.delete')}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="md:hidden space-y-3" data-testid="recovery-mobile-items">
              {rows.map((r, i) => (
                <section
                  key={i}
                  className="rounded-lg border border-line bg-surface-card p-3 space-y-3"
                  aria-label={t('slipRecovery.mobileRowAria', { row: i + 1 })}
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="system-caption font-bold text-content">
                      {t('slipRecovery.mobileRowTitle', { row: i + 1 })}
                    </span>
                    <button
                      type="button"
                      onClick={() => removeRow(i)}
                      disabled={items.length <= 1}
                      aria-label={t('slipRecovery.deleteRowAria', { row: i + 1 })}
                      className="system-action px-3 accent-red border border-line bg-surface-alt hover:bg-surface-hover disabled:opacity-30"
                    >
                      {t('slipRecovery.delete')}
                    </button>
                  </div>

                  <div>
                    <label htmlFor={`rec-mobile-product-${i}`} className="system-label mb-1 block text-content-secondary">
                      {t('slipRecovery.product')}
                    </label>
                    <input
                      id={`rec-mobile-product-${i}`}
                      type="text"
                      value={r.productName}
                      onChange={(e) => setItem(i, { productName: e.target.value })}
                      aria-label={t('slipRecovery.productAria', { row: i + 1 })}
                      placeholder={t('slipRecovery.productPlaceholder')}
                      className={itemInputBase}
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor={`rec-mobile-weight-${i}`} className="system-label mb-1 block text-content-secondary">
                        {t('slipRecovery.weight')}
                      </label>
                      <input
                        id={`rec-mobile-weight-${i}`}
                        type="text"
                        inputMode="decimal"
                        value={r.weight}
                        onChange={(e) =>
                          setItem(i, { weight: toHalfWidthNum(e.target.value).replace(/[^0-9.]/g, '') })
                        }
                        aria-label={t('slipRecovery.weightAria', { row: i + 1 })}
                        className={`${itemInputBase} text-right tabular-nums`}
                      />
                    </div>
                    <div>
                      <label htmlFor={`rec-mobile-price-${i}`} className="system-label mb-1 block text-content-secondary">
                        {t('slipRecovery.unitPrice')}
                      </label>
                      <input
                        id={`rec-mobile-price-${i}`}
                        type="text"
                        inputMode="decimal"
                        value={r.unitPrice}
                        onChange={(e) =>
                          setItem(i, { unitPrice: toHalfWidthNum(e.target.value).replace(/[^0-9.]/g, '') })
                        }
                        aria-label={t('slipRecovery.unitPriceAria', { row: i + 1 })}
                        className={`${itemInputBase} text-right tabular-nums`}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between border-t border-line pt-2 text-sm">
                    <span className="text-content-secondary">{t('slipRecovery.amount')}</span>
                    <strong className="system-number text-content tabular-nums">
                      {r.amount != null ? `¥${r.amount.toLocaleString(locale)}` : '-'}
                    </strong>
                  </div>
                </section>
              ))}
            </div>
            <p className="text-2xs text-content-tertiary mt-1 leading-relaxed">
              {t('slipRecovery.weightHelp')}
            </p>
            {validation.errors.items && (
              <p className="text-xs accent-red mt-1">{validation.errors.items}</p>
            )}
          </div>

          {/* ── 合計 ── */}
          <div className="rounded-lg border border-line bg-surface-alt/60 px-3 py-2.5 flex flex-wrap items-center gap-4 text-sm tabular-nums">
            <span className="text-content-secondary">
              {t('slipRecovery.total')}{' '}
              <span className="font-bold text-content">¥{totalAmount.toLocaleString(locale)}</span>
              <span className="text-2xs text-content-tertiary ml-1">{t('slipRecovery.taxIncluded')}</span>
            </span>
            <span className="text-content-secondary">
              {t('slipRecovery.tax')}{' '}
              <span className="font-bold text-content">¥{calcTax(totalAmount).toLocaleString(locale)}</span>
            </span>
          </div>
        </div>

        {/* フッター */}
        <div className="px-4 md:px-5 py-3 md:py-4 border-t border-line bg-surface-card flex justify-end gap-3 shrink-0">
          <button
            onClick={onClose}
            disabled={submitting}
            className="system-action px-5 py-2.5 font-medium text-content bg-surface-alt border border-line hover:bg-surface-hover disabled:opacity-50"
          >
            {t('ui.common.cancel')}
          </button>
          <button
            onClick={handleSubmit}
            disabled={!validation.valid || submitting || !!dateTypoError}
            className="system-action px-5 py-2.5 font-semibold bg-blue-600 hover:bg-blue-700 text-white disabled:opacity-50"
          >
            {submitting
              ? t('slipRecovery.submitting')
              : t('slipRecovery.submit', { slipNo: formatSlipNo(slipNo) })}
          </button>
        </div>
      </div>
    </div>
  );
}
