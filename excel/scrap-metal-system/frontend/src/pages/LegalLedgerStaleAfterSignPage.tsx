import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import PageHeader from '../components/PageHeader';
import { DateField } from '../components/ui';
import { legalLedgerApi, type StaleAfterSign } from '../api/legalLedger';
import { getApiErrorMessage } from '../api/client';
import { useConfirm } from '../hooks/useConfirm';
import { useI18n } from '../i18n/useI18n';
import {
  canRefreshStale, formatAttachedAt, isStaleListTruncated, staleRefreshOutcome, staleRows,
  STALE_AFTER_SIGN_DEFAULT_FROM,
} from '../utils/legalLedgerStaleAfterSign';

/**
 * 署名後の台帳補い（ADMIN だけ・三層とも。大王 2026-11-14「做小画面，管理员自己点」）。
 *
 * <p>署名を伝票に結んだ直後の台帳の書き直しが落ちた行を数え、管理者が確かめてから書き直す。
 * 一覧は伝票番号と結んだ時刻だけ（客の資料は後端が返さない）。AI はこの釦を押さない。</p>
 *
 * <p>🔴 裁定 111: 結果の一言・一覧は最初から枠を取っておき、その場で差し替える（下を押し下げない）。</p>
 */
export default function LegalLedgerStaleAfterSignPage() {
  const { t } = useI18n();
  const { ask, dialog } = useConfirm();
  const [from, setFrom] = useState(STALE_AFTER_SIGN_DEFAULT_FROM);
  /** 日付の欄に読めない字があるとき、欄は直前の有効値を持ち続ける。その間は書き直させない */
  const [fromError, setFromError] = useState('');
  const [result, setResult] = useState<StaleAfterSign | null>(null);
  /** result を数えた起点。画面の起点と違えば書き直させない */
  const [countedFrom, setCountedFrom] = useState<string | null>(null);
  const [counting, setCounting] = useState(false);
  const [writing, setWriting] = useState(false);
  const [failed, setFailed] = useState(false);
  const seq = useRef(0);

  const count = useCallback(async (day: string) => {
    const mine = ++seq.current;
    setCounting(true);
    setFailed(false);
    try {
      const { data } = await legalLedgerApi.staleAfterSign(day);
      if (mine === seq.current) { setResult(data); setCountedFrom(day); }
    } catch (e) {
      if (mine === seq.current) { setResult(null); setCountedFrom(null); setFailed(true); }
      toast.error(getApiErrorMessage(e));
    } finally {
      if (mine === seq.current) setCounting(false);
    }
  }, []);

  useEffect(() => { void count(STALE_AFTER_SIGN_DEFAULT_FROM); }, [count]);

  /** 日付の欄を消したら、前の数を捨てて書き直させない（遅れて返る数えも捨てる） */
  const clearFrom = () => {
    seq.current++;
    setFrom('');
    setResult(null);
    setCountedFrom(null);
    setCounting(false);
    setFailed(false);
  };

  const refresh = async () => {
    if (fromError) return;
    if (!result || !countedFrom || !canRefreshStale(result, counting || writing, from, countedFrom)) return;
    const day = countedFrom;
    const ok = await ask({
      variant: 'warning',
      title: t('legalLedger.stale.confirmTitle', { count: String(result.count) }),
      message: t('legalLedger.stale.confirmBody'),
      cancelText: t('ui.confirm.stop'),
      confirmText: t('legalLedger.stale.confirmOk', { count: String(result.count) }),
    });
    if (!ok) return;
    const mine = ++seq.current;  // 書いている間に返ってきた数え直しの返事で上書きさせない（逆も）
    setWriting(true);
    try {
      const { data } = await legalLedgerApi.refreshStaleAfterSign(day);
      if (mine === seq.current) { setResult(data); setCountedFrom(day); }
    } catch (e) {
      toast.error(getApiErrorMessage(e));
    } finally {
      setWriting(false);
    }
  };

  const rows = staleRows(result);
  const busy = counting || writing;
  const status = statusLine();

  function statusLine(): { text: string; tone: 'muted' | 'ok' | 'warn' } {
    if (writing) return { text: t('legalLedger.stale.writing'), tone: 'muted' };
    if (counting) return { text: t('legalLedger.stale.counting'), tone: 'muted' };
    if (!from || !!fromError) return { text: t('legalLedger.stale.pickFrom'), tone: 'warn' };
    if (failed || !result) return { text: t('legalLedger.stale.failed'), tone: 'warn' };
    const more = isStaleListTruncated(result) ? t('legalLedger.stale.truncated', { shown: String(rows.length) }) : '';
    if (result.applied) {
      const o = staleRefreshOutcome(result);
      return o.kind === 'allDone'
        ? { text: t('legalLedger.stale.done', { rewritten: String(o.rewritten) }), tone: 'ok' }
        : { text: t('legalLedger.stale.partial', { rewritten: String(o.rewritten), remaining: String(o.remaining) }) + more, tone: 'warn' };
    }
    if (result.count === 0) return { text: t('legalLedger.stale.none'), tone: 'ok' };
    return { text: t('legalLedger.stale.found', { count: String(result.count) }) + more, tone: 'warn' };
  }

  return (
    <div className="system-page" data-system-page="LegalLedgerStaleAfterSignPage">
      {dialog}
      <PageHeader title={t('legalLedger.stale.title')} subtitle={t('legalLedger.stale.subtitle')} />

      <div className="px-4 pb-4 md:px-6 md:pb-6 space-y-4">
        <section className="rounded-xl border border-line bg-surface-card px-4 py-4">
          <p className="text-sm text-content">{t('legalLedger.stale.lead')}</p>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <span className="text-xs text-content-secondary">{t('legalLedger.stale.from')}</span>
              <DateField value={from} className="h-10 max-md:h-auto" ariaLabel={t('legalLedger.stale.from')}
                disabled={writing} onErrorChange={setFromError}
                onChange={(v) => { if (v) { setFrom(v); void count(v); } else { clearFrom(); } }} />
            </div>
            <button
              type="button" onClick={() => void count(from)} disabled={busy || !from || !!fromError}
              data-testid="legal-ledger-stale-recount"
              className="system-action max-md:min-h-touch min-h-10 rounded-lg border border-line bg-surface-card px-3 text-xs font-semibold text-content hover:bg-surface-hover disabled:opacity-40"
            >
              {t('legalLedger.stale.recount')}
            </button>
            <button
              type="button" onClick={() => void refresh()} disabled={!!fromError || !canRefreshStale(result, busy, from, countedFrom)}
              data-testid="legal-ledger-stale-refresh"
              className="system-action max-md:min-h-touch min-h-10 rounded-lg bg-blue-600 px-4 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-40"
            >
              {t('legalLedger.stale.refresh')}
            </button>
          </div>
          {/* 結果の一言は最初から 1 行ぶんの枠を取る（裁定 111） */}
          <p
            data-testid="legal-ledger-stale-status" aria-live="polite"
            className={`mt-3 min-h-[1.5rem] text-sm ${
              status.tone === 'ok' ? 'text-emerald-700 dark:text-emerald-400'
                : status.tone === 'warn' ? 'font-semibold text-content' : 'text-content-secondary'}`}
          >
            {status.text}
          </p>
        </section>

        <section aria-labelledby="stale-list-h" className="rounded-xl border border-line bg-surface-card px-4 py-4">
          <h2 id="stale-list-h" className="text-sm font-semibold text-content">{t('legalLedger.stale.listHeading')}</h2>
          <div className="mt-2 min-h-[8rem]">
            {rows.length === 0 ? (
              <p className="py-6 text-sm text-content-secondary">{t('legalLedger.stale.listEmpty')}</p>
            ) : (
              <table className="w-full max-w-xl text-sm" data-testid="legal-ledger-stale-table">
                <thead>
                  <tr className="border-b border-line text-left text-xs text-content-secondary">
                    <th className="py-2 pr-4 font-medium">{t('legalLedger.stale.colSlipNo')}</th>
                    <th className="py-2 font-medium">{t('legalLedger.stale.colAttachedAt')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.slipNo} className="border-b border-line/60">
                      <td className="py-2 pr-4 tabular-nums text-content">{r.slipNo}</td>
                      <td className="py-2 tabular-nums text-content">{formatAttachedAt(r.attachedAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
