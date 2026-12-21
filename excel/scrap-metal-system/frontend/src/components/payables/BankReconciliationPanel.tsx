import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { payableApi } from '../../api/payables';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import type { BankReconciliationOutcome, BankReconciliationRow } from '../../types';
import { bankReconciliationToCsv } from '../../utils/bankReconciliation';
import { toHalfWidthNum } from '../../utils/toHalfWidth';
import { Badge, Skeleton } from '../ui';
import { useLayer } from '../../hooks/useLayer';
import { DateField } from '../ui';
import LoadFailedPanel from '../ui/LoadFailedPanel';
import StaleNotice from '../ui/StaleNotice';

function localDate(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function monthStart(): string {
  const d = new Date();
  d.setDate(1);
  return localDate(d);
}

function yen(value: number | null | undefined): string {
  return `¥${(value ?? 0).toLocaleString()}`;
}

function signedYen(value: number): string {
  if (value === 0) return '¥0';
  return `${value > 0 ? '+' : '-'}¥${Math.abs(value).toLocaleString()}`;
}

function OutcomeBadge({ outcome }: { outcome: BankReconciliationOutcome }) {
  const { t } = useI18n();
  if (outcome === 'MATCHED') return <Badge variant="emerald">{t('payables.bank.matched')}</Badge>;
  if (outcome === 'DIFFERENCE') return <Badge variant="red">{t('payables.bank.difference')}</Badge>;
  return <Badge variant="amber">{t('payables.bank.pending')}</Badge>;
}

export default function BankReconciliationPanel() {
  const { t } = useI18n();
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(localDate());
  const [rows, setRows] = useState<BankReconciliationRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'ALL' | BankReconciliationOutcome>('ALL');
  const [customer, setCustomer] = useState('');
  const [target, setTarget] = useState<BankReconciliationRow | null>(null);
  const [statementAmount, setStatementAmount] = useState('');
  const [note, setNote] = useState('');
  const [savingId, setSavingId] = useState<number | null>(null);
  useLayer('payables:bank-reconciliation', target !== null);

  const [loadFailed, setLoadFailed] = useState(false);
  const [lastOk, setLastOk] = useState<Date | null>(null);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const result = await payableApi.getBankReconciliation({ from: from || undefined, to: to || undefined });
      setRows(result.data);
      setLoadFailed(false);
      setLastOk(new Date());
    } catch {
      // 読めないのを「該当なし」と見せない（今の行は残す）
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => { void load(); }, [load]);

  const visible = useMemo(() => {
    const q = customer.trim();
    return rows.filter(row => (filter === 'ALL' || row.outcome === filter)
      && (!q || row.customerName.includes(q)));
  }, [rows, filter, customer]);
  const pendingCount = rows.filter(row => row.outcome === 'PENDING').length;
  const differenceCount = rows.filter(row => row.outcome === 'DIFFERENCE').length;

  const save = useCallback(async (row: BankReconciliationRow, amount: number, memo?: string) => {
    if (savingId != null) return;
    setSavingId(row.paymentId);
    try {
      await payableApi.reconcileBankPayment(row.paymentId, {
        statementAmount: amount,
        ...(memo?.trim() ? { note: memo.trim() } : {}),
      });
      toast.success(amount === row.systemAmount
        ? t('payables.bank.matchSaved')
        : t('payables.bank.differenceSaved'));
      setTarget(null);
      setStatementAmount('');
      setNote('');
      await load();
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('payables.bank.saveFailed')));
    } finally {
      setSavingId(null);
    }
  }, [load, savingId, t]);

  const openDifference = (row: BankReconciliationRow) => {
    setTarget(row);
    setStatementAmount(row.statementAmount != null ? String(row.statementAmount) : String(row.systemAmount));
    setNote(row.outcome === 'DIFFERENCE' ? row.note ?? '' : '');
  };

  const submitDifference = () => {
    if (!target) return;
    const normalized = toHalfWidthNum(statementAmount).replace(/[，,円¥￥\s]/g, '');
    if (!/^\d+$/.test(normalized)) {
      toast.error(t('payables.bank.amountInvalid'));
      return;
    }
    const amount = Number(normalized);
    if (!Number.isSafeInteger(amount)) {
      toast.error(t('payables.bank.amountInvalid'));
      return;
    }
    if (amount !== target.systemAmount && !note.trim()) {
      toast.error(t('payables.bank.noteRequired'));
      return;
    }
    void save(target, amount, note);
  };

  const downloadCsv = () => {
    const blob = new Blob([bankReconciliationToCsv(visible)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `銀行照合_${from || '全期間'}_${to || localDate()}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="space-y-3" aria-label={t('payables.bank.title')}>
      <StaleNotice show={loadFailed && rows.length > 0} at={lastOk} onRetry={() => { void load(); }} testId="bank-stale" />
      <div className="system-panel rounded-xl border border-line bg-surface-card p-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2 className="system-section-title text-base font-bold text-content">{t('payables.bank.title')}</h2>
            <p className="system-caption mt-1 text-xs text-content-secondary">{t('payables.bank.hint')}</p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="system-label min-w-0 text-xs text-content-secondary max-md:w-full">
              {t('payables.bank.from')} 〜 {t('payables.bank.to')}
              <DateField kind="range" allowOpen from={from} to={to} className="mt-1 flex h-10 max-md:h-auto"
                ariaLabelFrom={t('payables.bank.from')} ariaLabelTo={t('payables.bank.to')}
                onChange={r => { setFrom(r.from); setTo(r.to); }} />
            </div>
            <button type="button" onClick={downloadCsv} disabled={visible.length === 0}
              className="system-action min-h-10 rounded-lg border border-line bg-surface-alt px-3 text-sm font-semibold text-content-secondary hover:bg-surface-hover disabled:opacity-40">
              CSV
            </button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {(['ALL', 'PENDING', 'DIFFERENCE', 'MATCHED'] as const).map(value => (
            <button key={value} type="button" onClick={() => setFilter(value)}
              className={`system-action min-h-9 rounded-lg border px-3 text-xs font-semibold transition-colors ${
                filter === value ? 'border-blue-600 bg-blue-600 text-white' : 'border-line bg-surface-card text-content-secondary hover:bg-surface-hover'
              }`}>
              {value === 'ALL' ? t('payables.bank.all')
                : value === 'PENDING' ? t('payables.bank.pendingWithCount', { count: pendingCount })
                  : value === 'DIFFERENCE' ? t('payables.bank.differenceWithCount', { count: differenceCount })
                    : t('payables.bank.matched')}
            </button>
          ))}
          <input value={customer} onChange={e => setCustomer(e.target.value)}
            placeholder={t('payables.bank.customerFilter')} aria-label={t('payables.bank.customerFilter')}
            className="system-field min-h-9 w-full rounded-lg border border-line bg-surface-input px-3 text-sm text-content sm:ml-auto sm:w-52" />
        </div>
      </div>

      {loading ? (
        <div className="system-panel space-y-2 rounded-xl border border-line bg-surface-card p-4">
          {[1, 2, 3].map(i => <Skeleton key={i} className="h-14 rounded-lg" />)}
        </div>
      ) : rows.length === 0 && loadFailed ? (
        <LoadFailedPanel className="system-panel rounded-xl border border-line bg-surface-card" message={t('payables.bank.loadFailed')} testId="bank-load-failed" onRetry={() => { void load(); }} />
      ) : visible.length === 0 ? (
        <div className="system-panel rounded-xl border border-line bg-surface-card px-4 py-14 text-center">
          <p className="text-sm font-semibold text-content-secondary">{t('payables.bank.empty')}</p>
          <p className="system-caption mt-1 text-xs text-content-tertiary">{t('payables.bank.emptyHint')}</p>
        </div>
      ) : (
        <>
          <div className="system-data-region hidden overflow-x-auto rounded-xl border border-line bg-surface-card md:block">
            <table className="system-table w-full min-w-[1050px] text-sm">
              <thead><tr className="border-b border-line bg-surface-alt">
                <th className="px-3 py-2 text-left">{t('payables.history.date')}</th>
                <th className="px-3 py-2 text-left">{t('payables.table.customer')}</th>
                <th className="px-3 py-2 text-left">{t('payables.history.bank')}</th>
                <th className="px-3 py-2 text-right">{t('payables.bank.systemAmount')}</th>
                <th className="px-3 py-2 text-right">{t('payables.bank.statementAmount')}</th>
                <th className="px-3 py-2 text-right">{t('payables.bank.differenceAmount')}</th>
                <th className="px-3 py-2 text-left">{t('payables.bank.result')}</th>
                <th className="px-3 py-2 text-left">{t('payables.bank.reconciledBy')}</th>
                <th className="px-3 py-2 text-right">{t('payables.history.actions')}</th>
              </tr></thead>
              <tbody>{visible.map(row => (
                <tr key={row.paymentId} className={`border-b border-line last:border-0 ${row.paymentStatus === 'VOIDED' ? 'opacity-60' : ''}`}>
                  <td className="px-3 py-3 text-xs text-content-secondary">{row.paymentDate}</td>
                  <td className="px-3 py-3 font-medium text-content">{row.customerName}</td>
                  <td className="px-3 py-3 text-xs text-content-secondary">{row.bankName || '-'}</td>
                  <td className="system-number px-3 py-3 text-right font-semibold tabular-nums">{yen(row.systemAmount)}
                    {row.paymentStatus === 'VOIDED' && <div className="text-2xs font-normal text-content-tertiary">{t('payables.bank.voidedOriginal', { amount: yen(row.recordedAmount) })}</div>}
                  </td>
                  <td className="system-number px-3 py-3 text-right tabular-nums">{row.statementAmount == null ? '-' : yen(row.statementAmount)}</td>
                  <td className={`system-number px-3 py-3 text-right font-semibold tabular-nums ${row.differenceAmount ? 'accent-red' : 'text-content-secondary'}`}>
                    {row.differenceAmount == null ? '-' : signedYen(row.differenceAmount)}
                  </td>
                  <td className="px-3 py-3"><div className="flex items-center gap-2"><OutcomeBadge outcome={row.outcome} />
                    {row.paymentStatus === 'VOIDED' && <Badge variant="gray">{t('payables.history.voided')}</Badge>}</div>
                    {row.note && <p className="mt-1 max-w-56 truncate text-xs text-content-tertiary" title={row.note}>{row.note}</p>}
                  </td>
                  <td className="px-3 py-3 text-xs text-content-secondary">{row.reconciledBy || '-'}
                    {row.reconciledAt && <div className="system-number mt-0.5 tabular-nums text-content-tertiary">{row.reconciledAt}</div>}
                  </td>
                  <td className="px-3 py-3"><div className="flex justify-end gap-2">
                    <button type="button" disabled={savingId != null} onClick={() => void save(row, row.systemAmount)}
                      className="system-action min-h-9 rounded-lg border border-emerald-500/40 px-3 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/10 disabled:opacity-40 dark:text-emerald-300">
                      {t('payables.bank.confirmMatch')}
                    </button>
                    <button type="button" onClick={() => openDifference(row)}
                      className="system-action min-h-9 rounded-lg border border-line px-3 text-xs font-semibold text-content-secondary hover:bg-surface-hover">
                      {t('payables.bank.enterDifference')}
                    </button>
                  </div></td>
                </tr>
              ))}</tbody>
            </table>
          </div>

          <div className="space-y-3 md:hidden">{visible.map(row => (
            <article key={row.paymentId} className="system-panel rounded-xl border border-line bg-surface-card p-4">
              <div className="flex items-start justify-between gap-3"><div>
                <div className="font-semibold text-content">{row.customerName}</div>
                <div className="system-caption mt-1 text-xs text-content-secondary">{row.paymentDate} · {row.bankName || '-'}</div>
              </div><OutcomeBadge outcome={row.outcome} /></div>
              <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg bg-surface-alt p-3 text-center">
                <div><div className="text-2xs text-content-tertiary">{t('payables.bank.systemShort')}</div><div className="system-number mt-1 text-sm font-bold tabular-nums">{yen(row.systemAmount)}</div></div>
                <div><div className="text-2xs text-content-tertiary">{t('payables.bank.statementShort')}</div><div className="system-number mt-1 text-sm font-bold tabular-nums">{row.statementAmount == null ? '-' : yen(row.statementAmount)}</div></div>
                <div><div className="text-2xs text-content-tertiary">{t('payables.bank.differenceShort')}</div><div className={`system-number mt-1 text-sm font-bold tabular-nums ${row.differenceAmount ? 'accent-red' : ''}`}>{row.differenceAmount == null ? '-' : signedYen(row.differenceAmount)}</div></div>
              </div>
              {row.note && <p className="mt-2 text-xs text-content-secondary">{row.note}</p>}
              <div className="mt-3 grid grid-cols-2 gap-2">
                <button type="button" disabled={savingId != null} onClick={() => void save(row, row.systemAmount)}
                  className="system-action min-h-touch rounded-xl border border-emerald-500/40 px-3 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                  {t('payables.bank.confirmMatch')}
                </button>
                <button type="button" onClick={() => openDifference(row)}
                  className="system-action min-h-touch rounded-xl border border-line px-3 text-sm font-semibold text-content-secondary">
                  {t('payables.bank.enterDifference')}
                </button>
              </div>
            </article>
          ))}</div>
        </>
      )}

      {target && (
        <div className="fixed inset-0 z-50 flex items-end bg-black/50 backdrop-blur-sm sm:items-center sm:justify-center"
          role="presentation" onMouseDown={e => { if (e.target === e.currentTarget) setTarget(null); }}>
          <div role="dialog" aria-modal="true" aria-label={t('payables.bank.dialogTitle')}
            className="w-full rounded-t-2xl border border-line bg-surface-card p-5 shadow-2xl sm:max-w-lg sm:rounded-2xl">
            <div className="flex items-start justify-between gap-3">
              <div><h3 className="text-lg font-bold text-content">{t('payables.bank.dialogTitle')}</h3>
                <p className="mt-1 text-sm text-content-secondary">{target.customerName} · {yen(target.systemAmount)}</p></div>
              <button type="button" onClick={() => setTarget(null)} aria-label={t('payables.common.close')}
                className="system-action min-h-11 min-w-11 rounded-full text-xl text-content-secondary hover:bg-surface-hover">×</button>
            </div>
            <label className="system-label mt-5 block text-sm text-content-secondary">{t('payables.bank.statementAmount')}
              <input autoFocus inputMode="numeric" value={statementAmount}
                onChange={e => setStatementAmount(e.target.value)}
                className="system-field system-number mt-2 min-h-12 w-full rounded-xl border border-line bg-surface-input px-4 text-lg font-bold text-content tabular-nums" />
            </label>
            <label className="system-label mt-4 block text-sm text-content-secondary">{t('payables.bank.note')}
              <textarea value={note} onChange={e => setNote(e.target.value)} maxLength={255} rows={3}
                placeholder={t('payables.bank.notePlaceholder')}
                className="system-field mt-2 w-full resize-none rounded-xl border border-line bg-surface-input p-3 text-sm text-content" />
            </label>
            <p className="system-caption mt-2 text-xs text-content-tertiary">{t('payables.bank.immutableHint')}</p>
            <div className="mt-5 grid grid-cols-2 gap-3">
              <button type="button" onClick={() => setTarget(null)}
                className="system-action min-h-touch rounded-xl border border-line text-sm font-semibold text-content-secondary hover:bg-surface-hover">
                {t('payables.common.cancel')}
              </button>
              <button type="button" onClick={submitDifference} disabled={savingId != null}
                className="system-action min-h-touch rounded-xl bg-blue-600 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
                {savingId != null ? t('payables.bank.saving') : t('payables.bank.save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
