import { memo, useEffect, useState } from 'react';
import { toast } from 'sonner';
import type { SlipDraft } from '../types';
import { useI18n } from '../i18n/useI18n';
import { usePendingWeighStore } from '../stores/usePendingWeighStore';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { jstToday } from '../utils/transitionalDeduction';
import { hhmm, isWaiting, monthDay, pendingCounts, visitsSoFar } from '../utils/secondWeigh';
import { cancelPendingDraft, takePendingDraft } from '../utils/slipDraftSave';
import { useLayer } from '../hooks/useLayer';
import { isTopLayer } from '../utils/layerStack';
import ConfirmDialog from './ConfirmDialog';

const LAYER = 'pending-weigh-dialog';

/**
 * 開単頁タブバー右の「⏸ 待合算 N」（V179・大王 2026-10-24＋D 草稿 v1）。
 *
 * <p>🔴 裁定 111（出入りで周りを動かさない）: 札は常に同じ幅の枠を取り、0 件のときは中身を隠すだけ
 * （{@code visibility:hidden}）。件数が増えても枠の幅は変えない（数字は 2 桁まで同じ幅）。</p>
 *
 * <p>前日以前の待ちは「（昨日以前 M）」を足す —— 自動では消さない（D 草稿「翌日の知らせ」）。</p>
 */
/** 業務日（JST）。memo で親の再描画を受けないので、日付が変わったら自分で描き直す（同じ日の間は同じ文字列＝描き直さない） */
const DAY_CHECK_MS = 60_000;
function useJstToday(): string {
  const [today, setToday] = useState(jstToday);
  useEffect(() => {
    const id = setInterval(() => setToday(jstToday()), DAY_CHECK_MS);
    return () => clearInterval(id);
  }, []);
  return today;
}

function PendingWeighChip() {
  const { t } = useI18n();
  const rows = usePendingWeighStore(s => s.rows);
  const [open, setOpen] = useState(false);
  const today = useJstToday();
  const { waiting, older } = pendingCounts(rows, today);
  const label = older > 0 ? t('secondWeigh.chipOlder', { n: waiting, m: older }) : t('secondWeigh.chip', { n: waiting });
  return (<>
    <button
      type="button"
      data-testid="pending-weigh-chip"
      data-waiting={waiting}
      onClick={() => setOpen(true)}
      title={t('secondWeigh.chip.title')}
      // 0 件でも消さない（大王 2026-12-05 草稿 v1「关了以后去哪里找」: 入口が見えないと探せない）。0 件は灰色・同じ寸法（裁定 111）
      className={`h-10 w-[13.5rem] shrink-0 truncate whitespace-nowrap rounded-full border px-3 text-[13px] font-bold tabular-nums ${waiting === 0
        ? 'border-line bg-transparent text-content-tertiary hover:bg-surface-hover'
        : 'border-amber-500 bg-amber-50 text-amber-900 hover:bg-amber-100 dark:border-amber-300 dark:bg-amber-950 dark:text-amber-100 dark:hover:bg-amber-900'}`}
    >
      {label}
    </button>
    <PendingWeighDialog open={open} onClose={() => setOpen(false)} />
  </>);
}

interface DialogProps {
  open: boolean;
  onClose: () => void;
}

/** 全員の待ちの一覧（日・車号・車両の詳細・時刻・行・金額・作った人・状態・開く・取りやめ） */
export function PendingWeighDialog({ open, onClose }: DialogProps) {
  const { t } = useI18n();
  const rows = usePendingWeighStore(s => s.rows);
  const refresh = usePendingWeighStore(s => s.refresh);
  const localDraftIds = useSlipTabStore(s => s.tabs.filter(x => !x.draftMoved).map(x => x.serverDraftId).join(','));
  const [busyId, setBusyId] = useState<number | null>(null);
  const [confirm, setConfirm] = useState<SlipDraft | null>(null);

  useEffect(() => { if (open) void refresh(); }, [open, refresh]);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && isTopLayer(LAYER)) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  useLayer(LAYER, open);

  if (!open) return null;
  const openHere = new Set(localDraftIds.split(',').filter(Boolean).map(Number));

  const handleOpen = async (row: SlipDraft) => {
    setBusyId(row.id);
    const res = await takePendingDraft(row);
    setBusyId(null);
    if (res.ok) onClose();
    else toast.error(res.error);
  };
  const handleCancel = async (row: SlipDraft) => {
    setBusyId(row.id);
    const res = await cancelPendingDraft(row.id);
    setBusyId(null);
    setConfirm(null);
    if (res.ok) toast.success(t('secondWeigh.list.cancelled'));
    else toast.error(res.error);
  };

  return (<>
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 pt-20">
      <button type="button" tabIndex={-1} aria-hidden="true" onClick={onClose} className="absolute inset-0 cursor-default bg-black/40" />
      <div role="dialog" aria-modal="true" aria-labelledby="pending-weigh-title" data-testid="pending-weigh-dialog"
        className="relative w-full max-w-5xl overflow-hidden rounded-xl border border-line bg-surface-card shadow-2xl">
        <div className="flex items-center justify-between border-b border-line px-5 py-3.5">
          <h2 id="pending-weigh-title" className="text-base font-bold text-content">{t('secondWeigh.list.title')}</h2>
          <button type="button" onClick={onClose} className="rounded-lg px-3 py-1.5 text-sm text-content-secondary hover:bg-surface-hover">
            {t('secondWeigh.list.close')}
          </button>
        </div>
        <div className="max-h-[60vh] overflow-auto">
          {rows.length === 0 ? (
            <div className="px-5 py-10 text-center text-sm text-content-secondary">{t('secondWeigh.list.empty')}</div>
          ) : (
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-surface-card text-left text-[12px] text-content-tertiary">
                <tr>
                  <th className="px-3 py-2">{t('secondWeigh.list.date')}</th>
                  <th className="px-3 py-2">{t('secondWeigh.list.plate')}</th>
                  <th className="px-3 py-2">{t('secondWeigh.list.customer')}</th>
                  <th className="px-3 py-2">{t('secondWeigh.list.plateDetail')}</th>
                  <th className="px-3 py-2 text-right">{t('secondWeigh.list.visits')}</th>
                  <th className="px-3 py-2">{t('secondWeigh.list.firstAt')}</th>
                  <th className="px-3 py-2 text-right">{t('secondWeigh.list.rows')}</th>
                  <th className="px-3 py-2 text-right">{t('secondWeigh.list.amount')}</th>
                  <th className="px-3 py-2">{t('secondWeigh.list.by')}</th>
                  <th className="px-3 py-2" />
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {rows.map(r => (
                  <tr key={r.id} data-testid="pending-weigh-row" className="hover:bg-surface-hover">
                    <td className="px-3 py-2 tabular-nums">{monthDay(r.pendingAt)}</td>
                    <td className="px-3 py-2 font-mono text-base font-bold tabular-nums">{r.plateNo || t('ui.common.noPlateNo')}</td>
                    <td className="px-3 py-2 font-semibold">{r.customerName || <span className="font-normal text-content-tertiary">{t('secondWeigh.list.noCustomer')}</span>}</td>
                    <td className="px-3 py-2 text-content-secondary">{r.plateDetail ?? ''}</td>
                    <td className="px-3 py-2 text-right tabular-nums" data-testid="pending-weigh-visits">{t('secondWeigh.list.visitsValue', { n: visitsSoFar(r) })}</td>
                    <td className="px-3 py-2 tabular-nums">{hhmm(r.pendingAt)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.itemCount}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{r.totalAmount != null ? `¥${r.totalAmount.toLocaleString()}` : ''}</td>
                    <td className="px-3 py-2">{r.pendingByName ?? ''}</td>
                    <td className="px-3 py-2 text-[12px]">
                      {openHere.has(r.id) ? t('secondWeigh.notice.openHere')
                        : !isWaiting(r) ? t('secondWeigh.list.inUse', { name: r.resumedByName ?? r.holderName ?? '' })
                        : t('secondWeigh.button', { n: r.pendingRound ?? 2 })}
                    </td>
                    <td className="whitespace-nowrap px-3 py-2 text-right">
                      <button type="button" disabled={busyId === r.id} onClick={() => { void handleOpen(r); }}
                        className="rounded-lg bg-[#0071e3] px-3 py-1.5 text-[13px] font-bold text-white hover:bg-[#0062c4] disabled:opacity-50">
                        {t('secondWeigh.list.open')}
                      </button>
                      <button type="button" disabled={busyId === r.id} onClick={() => setConfirm(r)}
                        className="ml-2 rounded-lg border border-line px-3 py-1.5 text-[13px] text-content-secondary hover:bg-surface-hover disabled:opacity-50">
                        {t('secondWeigh.list.cancel')}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
    <ConfirmDialog
      open={confirm != null}
      title={t('secondWeigh.list.cancel')}
      message={confirm ? t('secondWeigh.list.cancelConfirm', { plate: confirm.plateNo || t('ui.common.noPlateNo') }) : ''}
      variant="error"
      confirmText={t('secondWeigh.list.cancelYes')}
      cancelText={t('secondWeigh.list.cancelNo')}
      busy={confirm != null && busyId === confirm.id}
      onCancel={() => setConfirm(null)}
      onConfirm={() => { if (confirm) void handleCancel(confirm); }}
    />
  </>);
}

/** 引数を取らない札なので memo で包む —— タブバーが打鍵ごとに描き直されても札は描き直さない（性能体検） */
export default memo(PendingWeighChip);
