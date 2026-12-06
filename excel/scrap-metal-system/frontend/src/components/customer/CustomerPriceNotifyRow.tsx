import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { priceNotifyApi, type PriceNotifyConsent } from '../../api/priceNotify';
import { useI18n } from '../../i18n/useI18n';
import { useLayer } from '../../hooks/useLayer';
import { usePageShortcuts } from '../../hooks/usePageShortcuts';
import { isTopLayer } from '../../utils/layerStack';
import { CUSTOMER_PRICE_NOTIFY_SHORTCUTS } from '../../utils/customerPriceNotifyShortcuts';
import {
  PRICE_NOTIFY_DONE_KEY, PRICE_NOTIFY_STOP_REASONS, priceNotifyHistoryRows, priceNotifyPcAction, priceNotifyPcDetail, priceNotifyPcStatus,
  type PriceNotifyPcAction,
} from '../../utils/priceNotifyPc';
import PageShortcutDialog from '../PageShortcutDialog';

const STOP_LAYER = 'customer-price-notify:stop';
const KEYS_LAYER = 'customer-price-notify:shortcuts';

const DOT: Record<string, string> = { ON: 'bg-green-600', OFF: 'bg-slate-400', REASK: 'bg-[#0071e3]', NONE: 'bg-slate-300' };

/**
 * 顧客詳細の 1 行: 価格のお知らせ（SMS）の同意（裁定 306〔仮番〕第③便）。
 *
 * <p>🔴 店員は ON にできない。押せるのは 受け取り中→止める（理由は任意）／止めている→次回 iPad でもう一度聞く／その取り消し だけ。
 * 誰が・いつは状態の下に、変更の記録は「変更履歴」を押したときだけ下へ開く（利用者が押す展開＝裁定 111 の例外）。
 * 行そのものの高さは読み込み前から同じ（読めなければ灰色の一言・操作を塞がない）。判断は `utils/priceNotifyPc.ts`。</p>
 */
export default function CustomerPriceNotifyRow({ customerId, hostLayerToken }: { customerId: number; hostLayerToken: string }) {
  const { t } = useI18n();
  const [c, setC] = useState<PriceNotifyConsent | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [stopOpen, setStopOpen] = useState(false);
  const [reason, setReason] = useState<string | null>(null);
  const [keysOpen, setKeysOpen] = useState(false);
  useLayer(STOP_LAYER, stopOpen);
  useLayer(KEYS_LAYER, keysOpen);

  useEffect(() => {
    let alive = true;
    priceNotifyApi.get(customerId).then(d => { if (alive) setC(d); }).catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [customerId]);

  const status = priceNotifyPcStatus(c);
  const action = c ? priceNotifyPcAction(status) : null;
  const detail = priceNotifyPcDetail(c);

  const run = useCallback(async (kind: PriceNotifyPcAction, why: string | null) => {
    if (busy) return;
    setBusy(true);
    try {
      const next = kind === 'stop' ? await priceNotifyApi.stop(customerId, why)
        : kind === 'reask' ? await priceNotifyApi.reask(customerId)
          : await priceNotifyApi.cancelReask(customerId);
      setC(next);
      setStopOpen(false);
      toast.success(t(PRICE_NOTIFY_DONE_KEY[kind]));
    } catch (e) {
      toast.error(getApiErrorMessage(e, t('customerDetail.priceNotify.saveFailed')));
    } finally {
      setBusy(false);
    }
  }, [busy, customerId, t]);

  /** 釦（と快捷键）の入口。止めるは理由を聞く小窓を開くだけ */
  const press = useCallback((kind: PriceNotifyPcAction) => {
    if (action !== kind || busy) return;
    if (kind === 'stop') { setReason(null); setStopOpen(true); return; }
    void run(kind, null);
  }, [action, busy, run]);

  // 止める小窓の Escape は小窓だけを閉じる（顧客詳細は閉じない＝層の帳簿で最前面のときだけ）
  useEffect(() => {
    if (!stopOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing && isTopLayer(STOP_LAYER)) { e.preventDefault(); setStopOpen(false); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [stopOpen]);

  const { bindings, save } = usePageShortcuts(CUSTOMER_PRICE_NOTIFY_SHORTCUTS, {
    stop: () => press('stop'),
    reask: () => press('reask'),
    cancelReask: () => press('cancelReask'),
    history: () => setHistoryOpen(v => !v),
  }, { active: () => isTopLayer(hostLayerToken) });

  const rows = priceNotifyHistoryRows(c?.events);
  const actionLabel = action ? t(`customerDetail.priceNotify.${action}`) : null;

  return (
    <div data-testid="customer-price-notify" data-status={status} className="relative rounded-lg border border-line px-3 text-sm">
      <div className="flex min-h-touch items-center justify-between gap-3 max-md:min-h-[4.5rem] max-md:py-2">
        <span className="min-w-0 text-content-secondary">
          <span className="flex items-center gap-1.5 md:truncate">
            {t('customerDetail.priceNotify.label')}{t('common.colon')}
            {c ? (
              <>
                <span aria-hidden className={`inline-block h-2 w-2 shrink-0 rounded-full ${DOT[status]}`} />
                <span className="font-medium text-content" data-testid="customer-price-notify-state">{t(`customerDetail.priceNotify.state.${status}`)}</span>
                {status === 'ON' && c.phoneMasked && <span className="tabular-nums text-content-secondary">{c.phoneMasked}</span>}
              </>
            ) : (
              <span className="text-content-tertiary">{failed ? t('customerDetail.priceNotify.loadFailed') : t('customerDetail.priceNotify.loading')}</span>
            )}
          </span>
          <span className="block truncate text-xs text-content-tertiary" data-testid="customer-price-notify-detail">
            {c ? t(detail.key, { date: detail.date, who: detail.who }) : ' '}
            {status === 'OFF' && c?.stopReason ? ` · ${c.stopReason}` : ''}
          </span>
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          <button type="button" onClick={() => setKeysOpen(true)} data-testid="customer-price-notify-keys"
            className="rounded-md px-2 py-1 text-xs text-content-secondary hover:bg-surface-hover max-md:min-h-touch">
            {t('customerDetail.priceNotify.shortcuts')}
          </button>
          <button type="button" disabled={!c} onClick={() => setHistoryOpen(v => !v)} aria-expanded={historyOpen}
            data-testid="customer-price-notify-history-toggle"
            className="rounded-md border border-line px-2 py-1 text-xs text-content hover:bg-surface-hover disabled:opacity-50 max-md:min-h-touch">
            {historyOpen ? t('customerDetail.priceNotify.historyHide') : t('customerDetail.priceNotify.history')}
          </button>
          {action && (
            <button type="button" disabled={busy} onClick={() => press(action)} data-testid={`customer-price-notify-${action}`}
              className={`rounded-md px-2.5 py-1 text-xs font-medium disabled:opacity-50 max-md:min-h-touch ${action === 'stop'
                ? 'border border-red-300 text-red-700 hover:bg-red-50 dark:text-red-400'
                : 'border border-[#0071e3] text-[#0071e3] hover:bg-blue-50'}`}>
              {actionLabel}
            </button>
          )}
        </span>
      </div>
      {historyOpen && (
        <div className="border-t border-line py-2" data-testid="customer-price-notify-history">
          {rows.length === 0 ? (
            <p className="text-xs text-content-tertiary">{t('customerDetail.priceNotify.historyEmpty')}</p>
          ) : (
            <ul className="space-y-1 text-xs">
              {rows.map((r, i) => (
                <li key={i} className="flex flex-wrap gap-x-2 text-content">
                  <span className="tabular-nums text-content-secondary">{r.at}</span>
                  <span className="font-medium">{t(r.kindKey)}</span>
                  <span className="text-content-secondary">{t(r.sourceKey)}{r.actor ? ` · ${r.actor}` : ''}</span>
                  {r.phoneMasked && <span className="tabular-nums text-content-secondary">{r.phoneMasked}</span>}
                  {(r.reasonKey || r.reason) && <span className="text-content-secondary">{r.reasonKey ? t(r.reasonKey) : r.reason}</span>}
                </li>
              ))}
            </ul>
          )}
          <p className="mt-1 text-[11px] text-content-tertiary">{t('customerDetail.priceNotify.staffCannotOn')}</p>
        </div>
      )}
      {stopOpen && (
        <div role="dialog" aria-label={t('customerDetail.priceNotify.stopTitle')} data-testid="customer-price-notify-stop-pop"
          className="absolute right-2 top-full z-20 mt-1 w-[340px] max-w-[calc(100vw-2rem)] rounded-xl border border-line bg-surface-card p-3 shadow-xl">
          <p className="text-sm font-semibold text-content">{t('customerDetail.priceNotify.stopTitle')}</p>
          <p className="mt-1 text-xs text-content-secondary">{t('customerDetail.priceNotify.stopBody')}</p>
          <p className="mt-2 text-xs text-content-secondary">{t('customerDetail.priceNotify.stopReason')}</p>
          <div className="mt-1 flex flex-wrap gap-1.5" role="radiogroup" aria-label={t('customerDetail.priceNotify.stopReason')}>
            {PRICE_NOTIFY_STOP_REASONS.map(r => {
              const on = reason === r.value;
              return (
                <button key={r.value} type="button" role="radio" aria-checked={on} data-testid={`customer-price-notify-reason-${r.labelKey.split('.').pop()}`}
                  onClick={() => setReason(on ? null : r.value)}
                  className={`rounded-full border px-2.5 py-1 text-xs max-md:min-h-touch ${on ? 'border-[#0071e3] bg-blue-50 text-[#0071e3]' : 'border-line text-content'}`}>
                  {t(r.labelKey)}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex justify-end gap-2">
            <button type="button" onClick={() => setStopOpen(false)} data-testid="customer-price-notify-stop-cancel"
              className="rounded-md border border-line px-3 py-1.5 text-xs text-content max-md:min-h-touch">
              {t('customerDetail.priceNotify.cancel')}
            </button>
            <button type="button" disabled={busy} onClick={() => void run('stop', reason)} data-testid="customer-price-notify-stop-confirm"
              className="rounded-md bg-red-600 px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50 max-md:min-h-touch">
              {t('customerDetail.priceNotify.stopConfirm')}
            </button>
          </div>
        </div>
      )}
      {keysOpen && (
        <PageShortcutDialog spec={CUSTOMER_PRICE_NOTIFY_SHORTCUTS} bindings={bindings} onChange={save} onClose={() => setKeysOpen(false)} />
      )}
    </div>
  );
}
