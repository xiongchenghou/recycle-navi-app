import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { payLaterApi, type PayLaterRow } from '../api/payLater';
import { getApiErrorMessage } from '../api/client';
import { Button, Modal } from './ui';
import { useI18n } from '../i18n/useI18n';
import RevenueStampNotice from './RevenueStampNotice';
import { actualPayment, STAMP_DUTY_AMOUNT } from '../utils/slipCashAdjustments';
import { useContinuationGroupFor } from '../hooks/useContinuationGroupFor';
import { fetchStampBundle } from '../api/slipContinuation';
import { jstToday } from '../utils/transitionalDeduction';
import {
  formatPaidAt, formatPayLaterDate, payLaterBundleStamp, payLaterDueState, payLaterPayBlock,
} from '../utils/payLater';

/**
 * 後日払い ― 支払（草稿 ④・大王 2026-09-27 11:1x）。
 *
 * <p>お客様が伝票を持って来た日に開く。<b>一度に全額</b>（分割なし）。押すと<b>今日</b>の出納帳へ
 * 現金で入り、待ちが支払済みになる。付いた伝票をもう一度開くと「M/D 支払済・担当」を出して押させない
 * （後端も行ロックの中で止めるので、2 台同時に押しても 1 回しか通らない）。</p>
 *
 * <p>印紙代は現金払いの伝票と同じ口径（支払う日に現金で渡す）—— 5 万円以上なら合計 − ¥200 を
 * いちばん大きく出す。表示だけで記帳はしない（09-27 01:3x の撤回に揃える）。
 * 続き伝票は束の合計で判定し、引くのは 1 枚目だけ（裁定 73・payLaterBundleStamp）。束を読むまで額を出さない。</p>
 */
export default function PayLaterPayDialog({
  slipNo, row: initialRow, onClose, onPaid, scoped,
}: {
  /** 伝票番号から引く（row が無いとき） */
  slipNo?: number | null;
  /** 一覧から開いたときの行（引き直さない） */
  row?: PayLaterRow | null;
  onClose: () => void;
  onPaid?: (row: PayLaterRow) => void;
  /** true: 本標签の内容区だけを覆う（開単画面）。既定は画面全体（未払い一覧） */
  scoped?: boolean;
}) {
  const { t } = useI18n();
  const [row, setRow] = useState<PayLaterRow | null>(initialRow ?? null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);

  useEffect(() => {
    if (initialRow || slipNo == null) return;
    let alive = true;
    payLaterApi.bySlipNo(slipNo)
      .then((res) => { if (alive) setRow(res.data); })
      .catch((err) => { if (alive) setLoadError(getApiErrorMessage(err, t('payLater.loadFailed'))); });
    return () => { alive = false; };
  }, [initialRow, slipNo, t]);

  const close = useCallback(() => { if (!paying) onClose(); }, [paying, onClose]);

  const handlePay = useCallback(async () => {
    if (!row || paying) return;
    setPaying(true);
    try {
      const res = await payLaterApi.pay(row.slipId);
      setRow(res.data);
      toast.success(t('payLater.toast.paid', { no: row.slipNo }));
      onPaid?.(res.data);
      onClose();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('payLater.toast.payFailed')));
      // 他の端末が先に払っていたら、いまの状態を出し直す（押せない理由が画面に出る）
      payLaterApi.bySlipNo(row.slipNo).then((r) => setRow(r.data)).catch(() => {});
    } finally {
      setPaying(false);
    }
  }, [row, paying, t, onPaid, onClose]);

  const title = t('payLater.modal.title', { no: row?.slipNo ?? slipNo ?? '' });
  // 支払う日に現金で渡すので、印紙代は現金払いと同じ判定（paymentMethod は CASH として見る）
  const bundle = useContinuationGroupFor(row?.slipId, fetchStampBundle);
  const bundleStamp = row ? payLaterBundleStamp(row, bundle.group) : null;
  const stamp = !!bundleStamp?.deduct;
  const stampSlip = { totalAmount: bundleStamp?.bundleTotal ?? row?.amount, slipType: row?.slipType, slipStatus: row?.slipStatus, paymentMethod: 'CASH' };
  const handOver = row ? actualPayment(row.amount, { stamp }) : 0;
  const block = row ? payLaterPayBlock(row) : null;
  const due = row?.dueDate ? payLaterDueState(row.dueDate, jstToday()) : null;

  return (
    <Modal title={title} ariaLabel={title} maxWidth="max-w-lg" mobileFull scoped={scoped} onClose={close}>
      <div className="space-y-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-6" data-testid="pay-later-dialog">
        {loadError && (
          <div data-no-jump="replace" role="alert" className="rounded-xl border accent-red-border accent-red-bg p-4 text-sm accent-red">{loadError}</div>
        )}
        {(!row || !bundle.ready) && !loadError && <div className="py-8 text-center text-sm text-content-secondary">…</div>}
        {row && bundle.ready && (
          <>
            <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 text-sm">
              <dt className="text-content-secondary">{t('payLater.modal.customer')}</dt>
              <dd className="font-bold text-content">{row.customerName || '—'}</dd>
              {row.slipDate && (<>
                <dt className="text-content-secondary">{t('payLater.modal.slipDate')}</dt>
                <dd className="tabular-nums text-content">{formatPayLaterDate(row.slipDate)}</dd>
              </>)}
              {row.dueDate && (<>
                <dt className="text-content-secondary">{t('payLater.modal.dueDate')}</dt>
                <dd className="tabular-nums text-content">
                  {formatPayLaterDate(row.dueDate)}
                  {block !== 'paid' && due && <PayLaterDueChip kind={due.kind} days={due.days} className="ml-2" />}
                </dd>
              </>)}
              <dt className="text-content-secondary">{t('payLater.modal.total')}</dt>
              <dd className="tabular-nums font-bold text-content">¥{row.amount.toLocaleString()}</dd>
            </dl>

            {block === 'paid' ? (
              <div className="rounded-xl border accent-green-border accent-green-bg p-4 space-y-1" data-testid="pay-later-paid">
                <div className="text-base font-bold accent-green">
                  {t('payLater.modal.paidLine', { at: formatPaidAt(row.paidAt), by: row.paidBy || '—' })}
                </div>
                <div className="text-sm text-content-secondary">{t('payLater.modal.noDouble')}</div>
              </div>
            ) : block === 'cancelled' || block === 'notPrinted' ? (
              <div role="alert" className="rounded-xl border accent-amber-border accent-amber-bg p-4 text-sm accent-amber" data-testid="pay-later-blocked">
                {t(block === 'cancelled' ? 'payLater.modal.cancelled' : 'payLater.modal.notPrinted')}
              </div>
            ) : (
              <>
                {stamp && <RevenueStampNotice variant="ledger" {...stampSlip} />}
                <div className="rounded-xl border border-line bg-surface-card p-4 space-y-1">
                  <div className="text-xs font-semibold text-content-secondary">{t('payLater.modal.handOver')}</div>
                  <div className="text-4xl font-extrabold tabular-nums text-emerald-700 dark:text-emerald-300" data-testid="pay-later-hand-over">
                    ¥{handOver.toLocaleString()}
                  </div>
                  {stamp && (
                    <div className="text-sm tabular-nums text-content-secondary">
                      {bundleStamp?.bundleTotal != null && t('slip.totalBreakdown.bundle', { amount: `¥${bundleStamp.bundleTotal.toLocaleString()}` })}
                      {t('slip.revenueStamp.formula', { total: `¥${row.amount.toLocaleString()}`, stamp: `¥${STAMP_DUTY_AMOUNT}` })}
                    </div>
                  )}
                  {bundleStamp?.stampOnHeadNo != null && (
                    <div className="text-sm tabular-nums text-content-secondary" data-testid="pay-later-stamp-on-head">
                      {t('payLater.modal.stampOnHead', { no: bundleStamp.stampOnHeadNo })}
                    </div>
                  )}
                </div>
              </>
            )}
          </>
        )}

        <div className="grid grid-cols-[minmax(96px,.45fr)_minmax(0,1fr)] gap-2">
          <Button variant="secondary" className="min-h-12" disabled={paying} onClick={close}>
            {t('payLater.modal.close')}
          </Button>
          <Button
            className="min-h-12 font-bold"
            disabled={paying || !row || !bundle.ready || block !== null}
            onClick={() => void handlePay()}
            data-testid="pay-later-pay"
          >
            {block === 'paid' ? t('payLater.modal.paidButton')
              : paying ? t('payLater.modal.paying') : t('payLater.modal.pay')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

/** 期日の札。色だけでなく文字（期限切れ N 日／今日／あと N 日）でも言う */
export function PayLaterDueChip({ kind, days, className = '' }: { kind: 'overdue' | 'today' | 'upcoming'; days: number; className?: string }) {
  const { t } = useI18n();
  const tone = kind === 'overdue' ? 'accent-red-bg accent-red accent-red-border'
    : kind === 'today' ? 'accent-amber-bg accent-amber accent-amber-border'
      : 'bg-surface-alt text-content-secondary border-line';
  const label = kind === 'overdue' ? t('payLater.state.overdue', { days })
    : kind === 'today' ? t('payLater.state.today') : t('payLater.state.upcoming', { days });
  return (
    <span className={`inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-bold ${tone} ${className}`} data-kind={kind}>
      {label}
    </span>
  );
}
