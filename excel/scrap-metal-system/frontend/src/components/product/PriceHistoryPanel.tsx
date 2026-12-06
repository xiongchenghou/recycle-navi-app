import { useState, useEffect } from 'react';
import { toast } from 'sonner';
import { productApi, type ProductMergeRecord } from '../../api/products';
import { getApiErrorMessage } from '../../api/client';
import { useAuthStore } from '../../stores/useAuthStore';
import { useLayer } from '../../hooks/useLayer';
import Modal from '../ui/Modal';
import { mergeRowAction } from '../../utils/productMerge';
import type { PriceHistory } from '../../types';
import { Skeleton } from '../ui';
import { useI18n } from '../../i18n/useI18n';
import { PRODUCT_CHANGE_TYPES, productChangeLabelKey, type ProductChangeType } from '../../utils/productHistory';
import ProductChangeRecord, { ProductChangeBadge, ProductChangeDate, ProductChangeDetails } from './ProductChangeRecord';
import SelectField from '../ui/SelectField';

/**
 * 統合（MERGE）の行に付く「元に戻す」（大王 2026-11-16「做「恢复」钮」）。管理者だけ。戻した後は「元に戻し済み」。
 * 押すと確かめの窓を出し、後端が断ったら（同じ名前の商品が在る・その後に明細が直された 等）理由をそのまま見せる。
 */
function MergeRestore({ row, merges, isAdmin, onRestored }: {
  row: PriceHistory;
  merges: readonly ProductMergeRecord[] | null;
  isAdmin: boolean;
  onRestored: () => void;
}) {
  const { t, locale } = useI18n();
  const action = mergeRowAction(row, merges, isAdmin);
  const [asking, setAsking] = useState(false);
  const [working, setWorking] = useState(false);
  useLayer(`product-merge-restore-${row.id}`, asking);
  if (!action) return null;
  if (action.kind === 'restored') {
    return <p className="mt-2 text-sm text-content-tertiary">{t('productMerge.restored')}</p>;
  }
  const m = action.merge;
  const restore = async () => {
    setWorking(true);
    try {
      const res = await productApi.restoreMerge(m.id);
      toast.success(t('productMerge.restoreDone', { n: res.data.productName }));
      setAsking(false);
      onRestored();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('productMerge.restoreFailed')));
    } finally {
      setWorking(false);
    }
  };
  return <>
    <button type="button" onClick={() => setAsking(true)} data-testid={`merge-restore-${m.id}`}
      className="system-action system-option mt-2 border px-4 text-[#0071e3]">{t('productMerge.restore')}</button>
    {asking && (
      <Modal title={t('productMerge.restore')} onClose={() => { if (!working) setAsking(false); }}>
        <div className="p-4 space-y-4 text-base text-content">
          <p>{t('productMerge.restoreQ', { a: m.sourceName, b: m.targetName, m: m.itemCount.toLocaleString(locale) })}</p>
          <div className="flex justify-end gap-2">
            <button type="button" disabled={working} onClick={() => setAsking(false)}
              className="system-action min-h-11 px-4 rounded-lg border border-line text-content-secondary">{t('productBoard.cancel')}</button>
            <button type="button" disabled={working} onClick={() => void restore()}
              className="system-action min-h-11 px-4 rounded-lg bg-[#0071e3] text-white font-semibold disabled:opacity-50">{t('productMerge.restore')}</button>
          </div>
        </div>
      </Modal>
    )}
  </>;
}

export default function PriceHistoryPanel() {
  const { t } = useI18n();
  const isAdmin = useAuthStore(s => s.role) === 'ADMIN';
  const [history, setHistory] = useState<PriceHistory[]>([]);
  /** 統合の記録（管理者だけ読める）。読めなければ null＝「元に戻す」を出さない。履歴と同時に揃えてから出す（後から釦が生えて行が伸びない・裁定 111） */
  const [merges, setMerges] = useState<ProductMergeRecord[] | null>(null);
  const [days, setDays] = useState(7);
  const [typeFilter, setTypeFilter] = useState<ProductChangeType | ''>('');
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  useEffect(() => {
    let active = true;
    setStatus('loading');
    const mergesLoad = isAdmin
      ? productApi.merges(days).then(({ data }) => data).catch(() => null)
      : Promise.resolve(null);
    Promise.all([productApi.getRecentProductChanges(days), mergesLoad]).then(([{ data }, m]) => {
      if (active) { setHistory(data); setMerges(m); setStatus('ready'); }
    }).catch(() => {
      if (active) setStatus('error');
    });
    return () => { active = false; };
  }, [days, attempt, isAdmin]);
  const reloadAll = () => { setStatus('loading'); setAttempt(value => value + 1); };

  const filtered = typeFilter ? history.filter(row => row.changeType === typeFilter) : history;
  const options = [{ value: '', label: t('ui.productHistory.all') }, ...PRODUCT_CHANGE_TYPES.map(type => ({ value: type, label: t(productChangeLabelKey(type)) }))];
  const changeDays = (value: number) => { if (value !== days) { setStatus('loading'); setDays(value); } };

  return <section className="min-w-0 space-y-4" aria-label={t('ui.productHistory.title')}>
    <div className="system-panel bg-surface-card p-4 flex flex-wrap items-end gap-4">
      <div className="w-full lg:w-auto">
        <fieldset className="min-w-0">
          <legend className="mb-2 text-sm font-medium text-content-secondary">{t('ui.productHistory.period')}</legend>
          <div className="grid grid-cols-4 gap-1.5 sm:flex">
            {[1, 7, 30, 90].map(value => <button key={value} type="button" aria-pressed={days === value} onClick={() => changeDays(value)}
              aria-label={value === 1 ? t('ui.productHistory.day') : t('ui.productHistory.days', { days: value })}
              className="system-action system-option border px-2 sm:px-4">
              {value === 1 ? t('ui.productHistory.shortDay') : t('ui.productHistory.shortDays', { days: value })}
            </button>)}
          </div>
        </fieldset>

      </div>
      <div className="hidden md:block flex-1">
        <fieldset>
          <legend className="mb-2 text-sm font-medium text-content-secondary">{t('ui.productHistory.type')}</legend>
          <div className="flex flex-wrap gap-2">
            {options.map(option => <button key={option.value} type="button" className="system-action system-option border px-4" aria-pressed={typeFilter === option.value}
              onClick={() => setTypeFilter(option.value as ProductChangeType | '')}>{option.label}</button>)}
          </div>
        </fieldset>
      </div>
      <label className="flex min-w-0 flex-1 flex-col gap-2 md:hidden text-sm font-medium text-content-secondary">
        {t('ui.productHistory.type')}
        <SelectField className="system-field w-full border border-line bg-input-bg px-3 text-content" value={typeFilter} onChange={event => setTypeFilter(event.target.value as ProductChangeType | '')}>
          {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </SelectField>
      </label>
        <button type="button" disabled={status === 'loading'} className="system-action system-option border px-4 disabled:opacity-50 sm:ml-auto"
          onClick={() => { setStatus('loading'); setAttempt(value => value + 1); }}>{t('ui.productHistory.refresh')}</button>
    </div>
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-lg font-semibold text-content">{t('ui.productHistory.title')}</h2>
      <p role="status" className="text-sm text-content-secondary tabular-nums">{status === 'ready' ? t('ui.productHistory.count', { count: filtered.length }) : status === 'loading' ? t('ui.common.loading') : '—'}</p>
    </div>
    <p className="text-sm leading-6 text-content-secondary">{t('ui.productHistory.snapshotNote')}</p>
    <div className="system-panel bg-surface-card min-w-0 overflow-hidden" aria-busy={status === 'loading'}>
      {status === 'loading' ? <div className="p-4 space-y-3" aria-hidden="true">{[1, 2, 3].map(value => <Skeleton key={value} className="h-20" />)}</div>
        : status === 'error' ? <div role="alert" className="p-6 space-y-3 text-base text-content-secondary">
          <p>{t('ui.productHistory.failed')}</p>
          <button type="button" className="system-action system-option border px-4" onClick={() => { setStatus('loading'); setAttempt(value => value + 1); }}>{t('ui.productHistory.retry')}</button>
        </div>
        : filtered.length === 0 ? <div className="p-8 text-center space-y-3 text-base text-content-secondary">
          <p>{t(typeFilter ? 'ui.productHistory.filterEmpty' : 'ui.productHistory.empty')}</p>
          {typeFilter && <button type="button" className="system-action system-option border px-4" onClick={() => setTypeFilter('')}>{t('ui.productHistory.clear')}</button>}
        </div>
        : <>
          <div className="hidden lg:block system-data-region overflow-x-auto">
            <table className="system-table w-full table-fixed min-w-[850px]">
              <colgroup><col className="w-[14%]" /><col className="w-[22%]" /><col className="w-[12%]" /><col className="w-[39%]" /><col className="w-[13%]" /></colgroup>
              <thead className="bg-surface-alt"><tr>
                {(['date', 'product', 'type', 'details', 'operator'] as const).map(key => <th key={key} scope="col" className="p-4 text-left text-content-secondary">{t(`ui.productHistory.${key}`)}</th>)}
              </tr></thead>
              <tbody>{filtered.map(row => <tr key={row.id} className="border-t border-line align-top hover:bg-surface-hover transition-colors motion-reduce:transition-none">
                <td className="p-4"><ProductChangeDate history={row} /></td>
                <td className="p-4 font-medium text-content [overflow-wrap:anywhere]">{row.productName || '—'}</td>
                <td className="p-4"><ProductChangeBadge history={row} /></td>
                <td className="p-4"><ProductChangeDetails history={row} /><MergeRestore row={row} merges={merges} isAdmin={isAdmin} onRestored={reloadAll} /></td>
                <td className="p-4 text-content-secondary [overflow-wrap:anywhere]">{row.operatorName || '—'}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <ul className="lg:hidden divide-y divide-line">{filtered.map(row => <li key={row.id} className="p-4"><ProductChangeRecord history={row} showProduct /><MergeRestore row={row} merges={merges} isAdmin={isAdmin} onRestored={reloadAll} /></li>)}</ul>
        </>}
    </div>
  </section>;
}
