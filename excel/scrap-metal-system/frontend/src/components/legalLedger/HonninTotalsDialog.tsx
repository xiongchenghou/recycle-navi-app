import { useState } from 'react';
import { honninSearchApi } from '../../api/honninSearch';
import { bulkErrorMessage } from '../../api/honninBulk';
import { useI18n } from '../../i18n/useI18n';
import { downloadBlob } from '../../utils/downloadBlob';
import type { SearchPerson } from '../../utils/honninSearch';
import { periodText, qtyText, type HonninTotals } from '../../utils/honninTotals';
import { totalsPrintHtml, totalsPrintTitle } from '../../utils/honninTotalsPrint';
import { printReconHtml, reconPrintedAt } from '../../utils/saleLedgerReconPrint';
import Modal from '../ui/Modal';

const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/**
 * 合計の明細（品目別・月別）と、紙・Excel（大王 2026-12-17「照这版做」・草稿 YT1VQy1aPB11ETV31sKNZc）。
 * 数字は画面の合計と同じ {@link HonninTotals}。ここでは計算しない。
 *
 * @param person 選んでいる人。null = 全部の伝票
 */
export default function HonninTotalsDialog({ totals, person, onClose }: {
  totals: HonninTotals;
  person: SearchPerson | null;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const [by, setBy] = useState<'product' | 'month'>('product');
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const name = person ? person.name || t('honninSearch.person.noName') : t('honninSearch.person.all');
  const title = t('honninSearch.totals.title', { name });
  const groups = by === 'product' ? totals.products : totals.months;
  const num = (n: number) => n.toLocaleString('en-US');

  const act = async (work: () => Promise<void>) => {
    setBusy(true);
    setFailed(null);
    try {
      await work();
    } catch (err) {
      setFailed(await bulkErrorMessage(err, t('honninSearch.status.failedFallback')));
    } finally {
      setBusy(false);
    }
  };
  const print = () => act(() => {
    const who = person ? { name: person.name || '（お名前なし）', birth: person.birth, phone: person.phone } : null;
    const paper = totalsPrintTitle(who);
    return printReconHtml(totalsPrintHtml(totals, who, reconPrintedAt(new Date()), paper), paper);
  });
  const excel = () => act(async () => {
    const res = await honninSearchApi.totalsFile(totals.slips.map(s => s.slipId), person?.name);
    downloadBlob(res.data, XLSX, '取引の合計.xlsx', res.headers?.['content-disposition'] as string | undefined);
  });

  const btn = 'system-action min-h-12 rounded-xl border border-line-strong bg-surface-card px-4 text-base font-semibold text-content hover:bg-surface-hover disabled:opacity-40';
  const cell = 'whitespace-nowrap px-3 py-2.5 text-right max-md:px-1.5';

  return (
    <Modal title={title} ariaLabel={title} maxWidth="max-w-[860px]" mobileFull onClose={onClose}>
      <div className="hs-tt gap-3 p-5 max-md:p-3" data-testid="honnin-totals">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <div className="hs-seg !ml-0 border border-line-strong" role="group" aria-label={title}>
            {(['product', 'month'] as const).map(k => (
              <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)}
                className={`system-action min-h-touch px-5 text-base font-semibold ${by === k ? 'bg-blue-600/10 text-content' : 'text-content-secondary hover:bg-surface-hover'}`}>
                {t(`honninSearch.totals.by.${k}`)}
              </button>
            ))}
          </div>
          <span className="text-sm tabular-nums text-content-secondary">{periodText(totals)}</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-xl border border-line">
          <table className="w-full text-base tabular-nums text-content max-md:text-sm" data-testid="honnin-totals-table">
            <thead className="sticky top-0 bg-surface-alt text-sm text-content-secondary">
              <tr>
                <th scope="col" className="px-3 py-2 text-left font-semibold max-md:px-2">{t(`honninSearch.totals.col.${by}`)}</th>
                {(['count', 'qty', 'amount'] as const).map(k => (
                  <th key={k} scope="col" className="whitespace-nowrap px-3 py-2 text-right font-semibold max-md:px-1.5">{t(`honninSearch.totals.col.${k}`)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {groups.map(g => (
                <tr key={g.label ?? ''} className="border-t border-line">
                  <td className="break-words px-3 py-2.5 max-md:px-2">{g.label || t('honninSearch.totals.noLabel')}</td>
                  <td className={cell}>{num(g.slips)}</td>
                  <td className={`${cell} max-md:whitespace-normal`}>{qtyText(g.qty)}</td>
                  <td className={cell}>¥{num(g.amount)}</td>
                </tr>
              ))}
              {by === 'product' && totals.restSlips > 0 && (
                <tr className="border-t border-line text-content-secondary" data-testid="honnin-totals-rest">
                  <td className="break-words px-3 py-2.5 max-md:px-2">{t('honninSearch.totals.rest')}</td>
                  <td className={cell}>{num(totals.restSlips)}</td>
                  <td className={cell} />
                  <td className={cell}>¥{num(totals.restAmount)}</td>
                </tr>
              )}
            </tbody>
            <tfoot className="sticky bottom-0 bg-surface-alt font-bold">
              <tr>
                <td className="px-3 py-2.5 max-md:px-2">{t('honninSearch.totals.sum')}</td>
                <td className={cell}>{num(totals.count)}</td>
                <td className={`${cell} max-md:whitespace-normal`}>{qtyText(totals.qty)}</td>
                <td className={cell}>¥{num(totals.amount)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p aria-live="polite" className={`min-h-5 text-[13px] leading-5 max-md:min-h-10 ${failed ? 'font-semibold text-red-600 dark:text-red-400' : 'text-content-secondary'}`}>
          {failed ? t('honninSearch.totals.actionFailed', { reason: failed }) : t('honninSearch.totals.note')}
        </p>
        <div className="flex justify-end gap-2.5 max-md:[&>button]:flex-1">
          <button type="button" data-testid="honnin-totals-print" disabled={busy} onClick={() => void print()} className={btn}>{t('honninSearch.totals.print')}</button>
          <button type="button" data-testid="honnin-totals-excel" disabled={busy} onClick={() => void excel()} className={btn}>{t('honninSearch.totals.excel')}</button>
        </div>
      </div>
    </Modal>
  );
}
