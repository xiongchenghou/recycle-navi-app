import { useCallback, useEffect, useState } from 'react';
import { customerDormancyApi, type DormancyBatch, type DormancyExecuteResult, type DormancyPlan, type DormancyRestoreResult } from '../../api/customerDormancy';
import { getApiErrorMessage } from '../../api/client';
import { Alert, Button, Skeleton } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { yen } from '../../utils/cashDaily';
import FloatingNotice from '../ui/FloatingNotice';

type Pending = { kind: 'execute' } | { kind: 'restore'; batch: DormancyBatch } | null;

const when = (iso: string | null | undefined) => (iso ? iso.replace('T', ' ').slice(0, 16) : '—');

/**
 * 老客の休眠（V149・大王 2026-10-13）の管理員パネル。件数は実行時刻の口径で現算した値（下見）で、押すと先に控え表を作り
 * 行数を照合してから休眠にする。戻しは批次ごとに一括（まだ休眠のものだけ）。確認は画面内のパネル（ブラウザの確認框は使わない）。
 */
export default function DormancyPanel() {
  const { t } = useI18n();
  const [plan, setPlan] = useState<DormancyPlan | null>(null);
  const [batches, setBatches] = useState<DormancyBatch[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [pending, setPending] = useState<Pending>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ execute?: DormancyExecuteResult; restore?: DormancyRestoreResult } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [p, b] = await Promise.all([customerDormancyApi.plan(), customerDormancyApi.batches()]);
      setPlan(p.data);
      setBatches(b.data);
    } catch (e) {
      setError(getApiErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const run = async () => {
    if (!pending) return;
    setBusy(true);
    setError(null);
    try {
      if (pending.kind === 'execute') setDone({ execute: (await customerDormancyApi.execute()).data });
      else setDone({ restore: (await customerDormancyApi.restore(pending.batch.id)).data });
      setPending(null);
      await load();
    } catch (e) {
      setError(getApiErrorMessage(e));
      setPending(null);
    } finally {
      setBusy(false);
    }
  };

  if (loading && !plan) return <Skeleton className="h-28" />;

  return (
    <section className="system-panel bg-surface-card p-4 flex flex-col gap-3 mb-4" data-testid="dormancy-panel" aria-label={t('dormancy.title')}>
      <header className="flex flex-wrap items-baseline gap-2">
        <h2 className="text-base font-bold">{t('dormancy.title')}</h2>
        <span className="system-caption text-content-tertiary">{t('dormancy.admin')}</span>
        <span className="flex-1" />
        <Button variant="secondary" size="sm" onClick={() => void load()} disabled={loading || busy}>{t('dormancy.recheck')}</Button>
      </header>
      <FloatingNotice>{error && <Alert data-no-jump="float" variant="error" data-testid="dormancy-error">{error}</Alert>}</FloatingNotice>
      <FloatingNotice>{done?.execute && <Alert data-no-jump="float" variant="info" data-testid="dormancy-done">{t('dormancy.done.execute', { count: done.execute.dormantCount, id: done.execute.batchId })}</Alert>}</FloatingNotice>
      <FloatingNotice>{done?.restore && <Alert data-no-jump="float" variant="info" data-testid="dormancy-done">{t('dormancy.done.restore', { count: done.restore.restored, id: done.restore.batchId })}</Alert>}</FloatingNotice>

      {plan && (
        <>
          <p className="text-sm">
            <b className="text-2xl tabular-nums mr-2" data-testid="dormancy-eligible">{plan.eligible.toLocaleString('ja-JP')}</b>
            {t('dormancy.eligible', { cutoff: plan.cutoff })}
          </p>
          <p className="system-caption text-content-tertiary">{t('dormancy.rule')}</p>

          {plan.outstandingReview.length > 0 && (
            <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3" data-testid="dormancy-review">
              <b className="text-sm">{t('dormancy.review.title', { count: plan.outstandingReview.length })}</b>
              <table className="mt-1 w-full text-sm tabular-nums">
                <tbody>
                  {plan.outstandingReview.map((c) => (
                    <tr key={c.id} className="border-t border-line">
                      <td className="py-1 pr-2">#{c.id} {c.name}</td>
                      <td className="py-1 pr-2 text-content-secondary">{c.plateNo ?? ''}</td>
                      <td className="py-1 pr-2">{c.payableRemaining && c.payableRemaining > 0 ? t('dormancy.review.payable', { amount: yen(c.payableRemaining) }) : ''}{c.defaultPaymentMethod === 'MONTHLY' ? t('dormancy.review.monthly') : ''}</td>
                      <td className="py-1 text-content-secondary">{t('dormancy.review.last', { date: c.lastActivity ?? '—', count: c.transactions })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {pending ? (
            <div role="alertdialog" aria-label={t('dormancy.confirm.title')} className="rounded-lg border-2 border-blue-600 p-3 flex flex-col gap-2" data-testid="dormancy-confirm">
              <b>{pending.kind === 'execute'
                ? t('dormancy.confirm.execute', { count: plan.eligible })
                : t('dormancy.confirm.restore', { count: pending.batch.stillDormant, id: pending.batch.id })}</b>
              <span className="system-caption text-content-tertiary">{pending.kind === 'execute' ? t('dormancy.confirm.executeNote') : t('dormancy.confirm.restoreNote')}</span>
              <div className="flex gap-2">
                <Button onClick={() => void run()} disabled={busy} data-testid="dormancy-confirm-go">{busy ? t('dormancy.working') : t('dormancy.confirm.go')}</Button>
                <Button variant="secondary" onClick={() => setPending(null)} disabled={busy}>{t('ui.common.cancel')}</Button>
              </div>
            </div>
          ) : (
            <div>
              <Button onClick={() => setPending({ kind: 'execute' })} disabled={plan.eligible === 0 || busy} data-testid="dormancy-execute">
                {t('dormancy.execute', { count: plan.eligible })}
              </Button>
            </div>
          )}
        </>
      )}

      <div>
        <b className="text-sm">{t('dormancy.batches')}</b>
        {batches.length === 0 ? <p className="system-caption text-content-tertiary mt-1">{t('dormancy.batches.none')}</p> : (
          <table className="mt-1 w-full text-sm tabular-nums" data-testid="dormancy-batches">
            <tbody>
              {batches.map((b) => (
                <tr key={b.id} className="border-t border-line">
                  <td className="py-1 pr-2">#{b.id} {when(b.createdAt)} {b.createdBy ?? ''}</td>
                  <td className="py-1 pr-2">{t('dormancy.batch.count', { count: b.customerCount })}</td>
                  <td className="py-1 pr-2 text-content-secondary">{t('dormancy.batch.still', { count: b.stillDormant })}</td>
                  <td className="py-1 text-right">
                    {b.restoredAt
                      ? <span className="system-caption text-content-tertiary">{t('dormancy.batch.restored', { at: when(b.restoredAt) })}</span>
                      : <Button variant="secondary" size="sm" onClick={() => setPending({ kind: 'restore', batch: b })} disabled={busy} data-testid={`dormancy-restore-${b.id}`}>{t('dormancy.restore')}</Button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
}
