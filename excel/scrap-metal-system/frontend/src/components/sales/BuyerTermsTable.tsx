/**
 * 支払条件を一表で揃える窓（線主 11-20・第 4 便③）。買主ごとの締め日・支払日を 1 枚の表で入れる。
 *
 * - 保存は 1 社ずつの既存の口（`PUT /buyers/{id}/terms`）をそのまま使う＝口径・引き直しの規則は 1 社ずつの窓と同じ。
 * - 判断（打った値の読み・送れるか・絞り込み）は `utils/buyerTermsTable.ts`。ここは並べるだけ。
 * - 111: 行の状態の文字・保存釦・下の案内の行は常に同じ席。保存して「未設定」でなくなった行も、開いている間は表から消さない。
 * - 閉じる時に打ちかけがあれば 1 度目は止めて言う（2 度目で捨てて閉じる＝出口は残す）。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { salesInspectionApi, type BuyerTermsRow } from '../../api/salesRecords';
import type { TranslationKey } from '../../i18n/types';
import { useI18n } from '../../i18n/useI18n';
import { useLayer } from '../../hooks/useLayer';
import { formatYen } from '../../utils/money';
import { draftOf, filterTermsRows, isDirty, isSendable, isUnset, readDraft, type TermsDraft, type TermsDraftState, type TermsTableFilter } from '../../utils/buyerTermsTable';
import Modal from '../ui/Modal';
import Segmented from '../ui/Segmented';

export const BUYER_TERMS_TABLE_LAYER = 'sales-ledger-terms-table';

const btn = 'inline-flex min-h-[32px] items-center justify-center whitespace-nowrap rounded-md border px-2 text-sm font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-blue-600 disabled:cursor-not-allowed disabled:opacity-40';

type Load = { kind: 'loading' } | { kind: 'failed'; message: string } | { kind: 'ready'; rows: BuyerTermsRow[] };
type RowRun = 'saving' | 'failed' | undefined;

const STATE_CLASS: Record<TermsDraftState, string> = {
  unchanged: 'text-content-secondary',
  ready: 'text-blue-700 dark:text-blue-400',
  clear: 'text-blue-700 dark:text-blue-400',
  needBoth: 'accent-red',
  invalidRange: 'accent-red',
};

export default function BuyerTermsTable({ onClose, onSaved }: {
  onClose: () => void;
  /** 閉じる時に、条件を保存した買主（画面の売掛金だけ読み直すため） */
  onSaved: (customerIds: number[]) => void;
}) {
  const { t } = useI18n();
  useLayer(BUYER_TERMS_TABLE_LAYER, true);
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [drafts, setDrafts] = useState<Map<number, TermsDraft>>(new Map());
  const [runs, setRuns] = useState<Map<number, RowRun>>(new Map());
  const [filter, setFilter] = useState<TermsTableFilter>('unset');
  /** 「未設定」に絞った時の顔ぶれは開いた時（と切り替えた時）に決める。保存した行が目の前から消えないように */
  const [unsetIds, setUnsetIds] = useState<Set<number>>(new Set());
  const [confirmClose, setConfirmClose] = useState(false);
  const saved = useRef<Set<number>>(new Set());

  const fetchRows = useCallback(() => {
    setLoad({ kind: 'loading' });
    salesInspectionApi.buyerTerms().then(res => {
      const rows = res.data.buyers ?? [];
      setLoad({ kind: 'ready', rows });
      setDrafts(new Map(rows.map(r => [r.customerId, draftOf(r)])));
      const unset = new Set(filterTermsRows(rows, 'unset').map(r => r.customerId));
      setUnsetIds(unset);
      setFilter(unset.size > 0 ? 'unset' : 'all');
    }).catch(error => setLoad({ kind: 'failed', message: getApiErrorMessage(error, t('saleLedger.termsTable.failed')) }));
  }, [t]);
  useEffect(() => { fetchRows(); }, [fetchRows]);

  const rows = useMemo(() => (load.kind === 'ready' ? load.rows : []), [load]);
  const reads = useMemo(() => new Map(rows.map(r => [r.customerId, readDraft(r, drafts.get(r.customerId) ?? draftOf(r))])), [rows, drafts]);
  const shown = filter === 'unset' ? rows.filter(r => unsetIds.has(r.customerId)) : rows;
  const dirtyCount = rows.filter(r => isDirty(reads.get(r.customerId)!.state)).length;
  const sendable = rows.filter(r => isSendable(reads.get(r.customerId)!.state) && runs.get(r.customerId) !== 'saving');
  const busy = [...runs.values()].includes('saving');

  const edit = (id: number, key: keyof TermsDraft, v: string) => {
    setConfirmClose(false);
    setDrafts(m => new Map(m).set(id, { ...(m.get(id) ?? { closing: '', payment: '' }), [key]: v }));
    setRuns(m => { if (!m.get(id)) return m; const n = new Map(m); n.delete(id); return n; });
  };

  /** 1 社を送る。成否と引き直した件数を返す（まとめて保存の数え上げに使う） */
  const send = async (row: BuyerTermsRow): Promise<{ ok: boolean; redrawn: number }> => {
    const r = reads.get(row.customerId);
    if (!r || !isSendable(r.state)) return { ok: true, redrawn: 0 };
    setRuns(m => new Map(m).set(row.customerId, 'saving'));
    try {
      const res = await salesInspectionApi.putTerms(row.customerId, { closingDay: r.closingDay, paymentDay: r.paymentDay });
      const next = { ...row, closingDay: res.data.closingDay, paymentDay: res.data.paymentDay };
      setLoad(l => (l.kind === 'ready' ? { kind: 'ready', rows: l.rows.map(x => (x.customerId === row.customerId ? next : x)) } : l));
      setDrafts(m => new Map(m).set(row.customerId, draftOf(next)));
      setRuns(m => { const n = new Map(m); n.delete(row.customerId); return n; });
      saved.current.add(row.customerId);
      return { ok: true, redrawn: res.data.redrawn ?? 0 };
    } catch {
      setRuns(m => new Map(m).set(row.customerId, 'failed'));
      return { ok: false, redrawn: 0 };
    }
  };

  const saveOne = async (row: BuyerTermsRow) => {
    const res = await send(row);
    if (res.ok) toast.success(t('saleLedger.pay.termsSaved', { count: res.redrawn }), { id: 'ledger-terms-table' });
    else toast.error(t('saleLedger.termsTable.someFailed', { count: 1 }), { id: 'ledger-terms-table' });
  };

  const saveAll = async () => {
    setConfirmClose(false);
    let ok = 0; let failed = 0; let redrawn = 0;
    const queue = sendable;
    // 押した時点の顔ぶれを最後まで錠する（Codex P2 #1790）: 順番待ちの行を打ち直したり 1 社だけ保存したりできると、
    // 押した時点の値で送った後に draftOf で打ち直しを上書きしてしまう。送り終えた行から錠が外れる
    setRuns(m => { const n = new Map(m); queue.forEach(r => n.set(r.customerId, 'saving')); return n; });
    // 1 社ずつ順に送る（同じ買主の売掛金を引き直す UPDATE を並べて走らせない）
    for (const row of queue) {
      const res = await send(row);
      if (res.ok) { ok += 1; redrawn += res.redrawn; } else failed += 1;
    }
    if (ok > 0) toast.success(t('saleLedger.termsTable.savedAll', { count: ok, redrawn }), { id: 'ledger-terms-table' });
    if (failed > 0) toast.error(t('saleLedger.termsTable.someFailed', { count: failed }), { id: 'ledger-terms-table-failed' });
  };

  const close = () => {
    if (busy) return;
    if (dirtyCount > 0 && !confirmClose) { setConfirmClose(true); return; }
    onSaved([...saved.current]);
    onClose();
  };

  const stateText = (row: BuyerTermsRow): { key: TranslationKey; cls: string } => {
    const run = runs.get(row.customerId);
    if (run === 'saving') return { key: 'saleLedger.termsTable.state.saving', cls: 'text-content-secondary' };
    if (run === 'failed') return { key: 'saleLedger.termsTable.state.failed', cls: 'accent-red' };
    const s = reads.get(row.customerId)!.state;
    if (s === 'unchanged') return isUnset(row)
      ? { key: 'saleLedger.termsTable.state.unset', cls: 'text-amber-800 dark:text-amber-300' }
      : { key: 'saleLedger.termsTable.state.set', cls: STATE_CLASS.unchanged };
    return { key: `saleLedger.termsTable.state.${s}` as TranslationKey, cls: STATE_CLASS[s] };
  };

  const dayInput = (row: BuyerTermsRow, key: keyof TermsDraft, label: string) => <input
    aria-label={`${row.customerName} ${label}`} data-testid={`terms-table-${key}-${row.customerId}`} inputMode="numeric" placeholder="1〜31"
    value={drafts.get(row.customerId)?.[key] ?? ''} disabled={runs.get(row.customerId) === 'saving'}
    onChange={e => edit(row.customerId, key, e.target.value)}
    onKeyDown={e => { if (e.key === 'Enter' && isSendable(reads.get(row.customerId)!.state)) { e.preventDefault(); void saveOne(row); } }}
    className="h-8 w-16 rounded border border-line bg-surface-input px-2 text-right tabular-nums focus:border-blue-600 focus:outline-none" />;

  const footNote = confirmClose ? t('saleLedger.termsTable.discardNote') : dirtyCount > 0 ? t('saleLedger.termsTable.dirtyNote', { count: dirtyCount }) : '';
  const title = t('saleLedger.termsTable.title');

  return <Modal title={title} ariaLabel={title} onClose={close} maxWidth="max-w-5xl" mobileFull>
    <div className="flex flex-col gap-3 px-4 pb-4 pt-2" data-testid="buyer-terms-table">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 flex-1 text-sm text-content-secondary">{t('saleLedger.pay.termsHelp')}</p>
        <Segmented value={filter} ariaLabel={t('saleLedger.termsTable.filterLabel')} testId="terms-table-filter"
          disabled={load.kind !== 'ready'}
          onChange={f => { setFilter(f); if (f === 'unset') setUnsetIds(new Set(filterTermsRows(rows, 'unset').map(r => r.customerId))); }}
          options={[
            { value: 'unset', label: t('saleLedger.termsTable.filter.unset', { count: load.kind === 'ready' ? filterTermsRows(rows, 'unset').length : '—' }) },
            { value: 'all', label: t('saleLedger.termsTable.filter.all', { count: load.kind === 'ready' ? rows.length : '—' }) },
          ]} />
      </div>
      {/* 表の高さは読み込み中・失敗・空でも同じ（下の釦を動かさない・111） */}
      <div className="h-[min(60vh,520px)] overflow-auto rounded border border-line">
        {load.kind === 'loading' && <p className="p-6 text-sm text-content-secondary" data-testid="terms-table-loading">{t('saleLedger.termsTable.loading')}</p>}
        {load.kind === 'failed' && <div className="flex items-center gap-3 p-6" data-no-jump="reserved" data-testid="terms-table-failed">
          <p className="text-sm accent-red">{load.message}</p>
          <button type="button" onClick={fetchRows} className={`${btn} border-line`}>{t('saleLedger.termsTable.retry')}</button>
        </div>}
        {load.kind === 'ready' && shown.length === 0 && <p className="p-6 text-sm text-content-secondary" data-testid="terms-table-empty">{t('saleLedger.termsTable.empty')}</p>}
        {load.kind === 'ready' && shown.length > 0 && <table className="w-full table-fixed border-collapse text-sm" style={{ minWidth: 760 }}>
          <colgroup><col /><col style={{ width: '8.5rem' }} /><col style={{ width: '6rem' }} /><col style={{ width: '8rem' }} /><col style={{ width: '11rem' }} /><col style={{ width: '7.5rem' }} /><col style={{ width: '5rem' }} /></colgroup>
          <thead className="sticky top-0 z-[1] bg-surface-card"><tr className="border-b border-line text-left text-xs text-content-secondary">
            <th className="px-3 py-2 font-medium">{t('saleLedger.termsTable.col.buyer')}</th>
            <th className="px-2 py-2 font-medium">{t('saleLedger.termsTable.col.lastSale')}</th>
            <th className="px-2 py-2 font-medium">{t('saleLedger.pay.closingDay')}</th>
            <th className="px-2 py-2 font-medium">{t('saleLedger.pay.paymentDay')}</th>
            <th className="px-2 py-2 text-right font-medium">{t('saleLedger.termsTable.col.redraw')}</th>
            <th className="px-2 py-2 font-medium">{t('saleLedger.termsTable.col.state')}</th>
            <th className="px-2 py-2" aria-hidden="true" />
          </tr></thead>
          <tbody>
            {shown.map(row => {
              const st = stateText(row);
              const can = isSendable(reads.get(row.customerId)!.state) && runs.get(row.customerId) !== 'saving';
              return <tr key={row.customerId} className="border-b border-line last:border-b-0 hover:bg-surface-hover" data-testid={`terms-table-row-${row.customerId}`}>
                <td className="truncate px-3 py-1.5 font-medium" title={row.customerName}>{row.customerName}</td>
                <td className="px-2 py-1.5 tabular-nums text-content-secondary">{row.lastSaleDate ?? t('saleLedger.termsTable.noSale')}</td>
                <td className="px-2 py-1.5">{dayInput(row, 'closing', t('saleLedger.pay.closingDay'))}</td>
                <td className="px-2 py-1.5">{dayInput(row, 'payment', t('saleLedger.pay.paymentDay'))}</td>
                <td className="truncate px-2 py-1.5 text-right tabular-nums text-content-secondary">
                  {row.redrawCount > 0 ? t('saleLedger.termsTable.redrawValue', { count: row.redrawCount, amount: formatYen(Number(row.redrawTotal)) }) : '—'}
                </td>
                <td className={`truncate px-2 py-1.5 text-sm ${st.cls}`} data-testid={`terms-table-state-${row.customerId}`}>{t(st.key)}</td>
                <td className="px-2 py-1.5 text-right">
                  <button type="button" disabled={!can} onClick={() => void saveOne(row)} data-testid={`terms-table-save-${row.customerId}`}
                    className={`${btn} w-full ${can ? 'border-blue-600 text-blue-700 dark:text-blue-400' : 'border-line text-content-secondary'}`}>{t('saleLedger.pay.save')}</button>
                </td>
              </tr>;
            })}
          </tbody>
        </table>}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto h-5 min-w-0 flex-1 truncate text-sm text-amber-800 dark:text-amber-300" role="status" data-testid="terms-table-foot">{footNote}</p>
        <button type="button" onClick={close} disabled={busy} data-testid="terms-table-close" className={`${btn} min-w-[12rem] border-line`}>
          {t(confirmClose ? 'saleLedger.termsTable.closeDiscard' : 'saleLedger.termsTable.close')}
        </button>
        <button type="button" onClick={() => void saveAll()} disabled={busy || sendable.length === 0} data-testid="terms-table-save-all"
          className={`${btn} min-w-[12rem] border-blue-600 bg-blue-600 px-4 text-white`}>{t('saleLedger.termsTable.saveAll', { count: sendable.length })}</button>
      </div>
    </div>
  </Modal>;
}
