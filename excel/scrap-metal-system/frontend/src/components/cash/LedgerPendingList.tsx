import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { pendingSlipHref, type PendingSlipRow } from '../../utils/cashLedgerPending';
import { useI18n } from '../../i18n/useI18n';
import { useOpenSlipForEdit } from '../../hooks/useOpenSlipForEdit';
import LedgerConfirmDialog from '../LedgerConfirmDialog';
import { useOffSlipChargesFor } from '../../hooks/useOffSlipChargesFor';
import { useContinuationGroupFor } from '../../hooks/useContinuationGroupFor';
import { ledgerGroupFrom } from '../../api/slipContinuation';
import VoidSlipDialog, { type VoidTarget } from '../VoidSlipDialog';

const fmtYen = (n: number) => `¥${Math.round(n).toLocaleString('ja-JP')}`;

/** 経過時間の粒度分解。文言は呼び出し側が言語別テンプレートへ埋める */
function splitElapsed(hours: number): { days: number; hrs: number } {
  const days = Math.floor(hours / 24);
  return { days, hrs: Math.round(hours - days * 24) };
}

export interface LedgerPendingListProps {
  rows: readonly PendingSlipRow[];
  loading: boolean;
  error: boolean;
  /** 記入・作廃が通ったあと。呼び出し元が未記入一覧と出納帳を取り直す */
  onChanged?: () => void;
}

const btn =
  'system-action shrink-0 rounded-md border px-2.5 py-1 text-xs font-semibold max-md:min-h-touch max-md:text-sm transition-colors';

/**
 * 「印刷済み・24時間超・まだ出納帳へ記入されていない」伝票の一覧。
 *
 * <p>異常ではなく作業中の正常状態（大王の実業務は印刷≠支払）。ここに出るのは<b>日をまたいだ</b>ものだけ。
 * 各行で 開いて直す／出納帳へ記入／作廃…／見る を押せる（大王 2026-10-09 D 草稿）。</p>
 *
 * <p>🔴 <b>まとめて押せるのは「作廃」だけ</b>。「記入」は金額を 1 枚ずつ確かめる仕事なので一括にしない。
 * 記入は取引日の分として入る（今日ではない）— 確認ダイアログが先にそう言う。
 * 続き伝票だけは束で 1 回（裁定 73）。「1 枚ずつ」は一括にしないという意味で、束を割る意味ではない。</p>
 */
export function LedgerPendingList({ rows, loading, error, onChanged }: LedgerPendingListProps) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const openForEdit = useOpenSlipForEdit();
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [voidTargets, setVoidTargets] = useState<readonly VoidTarget[] | null>(null);
  const [recordRow, setRecordRow] = useState<PendingSlipRow | null>(null);
  // 🔴 続き伝票は束ごと 1 回で記入し、印紙代も束の合計で判定する（裁定 73・取引履歴と同じ道）。読んでから弹窗を出す
  const recordBundle = useContinuationGroupFor(recordRow?.slipId);
  const recordGroup = recordBundle.group ? ledgerGroupFrom(recordBundle.group) : null;
  // 別収費用（裁定 138〔仮番〕）を読んでから記入の弹窗を出す（赤枠を後から挿さない・裁定 111）。
  // 費用は束の 1 枚目にだけ付くので、どの 1 枚を押しても記入対象の先頭から読む（取引履歴と同じ）
  const recordOffSlip = useOffSlipChargesFor(recordBundle.ready ? (recordGroup?.group[0]?.id ?? recordRow?.slipId) : null);

  if (error) {
    return <div className="text-sm text-content-tertiary py-3 text-center">{t('ledger.list.loadFailed')}</div>;
  }
  if (loading && rows.length === 0) {
    return <div className="text-sm text-content-tertiary py-3 text-center">{t('ledger.list.loading')}</div>;
  }
  if (rows.length === 0) {
    return <div className="text-sm text-content-tertiary py-3 text-center">{t('ledger.list.noPending')}</div>;
  }

  const toTarget = (row: PendingSlipRow): VoidTarget => ({
    id: row.slipId,
    slipNo: row.slipNo,
    customerName: row.customerName,
    totalAmount: row.totalAmount,
    paymentMethod: row.paymentMethod,
    fromExcel: row.fromExcel,
    transactionDate: row.transactionDate,
  });
  const toggle = (id: number) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  const liveSelected = rows.filter((r) => selected.has(r.slipId));
  const allSelected = liveSelected.length === rows.length;
  const payLabel = (m?: PendingSlipRow['paymentMethod']) =>
    m === 'MONTHLY' ? t('slip.payment.monthly') : m === 'TRANSFER' ? t('slip.payment.transfer')
      : m === 'CASH' ? t('slip.payment.cash') : '';

  return (
    <div className="space-y-1.5">
      <label className="flex items-center gap-2 px-1 text-xs text-content-secondary max-md:min-h-touch">
        <input
          type="checkbox"
          checked={allSelected}
          onChange={() => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.slipId)))}
          aria-label={t('ledger.list.selectAll')}
        />
        {liveSelected.length > 0 ? t('ledger.list.selectedCount', { count: liveSelected.length }) : t('ledger.list.selectAll')}
      </label>

      {rows.map((row) => {
        const { days, hrs } = splitElapsed(row.elapsedHours);
        const on = selected.has(row.slipId);
        return (
          <div
            key={row.slipId}
            data-testid="pending-row"
            className={`flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border px-2.5 py-1.5 ${on ? 'accent-blue-border accent-blue-bg' : 'border-line'}`}
          >
            <input
              type="checkbox"
              checked={on}
              onChange={() => toggle(row.slipId)}
              aria-label={t('ledger.list.selectRow', { no: row.slipNo })}
            />
            <span className="system-caption text-xs font-mono text-content-tertiary shrink-0">No.{row.slipNo}</span>
            {row.fromExcel !== undefined && (
              <span data-testid="pending-source" className="system-caption shrink-0 rounded bg-surface-alt px-1.5 text-[11px] font-bold text-content-secondary">
                {row.fromExcel ? t('ledger.list.sourceExcel') : t('ledger.list.sourceWeb')}
              </span>
            )}
            <span className="min-w-[8rem] flex-1 truncate text-sm text-content">{row.customerName || t('ledger.list.noCustomerName')}</span>
            <span className="system-caption text-xs text-content-tertiary shrink-0">{row.plateNo}</span>
            {row.transactionDate && (
              <span data-testid="pending-date" className="system-caption text-xs text-content-tertiary tabular-nums shrink-0">{row.transactionDate}</span>
            )}
            {payLabel(row.paymentMethod) && (
              <span data-testid="pending-pay" className="system-caption shrink-0 rounded bg-surface-alt px-1.5 text-[11px] font-bold text-content-secondary">
                {payLabel(row.paymentMethod)}
              </span>
            )}
            <span className="system-number text-sm font-semibold text-content tabular-nums shrink-0">{fmtYen(row.totalAmount)}</span>
            <span className="system-caption text-[10px] font-semibold accent-amber-bg accent-amber rounded px-1.5 py-0.5 shrink-0">
              {days >= 1 ? t('ledger.list.elapsedDays', { days, hours: hrs }) : t('ledger.list.elapsedHours', { hours: hrs })}
            </span>
            <span className="ml-auto flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                data-testid="pending-edit"
                title={row.fromExcel ? t('ledger.list.excelEditHint') : undefined}
                onClick={() => void openForEdit(row.slipId, row.slipNo)}
                className={`${btn} border-line text-content-secondary hover:bg-surface-hover hover:text-content`}
              >
                {t('ledger.list.edit')}
              </button>
              <button
                type="button"
                data-testid="pending-record"
                onClick={() => setRecordRow(row)}
                className={`${btn} accent-blue-border accent-blue hover:bg-surface-hover`}
              >
                {t('ledger.list.record')}
              </button>
              <button
                type="button"
                data-testid="pending-void"
                onClick={() => setVoidTargets([toTarget(row)])}
                className={`${btn} accent-red-border accent-red hover:bg-surface-hover`}
              >
                {t('ledger.list.void')}
              </button>
              <button
                type="button"
                data-testid="pending-view"
                onClick={() => navigate(pendingSlipHref(row))}
                className={`${btn} border-transparent text-content-secondary hover:bg-surface-hover`}
              >
                {t('ledger.list.view')}
              </button>
            </span>
          </div>
        );
      })}

      {liveSelected.length > 0 && (
        <div data-testid="pending-bulkbar" className="flex flex-wrap items-center gap-2 rounded-md accent-blue-bg px-3 py-2 text-sm font-semibold text-content">
          <span>{t('ledger.list.selectedCount', { count: liveSelected.length })}</span>
          <button
            type="button"
            data-testid="pending-void-selected"
            onClick={() => setVoidTargets(liveSelected.map(toTarget))}
            className={`${btn} accent-red-border accent-red-bg accent-red hover:opacity-80`}
          >
            {t('ledger.list.voidSelected', { count: liveSelected.length })}
          </button>
          <button type="button" onClick={() => setSelected(new Set())} className={`${btn} border-line text-content-secondary hover:bg-surface-hover`}>
            {t('ledger.list.clearSelection')}
          </button>
          <span className="ml-auto text-xs font-normal text-content-secondary">{t('ledger.list.bulkNote')}</span>
        </div>
      )}

      {recordRow && recordOffSlip.ready && recordBundle.ready && (
        <LedgerConfirmDialog
          offSlipCharges={recordOffSlip.charges}
          slipId={recordRow.slipId}
          slipNo={recordRow.slipNo}
          totalAmount={recordGroup?.groupTotal ?? recordRow.totalAmount}
          group={recordGroup?.group}
          groupTotal={recordGroup?.groupTotal}
          stampBasis={recordGroup?.stampBasis}
          slipType="PURCHASE"
          slipStatus="PRINTED"
          paymentMethod={recordRow.paymentMethod}
          ledgerDate={recordRow.transactionDate}
          onClose={() => setRecordRow(null)}
          onConfirmed={() => onChanged?.()}
        />
      )}
      {voidTargets && (
        <VoidSlipDialog
          targets={voidTargets}
          onClose={() => setVoidTargets(null)}
          onVoided={(ids) => {
            setSelected((cur) => new Set([...cur].filter((id) => !ids.includes(id))));
            onChanged?.();
          }}
        />
      )}
    </div>
  );
}
