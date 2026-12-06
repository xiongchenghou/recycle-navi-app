import { useState } from 'react';
import { toast } from 'sonner';
import { slipApi } from '../api/slips';
import { getApiErrorMessage } from '../api/client';
import { useAuthStore } from '../stores/useAuthStore';
import { useI18n } from '../i18n/useI18n';
import { Button, Modal } from './ui';
import {
  VOID_REASON_KEYS, buildVoidReason, isVoidReasonComplete, type VoidReasonKey,
} from '../utils/voidSlipReasons';
import ReservedSlot from './ui/ReservedSlot';

/**
 * 出納帳まわりの「伝票を作廃する」確認（未記入の行・出納帳の行の「伝票ごと作廃」で共用）。
 *
 * <p>2 段階: ① 何を作廃するか（客・金額・支払・出所・取引日）と理由（必須）→ ② 赤い確認。
 * 共用の操作員アカウントなので、押す前に**客名と金額を目で確かめさせる**のがこの画面の役目。
 * 作廃は取引履歴から元に戻せる（理由は監査記録に残る）。</p>
 *
 * <p>一括のときは 1 枚ずつ作廃し、**実際に作廃できた枚数**だけを数える。
 * 失敗した枚数と理由は画面に残し、成功した分だけ呼び出し側へ返す。</p>
 */
export interface VoidTarget {
  id: number;
  slipNo: number;
  customerName: string;
  totalAmount: number;
  paymentMethod?: string | null;
  /** true=Excel 同期由来／false=Web／undefined=不明（札を出さない） */
  fromExcel?: boolean;
  transactionDate?: string | null;
}

export interface VoidSlipDialogProps {
  targets: readonly VoidTarget[];
  onClose: () => void;
  /** 実際に作廃できた伝票 id（0 枚なら呼ばない） */
  onVoided: (voidedIds: number[]) => void;
}

const fmtYen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;

export default function VoidSlipDialog({ targets, onClose, onVoided }: VoidSlipDialogProps) {
  const { t } = useI18n();
  const operatorName = useAuthStore((s) => s.operatorName);
  const [remaining, setRemaining] = useState<readonly VoidTarget[]>(targets);
  const [reasonKey, setReasonKey] = useState<VoidReasonKey | null>(null);
  const [detail, setDetail] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failures, setFailures] = useState<{ no: number; message: string }[]>([]);

  const complete = isVoidReasonComplete(reasonKey, detail);
  const anyExcel = remaining.some((x) => x.fromExcel === true);
  const payLabel = (m?: string | null) =>
    m === 'MONTHLY' ? t('slip.payment.monthly') : m === 'TRANSFER' ? t('slip.payment.transfer')
      : m === 'PAY_LATER' ? t('slip.payment.payLater') : m ? t('slip.payment.cash') : '';

  const run = async () => {
    const reason = buildVoidReason(reasonKey, detail);
    if (!reason || busy) return;
    setBusy(true);
    const done: number[] = [];
    const failed: { no: number; message: string; id: number }[] = [];
    for (const target of remaining) {
      try {
        await slipApi.delete(target.id, reason, operatorName || '');
        done.push(target.id);
      } catch (err) {
        failed.push({ id: target.id, no: target.slipNo, message: getApiErrorMessage(err, t('ledger.rowAction.voidFailed')) });
      }
    }
    setBusy(false);
    if (done.length > 0) {
      toast.success(
        done.length === 1
          ? t('ledger.rowAction.voidDone', { no: remaining.find((x) => x.id === done[0])?.slipNo ?? done[0] })
          : t('void.dialog.doneMany', { count: done.length })
      );
      onVoided(done);
    }
    if (failed.length === 0) {
      onClose();
      return;
    }
    // 失敗した行は残す（理由つきで見せる）。成功した行は一覧から外す
    setRemaining((cur) => cur.filter((x) => failed.some((f) => f.id === x.id)));
    setFailures(failed.map(({ no, message }) => ({ no, message })));
    setConfirming(false);
  };

  return (
    <Modal
      title={remaining.length > 1 ? t('void.dialog.titleMany', { count: remaining.length }) : t('void.dialog.title')}
      ariaLabel={t('void.dialog.title')}
      maxWidth="max-w-xl"
      mobileFull
      onClose={() => { if (!busy) onClose(); }}
    >
      <div className="space-y-4 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] md:p-6" data-testid="void-slip-dialog">
        <p className="text-sm text-content-secondary">{t('void.dialog.lead')}</p>

        <ul className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-line bg-surface-alt p-2 text-sm">
          {remaining.map((x) => (
            <li key={x.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 px-1 py-0.5">
              <span className="font-mono text-xs text-content-tertiary">No.{x.slipNo}</span>
              <span className="min-w-0 flex-1 truncate font-medium text-content">{x.customerName || t('ledger.list.noCustomerName')}</span>
              {x.transactionDate && <span className="text-xs text-content-tertiary tabular-nums">{x.transactionDate}</span>}
              {payLabel(x.paymentMethod) && (
                <span className="rounded bg-surface-card px-1.5 text-[11px] font-bold text-content-secondary">{payLabel(x.paymentMethod)}</span>
              )}
              {x.fromExcel !== undefined && (
                <span className="rounded bg-surface-card px-1.5 text-[11px] font-bold text-content-secondary">
                  {x.fromExcel ? t('ledger.list.sourceExcel') : t('ledger.list.sourceWeb')}
                </span>
              )}
              <b className="tabular-nums text-content">{fmtYen(x.totalAmount)}</b>
            </li>
          ))}
        </ul>

        <fieldset className="space-y-2" disabled={busy}>
          <legend className="text-sm font-bold text-content">{t('void.dialog.reasonLegend')}</legend>
          <div className="flex flex-wrap gap-2">
            {VOID_REASON_KEYS.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={reasonKey === key}
                onClick={() => setReasonKey(key)}
                className={`rounded-full border px-3 py-1.5 text-sm max-md:min-h-touch ${
                  reasonKey === key ? 'border-blue-500 bg-blue-600 text-white' : 'border-line text-content-secondary hover:bg-surface-hover'
                }`}
              >
                {t(`void.dialog.reason.${key}`)}
              </button>
            ))}
          </div>
          {reasonKey && (
            <input
              type="text"
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
              placeholder={reasonKey === 'other' ? t('void.dialog.detailRequired') : t('void.dialog.detailOptional')}
              aria-label={t('void.dialog.detailAria')}
              className="system-field w-full rounded-lg border border-line bg-surface-input px-3 py-2 text-sm text-content"
            />
          )}
        </fieldset>

        <ul className="list-disc space-y-0.5 pl-5 text-xs text-content-secondary">
          <li>{t('void.dialog.hintTax')}</li>
          <li>{t('void.dialog.hintRestore')}</li>
          {anyExcel && <li data-testid="void-excel-hint">{t('void.dialog.hintExcel')}</li>}
        </ul>

        <ReservedSlot heightClass="h-20">{failures.length > 0 && (
          <div data-no-jump="reserved" role="alert" className="space-y-1 rounded-xl border accent-red-border accent-red-bg p-3 text-sm accent-red" data-testid="void-failures">
            {failures.map((f) => (
              <p key={f.no}>No.{f.no}：{f.message}</p>
            ))}
          </div>
        )}</ReservedSlot>

        {confirming ? (
          <div className="space-y-3">
            <p className="rounded-xl border accent-red-border accent-red-bg px-3 py-2 text-sm font-semibold accent-red" data-testid="void-confirm-line">
              {t('void.dialog.confirmLine', { count: remaining.length })}
            </p>
            <div className="flex gap-2 max-md:flex-col-reverse">
              <Button variant="secondary" className="min-h-12 flex-1" disabled={busy} onClick={() => setConfirming(false)}>{t('void.dialog.back')}</Button>
              <Button variant="danger" className="min-h-12 flex-[1.4] font-bold" disabled={busy} onClick={() => void run()}>
                {busy ? t('void.dialog.running') : t('void.dialog.run', { count: remaining.length })}
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex gap-2 max-md:flex-col-reverse">
            <Button variant="secondary" className="min-h-12 flex-1" onClick={onClose}>{t('void.dialog.cancel')}</Button>
            <Button variant="danger" className="min-h-12 flex-[1.4] font-bold" disabled={!complete || remaining.length === 0} onClick={() => setConfirming(true)}>
              {t('void.dialog.next')}
            </Button>
          </div>
        )}
      </div>
    </Modal>
  );
}
