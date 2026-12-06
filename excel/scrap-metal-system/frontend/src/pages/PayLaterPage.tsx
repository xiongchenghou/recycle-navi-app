import { useCallback, useEffect, useState } from 'react';
import { payLaterApi, type PayLaterRow } from '../api/payLater';
import { getApiErrorMessage } from '../api/client';
import { useI18n } from '../i18n/useI18n';
import { Button } from '../components/ui';
import PageHeader from '../components/PageHeader';
import { toHalfWidthNum } from '../utils/toHalfWidth';
import PayLaterPayDialog, { PayLaterDueChip } from '../components/PayLaterPayDialog';
import { jstToday } from '../utils/transitionalDeduction';
import {
  formatPaidAt, formatPayLaterDate, parseSlipNoInput, payLaterDueState, sortPayLaterRows,
} from '../utils/payLater';
import FloatingNotice from '../components/ui/FloatingNotice';

/**
 * 未払い一覧（後日払い）—— 草稿 ③（大王 2026-09-27 11:1x）。
 *
 * <p>お客様が伝票を持って来たら、伝票No. で探すのがいちばん早い。一覧の行を押しても同じ支払画面が開く。
 * 並びは期限切れ → 今日 → これから。支払済みは別のタブ（直近 60 日）。
 * 権限の門は置かない（出納帳へ記入と同じく全操作員が押せる・押した人を記録）。</p>
 */
export default function PayLaterPage() {
  const { t } = useI18n();
  const [tab, setTab] = useState<'open' | 'paid'>('open');
  const [rows, setRows] = useState<PayLaterRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [queryError, setQueryError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ row?: PayLaterRow; slipNo?: number } | null>(null);
  const today = jstToday();

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await payLaterApi.list(tab);
      setRows(tab === 'open' ? sortPayLaterRows(res.data) : res.data);
    } catch (err) {
      setRows([]);
      setError(getApiErrorMessage(err, t('payLater.loadFailed')));
    }
  }, [tab, t]);

  useEffect(() => { void load(); }, [load]);

  const search = () => {
    const no = parseSlipNoInput(query);
    if (no == null) { setQueryError(t('payLater.search.invalid')); return; }
    setQueryError(null);
    setDialog({ slipNo: no });
  };

  return (
    <div className="system-page" data-system-page="PayLaterPage">
      <PageHeader title={t('payLater.title')} />
      <div className="max-w-5xl space-y-4 px-4 pb-4 md:px-6 md:pb-6">

      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(e) => { e.preventDefault(); search(); }}
      >
        <label className="flex flex-col gap-1 text-sm text-content-secondary">
          {t('payLater.search.label')}
          <input
            value={query}
            onChange={(e) => setQuery(toHalfWidthNum(e.target.value))}
            inputMode="numeric"
            autoFocus
            className="system-field w-44 rounded-lg border border-line bg-surface-input px-3 py-2 text-lg tabular-nums text-content"
            data-testid="pay-later-search"
          />
        </label>
        <Button type="submit" className="min-h-[44px] max-md:min-h-touch">{t('payLater.search.button')}</Button>
        <FloatingNotice>{queryError && <span data-no-jump="float" role="alert" className="block p-3 text-sm accent-red">{queryError}</span>}</FloatingNotice>
      </form>

      <div className="inline-flex overflow-hidden rounded-lg border border-line" role="tablist">
        {(['open', 'paid'] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            onClick={() => setTab(k)}
            className={`px-4 py-1.5 text-sm font-bold max-md:min-h-touch ${tab === k ? 'bg-blue-600 text-white' : 'bg-surface-alt text-content-secondary hover:bg-surface-hover'}`}
          >
            {t(k === 'open' ? 'payLater.tab.open' : 'payLater.tab.paid')}
          </button>
        ))}
      </div>

      <FloatingNotice>{error && <div data-no-jump="float" role="alert" className="rounded-xl border accent-red-border accent-red-bg p-3 text-sm accent-red">{error}</div>}</FloatingNotice>

      {rows && rows.length === 0 && !error && (
        <div className="rounded-xl border border-line bg-surface-card p-8 text-center text-sm text-content-secondary">
          {t(tab === 'open' ? 'payLater.empty.open' : 'payLater.empty.paid')}
        </div>
      )}

      {rows && rows.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-line bg-surface-card">
          <table className="w-full text-sm" data-testid="pay-later-table">
            <thead className="bg-surface-alt text-xs text-content-secondary">
              <tr>
                <th className="px-3 py-2 text-left">{t('payLater.col.slipNo')}</th>
                <th className="px-3 py-2 text-left">{t('payLater.col.customer')}</th>
                <th className="px-3 py-2 text-left">{t('payLater.col.slipDate')}</th>
                <th className="px-3 py-2 text-left">{t('payLater.col.dueDate')}</th>
                <th className="px-3 py-2 text-right">{t('payLater.col.amount')}</th>
                <th className="px-3 py-2 text-left">{t(tab === 'open' ? 'payLater.col.state' : 'payLater.col.paidBy')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const due = r.dueDate ? payLaterDueState(r.dueDate, today) : null;
                return (
                  <tr
                    key={r.payableId}
                    onClick={() => setDialog({ row: r })}
                    className="cursor-pointer border-t border-line hover:bg-surface-hover"
                    data-testid="pay-later-row"
                  >
                    <td className="h-touch px-3 tabular-nums font-bold text-content md:h-auto md:py-2">{r.slipNo}</td>
                    <td className="px-3 text-content md:py-2">{r.customerName || '—'}</td>
                    <td className="px-3 tabular-nums text-content-secondary md:py-2">{r.slipDate ? formatPayLaterDate(r.slipDate) : '—'}</td>
                    <td className="px-3 tabular-nums text-content md:py-2">{r.dueDate ? formatPayLaterDate(r.dueDate) : '—'}</td>
                    <td className="px-3 text-right tabular-nums font-bold text-content md:py-2">¥{r.amount.toLocaleString()}</td>
                    <td className="px-3 md:py-2">
                      {tab === 'paid'
                        ? <span className="text-content-secondary">{t('payLater.state.paid', { at: formatPaidAt(r.paidAt) })}{r.paidBy ? `・${r.paidBy}` : ''}</span>
                        : due && <PayLaterDueChip kind={due.kind} days={due.days} />}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="text-xs text-content-tertiary">{t('payLater.hint')}</p>

      {dialog && (
        <PayLaterPayDialog
          row={dialog.row}
          slipNo={dialog.slipNo}
          onClose={() => setDialog(null)}
          onPaid={() => void load()}
        />
      )}
      </div>
    </div>
  );
}
