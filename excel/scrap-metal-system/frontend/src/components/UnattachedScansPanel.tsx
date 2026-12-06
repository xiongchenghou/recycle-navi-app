import axios from 'axios';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { unattachedScansApi, type UnattachedScan } from '../api/unattachedScans';
import { getApiErrorMessage } from '../api/client';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n/types';

/** "2026-10-12T15:10:03" → "10/12 15:10"（後端は JST の LocalDateTime を返す） */
export function formatReceivedAt(s: string | null | undefined): string {
  const m = /^\d{4}-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(s ?? '');
  return m ? `${Number(m[1])}/${Number(m[2])} ${m[3]}:${m[4]}` : '—';
}

const REASON_STYLE: Record<UnattachedScan['reason'], string> = {
  SURNAME_ONLY: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  SAME_NAME: 'bg-amber-500/15 text-amber-700 dark:text-amber-300',
  NAME_DIFFERS: 'bg-red-500/10 text-red-600 dark:text-red-400',
  DUPLICATE_NAME: 'bg-surface-hover text-content-secondary',
};

/**
 * データ健康ページ「証明書が顧客に紐付いていない受付」（大王 2026-10-12 問答卡「照这个做」・草図 W2Q6dqoNbqTDqR85RchtT8）。
 * 受付で証件を読んだのに客の档案へ挂かっていない＝次回また読ませる受付を、当日ここで見つけて片付ける。開単は止めない。
 */
export default function UnattachedScansPanel() {
  const { t } = useI18n();
  const [rows, setRows] = useState<UnattachedScan[] | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [busy, setBusy] = useState<number | null>(null);

  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);
  const loaded = useRef(false);

  useEffect(() => {
    let alive = true;
    unattachedScansApi.list()
      .then((res) => { if (alive) { loaded.current = true; setRows(res.data ?? []); setUnavailable(false); } })
      // 後端が未配布（404）でもページ全体は壊さない。この欄だけ「まだ使えません」。
      // 取り直しの一時的な失敗（断網・5xx）では、表示中の一覧を消さない（次に画面へ戻った時にまた取る）
      .catch(() => { if (alive && !loaded.current) setUnavailable(true); });
    return () => { alive = false; };
  }, [reloadKey]);

  // 開きっぱなしの画面へ戻ってきたら取り直す。客が後日また来て証件が挂かると行は後端で消えるのに、
  // 画面は開いた時の一覧のままだった（2026-10-13 の行が 10-18 まで残り、押すと赤字になった）
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') reload(); };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [reload]);

  const act = useCallback(async (row: UnattachedScan, kind: 'attach' | 'dismiss') => {
    setBusy(row.intakeId);
    try {
      if (kind === 'attach') await unattachedScansApi.attach(row.intakeId);
      else await unattachedScansApi.dismiss(row.intakeId);
      setRows((prev) => (prev ?? []).filter((r) => r.intakeId !== row.intakeId));
      toast.success(t(kind === 'attach' ? 'syncHealth.unattached.attached' : 'syncHealth.unattached.dismissed',
        { name: row.masterName ?? '' }));
    } catch (err) {
      // 別の画面か後日の来店で先に片付いていた：失敗ではない。行を外して一覧を取り直す
      if (axios.isAxiosError(err) && (err.response?.data as { code?: string } | undefined)?.code === 'UNATTACHED_SCAN_GONE') {
        setRows((prev) => (prev ?? []).filter((r) => r.intakeId !== row.intakeId));
        toast.info(t('syncHealth.unattached.gone'));
        reload();
      } else {
        toast.error(getApiErrorMessage(err, t('syncHealth.unattached.failed')));
      }
    } finally {
      setBusy(null);
    }
  }, [t, reload]);

  return (
    <section data-testid="unattached-scans" className={`bg-surface-card rounded-xl shadow-sm border p-4 flex flex-col gap-3 ${rows && rows.length > 0 ? 'border-amber-500/40' : 'border-line'}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="text-sm font-bold text-content">{t('syncHealth.unattached.title')}</h3>
        {rows && (
          <span className={`text-xs font-bold tabular-nums px-2 rounded-full ${rows.length > 0 ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'}`}>
            {t('syncHealth.unattached.count', { count: rows.length })}
          </span>
        )}
        <span className="text-xs text-content-tertiary">{t('syncHealth.unattached.note')}</span>
      </div>
      {unavailable ? (
        <p className="text-xs text-content-tertiary">{t('syncHealth.unattached.unavailable')}</p>
      ) : rows === null ? null : rows.length === 0 ? (
        <p className="text-xs text-content-tertiary">{t('syncHealth.unattached.none')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="text-left text-2xs text-content-tertiary">
                <th className="py-1.5 pr-3 font-semibold">{t('syncHealth.unattached.col.at')}</th>
                <th className="py-1.5 pr-3 font-semibold">{t('syncHealth.unattached.col.slip')}</th>
                <th className="py-1.5 pr-3 font-semibold">{t('syncHealth.unattached.col.names')}</th>
                <th className="py-1.5 pr-3 font-semibold">{t('syncHealth.unattached.col.reason')}</th>
                <th className="py-1.5 font-semibold">{t('syncHealth.unattached.col.action')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.intakeId} data-testid="unattached-row" className="border-t border-line align-middle">
                  <td className="py-2 pr-3 tabular-nums whitespace-nowrap">{formatReceivedAt(r.receivedAt)}</td>
                  <td className="py-2 pr-3 tabular-nums">{r.slipNos ? r.slipNos.split(',').map((n) => `No.${n}`).join(' ') : '—'}</td>
                  <td className="py-2 pr-3">
                    <div className="flex flex-col text-xs">
                      <span>{t('syncHealth.unattached.master')} <b className="text-sm">{r.masterName ?? '—'}</b></span>
                      <span>{t('syncHealth.unattached.id')} <b className="text-sm">{r.idName ?? '—'}</b></span>
                    </div>
                  </td>
                  <td className="py-2 pr-3">
                    <span className={`text-xs font-bold px-2 py-0.5 rounded-full whitespace-nowrap ${REASON_STYLE[r.reason] ?? ''}`}>
                      {t(`syncHealth.unattached.reason.${r.reason}` as TranslationKey)}
                    </span>
                  </td>
                  <td className="py-2">
                    <div className="flex flex-wrap gap-1.5">
                      <button type="button" data-testid="unattached-attach" disabled={busy !== null}
                        onClick={() => void act(r, 'attach')}
                        className="text-xs px-2.5 py-1 rounded-md font-bold accent-blue-bg accent-blue disabled:opacity-50">
                        {t('syncHealth.unattached.attach')}
                      </button>
                      <button type="button" data-testid="unattached-dismiss" disabled={busy !== null}
                        onClick={() => void act(r, 'dismiss')}
                        className="text-xs px-2.5 py-1 rounded-md border border-line text-content hover:bg-surface-hover disabled:opacity-50">
                        {t('syncHealth.unattached.dismiss')}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
