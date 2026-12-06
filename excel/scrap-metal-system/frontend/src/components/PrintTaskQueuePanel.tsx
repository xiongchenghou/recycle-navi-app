import { useState, useEffect, useCallback } from 'react';
import { toast } from 'sonner';
import type { PrintTask } from '../types';
import { printTaskApi } from '../api/printTasks';
import { slipApi } from '../api/slips';
import { getApiErrorMessage } from '../api/client';
import { printSlip } from '../utils/printPdf';
import { Skeleton } from './ui';
import { useI18n } from '../i18n/useI18n';
import { handleCounterIdentityPending } from '../utils/counterPendingIdentity';
import LoadFailedPanel from './ui/LoadFailedPanel';
import StaleNotice from './ui/StaleNotice';

interface Props {
  /** ボードの 30 秒ポーリングに同期して再読込するためのシグナル */
  refreshSignal: number;
  /** 補打/クローズ後に親の件数バッジを更新する */
  onChanged?: () => void;
}

/** 補打キュー: 印刷失敗タスクの一覧（古い順）+ 補打 / 手動クローズ */
export default function PrintTaskQueuePanel({ refreshSignal, onChanged }: Props) {
  const { t } = useI18n();
  const [tasks, setTasks] = useState<PrintTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [lastOk, setLastOk] = useState<Date | null>(null);
  const [printingId, setPrintingId] = useState<number | null>(null);
  /** 補打印刷後の成功/失敗確認対象 */
  const [confirmTask, setConfirmTask] = useState<PrintTask | null>(null);
  /** 手動クローズ対象 + 理由 */
  const [closeTask, setCloseTask] = useState<PrintTask | null>(null);
  const [closeReason, setCloseReason] = useState('');
  const [closing, setClosing] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await printTaskApi.listFailed();
      setTasks(res.data);
      setLoadFailed(false);
      setLastOk(new Date());
    } catch {
      // 読めないのを「失敗なし」と見せない。今の行は残す
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, refreshSignal]);

  // ── 補打: スナップショットから再印刷 → 成功/失敗確認 ──
  const handleReprint = useCallback(async (task: PrintTask) => {
    if (printingId !== null) return;
    setPrintingId(task.id);
    try {
      await printSlip(task.slipId, { reprint: true });
      setConfirmTask(task);
    } catch (err) {
      // 待認の受付（P0 A）は開単の画面で決める案内（共通の handleCounterIdentityPending）
      const pending = handleCounterIdentityPending(err);
      toast.error(pending ? t(pending) : getApiErrorMessage(err, t('printQueue.error.pdf', { no: task.slipNo })));
    } finally {
      setPrintingId(null);
    }
  }, [printingId, t]);

  const handleReprintResult = useCallback(async (task: PrintTask, result: 'SUCCESS' | 'FAILED') => {
    setConfirmTask(null);
    try {
      await slipApi.printResult(task.slipId, { result, printType: 'REPRINT' });
      if (result === 'SUCCESS') {
        toast.success(t('printQueue.toast.completed', { no: task.slipNo }));
      } else {
        toast.info(t('printQueue.toast.failedRecorded', { no: task.slipNo }));
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('printQueue.error.result')));
    }
    await load();
    onChanged?.();
  }, [load, onChanged, t]);

  // ── 手動クローズ（理由必須） ──
  const handleClose = useCallback(async () => {
    if (!closeTask || !closeReason.trim() || closing) return;
    setClosing(true);
    try {
      await printTaskApi.close(closeTask.id, closeReason.trim());
      toast.success(t('printQueue.toast.closed', { no: closeTask.slipNo }));
      setCloseTask(null);
      setCloseReason('');
      await load();
      onChanged?.();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('printQueue.error.close')));
    } finally {
      setClosing(false);
    }
  }, [closeTask, closeReason, closing, load, onChanged, t]);

  if (loading) {
    return (
      <div className="p-4 space-y-2">
        {[1, 2, 3].map(i => <Skeleton key={i} className="h-10 rounded-lg" />)}
      </div>
    );
  }

  if (tasks.length === 0 && loadFailed) {
    return <LoadFailedPanel testId="print-queue-load-failed" onRetry={() => { void load(); }} />;
  }

  if (tasks.length === 0) {
    return (
      <div className="py-8 text-center">
        <p className="text-sm text-content-secondary">{t('printQueue.empty')}</p>
      </div>
    );
  }

  return (
    <>
      <StaleNotice show={loadFailed} at={lastOk} onRetry={() => { void load(); }} testId="print-queue-stale" />
      <div className="overflow-x-auto">
        <table className="w-full text-sm min-w-[640px]">
          <thead>
            <tr className="bg-surface-alt border-b border-line">
              <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('printQueue.column.order')}</th>
              <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('printQueue.column.reason')}</th>
              <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('printQueue.column.operator')}</th>
              <th className="px-3 py-2 text-left text-xs font-semibold text-content-secondary">{t('printQueue.column.createdAt')}</th>
              <th className="px-3 py-2 text-center text-xs font-semibold text-content-secondary">{t('printQueue.column.actions')}</th>
            </tr>
          </thead>
          <tbody>
            {tasks.map(task => (
              <tr key={task.id} className="border-b border-line last:border-b-0">
                <td className="px-3 py-2 font-mono text-content">JW-{task.slipNo}</td>
                <td className="px-3 py-2 text-xs text-content-secondary max-w-[220px] truncate" title={task.failureReason || undefined}>
                  {task.failureReason || '-'}
                </td>
                <td className="px-3 py-2 text-xs text-content-secondary">{task.operatorName}</td>
                <td className="px-3 py-2 text-xs text-content-secondary whitespace-nowrap">{task.createdAt}</td>
                <td className="px-3 py-2">
                  <div className="flex items-center justify-center gap-2">
                    <button
                      onClick={() => handleReprint(task)}
                      disabled={printingId !== null}
                      className="px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-semibold bg-blue-600 hover:bg-blue-700 text-white transition-colors disabled:opacity-50"
                    >
                      {printingId === task.id ? t('printQueue.printing') : t('printQueue.reprint')}
                    </button>
                    <button
                      onClick={() => { setCloseTask(task); setCloseReason(''); }}
                      className="px-3 py-1.5 min-h-[36px] rounded-lg text-xs font-medium border border-line text-content-secondary hover:bg-surface-hover transition-colors"
                    >
                      {t('printQueue.close')}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* ── 補打結果確認ダイアログ ── */}
      {confirmTask && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('printQueue.resultDialog.aria')}
            className="bg-surface-card rounded-2xl shadow-2xl p-6 w-[360px] text-center"
          >
            <div className="text-4xl mb-3">🖨️</div>
            <h3 className="text-lg font-bold text-content mb-2">
              {t('printQueue.resultDialog.prompt', { no: confirmTask.slipNo })}
            </h3>
            <div className="flex gap-3 mt-4">
              <button
                onClick={() => handleReprintResult(confirmTask, 'FAILED')}
                className="flex-1 px-4 py-2.5 min-h-[44px] bg-orange-500 hover:bg-orange-600 text-white rounded-xl text-sm font-bold transition-colors"
              >
                {t('printQueue.resultDialog.failed')}
              </button>
              <button
                onClick={() => handleReprintResult(confirmTask, 'SUCCESS')}
                className="flex-1 px-4 py-2.5 min-h-[44px] bg-green-600 hover:bg-green-700 text-white rounded-xl text-sm font-bold transition-colors"
              >
                {t('printQueue.resultDialog.success')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── クローズ理由ダイアログ ── */}
      {closeTask && (
        <div
          role="presentation"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
          onClick={e => { if (e.target === e.currentTarget) setCloseTask(null); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t('printQueue.closeDialog.aria')}
            className="bg-surface-card rounded-2xl shadow-2xl p-6 w-full max-w-md mx-4"
          >
            <h3 className="text-lg font-bold text-content mb-2">{t('printQueue.closeDialog.title')}</h3>
            <p className="text-sm text-content-secondary mb-3">
              {t('printQueue.closeDialog.prompt', { no: closeTask.slipNo })}
            </p>
            <textarea
              value={closeReason}
              onChange={e => setCloseReason(e.target.value)}
              rows={3}
              className="w-full border border-line rounded-lg px-3 py-2 text-sm bg-surface-input text-content focus:ring-2 focus:ring-blue-500 outline-none"
              placeholder={t('printQueue.closeDialog.placeholder')}
              aria-label={t('printQueue.closeDialog.reasonAria')}
            />
            <div className="flex justify-end gap-3 mt-4">
              <button
                onClick={() => setCloseTask(null)}
                className="px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-medium text-content bg-surface-alt border border-line hover:bg-surface-hover transition-colors"
              >
                {t('printQueue.cancel')}
              </button>
              <button
                onClick={handleClose}
                disabled={!closeReason.trim() || closing}
                className="px-4 py-2.5 min-h-[44px] rounded-xl text-sm font-semibold bg-red-600 hover:bg-red-700 text-white transition-colors disabled:opacity-50"
              >
                {closing ? t('printQueue.processing') : t('printQueue.close')}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
