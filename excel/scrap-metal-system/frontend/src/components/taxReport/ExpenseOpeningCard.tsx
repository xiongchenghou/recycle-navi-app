import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { taxReportApi } from '../../api/taxReports';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import { jstToday } from '../../utils/transitionalDeduction';
import { flipSign, validateExpenseOpening, withPreviousAmounts, yenText } from '../../utils/expenseOpening';
import type { ExpenseOpeningPreview, ExpenseOpeningRow } from '../../types';
import DateField from '../ui/DateField';

/**
 * 経費一覧 CSV の「繰越」の起点（V139）を設定するカード。草稿 https://claude.ai/artifact/RFrt7coQEsbAHyLYdGNcSA（大王 2026-10-10 承認）。
 * 管理者専用ページの中にあるので、このカードは権限を別に持たない（後端も ADMIN）。
 * ⚠️ 効くのは経費一覧 CSV の「繰越」行だけ。出納帳・現金日結・経費や入金の記録は一切変わらない。
 */
export default function ExpenseOpeningCard({ year, month }: { year: number; month: number }) {
  const { t } = useI18n();
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [current, setCurrent] = useState<ExpenseOpeningRow | null>(null);
  const [history, setHistory] = useState<ExpenseOpeningRow[]>([]);
  const [showHistory, setShowHistory] = useState(false);
  const [baseline, setBaseline] = useState<ExpenseOpeningPreview | null>(null);
  const [editing, setEditing] = useState(false);
  const [asOfDate, setAsOfDate] = useState('');
  const [dateTypoError, setDateTypoError] = useState('');
  const [amountText, setAmountText] = useState('');
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<ExpenseOpeningPreview | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const [saving, setSaving] = useState(false);
  const previewSeq = useRef(0);
  const today = useMemo(() => jstToday(), []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(false);
    try {
      const [cur, hist] = await Promise.all([taxReportApi.getExpenseOpening(), taxReportApi.getExpenseOpeningHistory()]);
      const row = cur.data && typeof cur.data === 'object' ? cur.data : null;
      setCurrent(row);
      setHistory(hist.data ?? []);
      // いまの繰越の算式。起点が無いときは「データ開始からの累計」を、とても古い起点＋0 円で数えて同じ形で出す
      const base = await taxReportApi.previewExpenseOpening(year, month, row ? row.asOfDate : '2000-01-01', row ? row.amount : 0);
      setBaseline(base.data);
    } catch {
      setLoadError(true);
    } finally {
      setLoading(false);
    }
  }, [year, month]);

  useEffect(() => { void load(); }, [load]);

  const validation = useMemo(() => validateExpenseOpening({ asOfDate, amountText }, today), [asOfDate, amountText, today]);
  const valid = editing && validation.amount !== undefined && !validation.dateError && !validation.amountError;

  // 保存前プレビュー: 入力が通ったときだけ、少し待ってから（古い応答は捨てる）
  useEffect(() => {
    if (!editing || !valid || validation.amount === undefined) {
      setPreview(null);
      setPreviewError(false);
      return;
    }
    const seq = ++previewSeq.current;
    const handle = setTimeout(() => {
      taxReportApi.previewExpenseOpening(year, month, asOfDate, validation.amount as number)
        .then((res) => { if (seq === previewSeq.current) { setPreview(res.data); setPreviewError(false); } })
        .catch(() => { if (seq === previewSeq.current) { setPreview(null); setPreviewError(true); } });
    }, 250);
    return () => clearTimeout(handle);
  }, [editing, valid, validation.amount, asOfDate, year, month]);

  const startEdit = () => {
    setAsOfDate(current?.asOfDate ?? '');
    setAmountText(current ? String(current.amount) : '');
    setNote(current?.note ?? '');
    setEditing(true);
  };

  const save = async () => {
    if (!valid || validation.amount === undefined || saving) return;
    setSaving(true);
    try {
      await taxReportApi.saveExpenseOpening({ asOfDate, amount: validation.amount, note: note.trim() || undefined });
      toast.success(t('taxReport.expenseOpening.toast.saved'));
      setEditing(false);
      await load();
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('taxReport.expenseOpening.error.save')));
    } finally {
      setSaving(false);
    }
  };

  const errText = (code?: string) => (code ? t(`taxReport.expenseOpening.err.${code}` as 'taxReport.expenseOpening.err.dateRequired') : undefined);
  const dateErr = errText(validation.dateError);
  const amountErr = errText(validation.amountError);
  const entries = useMemo(() => withPreviousAmounts(history), [history]);

  return (
    <section aria-label={t('taxReport.expenseOpening.title')} data-testid="expense-opening-card"
      className={`system-panel mb-5 overflow-hidden border-y bg-surface-card md:rounded-xl md:border md:shadow-sm ${editing ? 'border-blue-500' : 'border-line'}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line px-5 py-3 md:px-6">
        <h2 className="text-base font-bold text-content">{t('taxReport.expenseOpening.title')}</h2>
        <span className="text-xs text-content-secondary">{t('taxReport.expenseOpening.subtitle')}</span>
        <span className="flex-1" />
        {!editing && current && (
          <>
            <button type="button" onClick={() => setShowHistory((v) => !v)} aria-expanded={showHistory}
              className="system-action min-h-[44px] text-sm font-semibold text-blue-600 hover:underline">
              {t('taxReport.expenseOpening.historyLink', { count: history.length })}
            </button>
            <button type="button" onClick={startEdit}
              className="system-action min-h-[44px] rounded-lg border border-line px-3 text-sm font-semibold text-content hover:bg-surface-alt">
              {t('taxReport.expenseOpening.change')}
            </button>
          </>
        )}
      </div>

      {loading && <p className="px-5 py-4 text-sm text-content-secondary md:px-6">{t('taxReport.loading')}</p>}
      {!loading && loadError && (
        <div className="flex items-center gap-3 px-5 py-4 md:px-6">
          <p className="text-sm text-red-600">{t('taxReport.expenseOpening.error.load')}</p>
          <button type="button" onClick={() => void load()} className="system-action min-h-[44px] text-sm font-semibold text-blue-600 hover:underline">{t('taxReport.reload')}</button>
        </div>
      )}

      {!loading && !loadError && !editing && !current && (
        <div className="grid items-center gap-3 px-5 py-4 md:grid-cols-[1fr_auto] md:px-6">
          <div className="text-sm leading-7 text-content">
            {t('taxReport.expenseOpening.none.body')}
            <br />
            <span className="text-content-secondary">{t('taxReport.expenseOpening.none.carry', { year, month })}</span>{' '}
            <strong className="tabular-nums">{baseline ? yenText(baseline.carryover) : '—'}</strong> {t('taxReport.expenseOpening.yen')}
          </div>
          <button type="button" onClick={startEdit} className="system-action min-h-[44px] rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white hover:bg-blue-700">
            {t('taxReport.expenseOpening.set')}
          </button>
        </div>
      )}

      {!loading && !loadError && !editing && current && (
        <div className="divide-y divide-line text-sm">
          <div className="grid items-center gap-1 px-5 py-3 md:grid-cols-[160px_1fr_1fr] md:px-6">
            <span className="font-semibold text-content-secondary">{t('taxReport.expenseOpening.row.start')}</span>
            <span><strong className="text-base">{current.asOfDate.replace(/-/g, '/')}</strong> {t('taxReport.expenseOpening.morning')} <strong className="text-lg tabular-nums">{yenText(current.amount)}</strong> {t('taxReport.expenseOpening.yen')}</span>
            <span className="text-content-secondary">{current.note ? t('taxReport.expenseOpening.memo', { note: current.note }) : ''}</span>
          </div>
          <div className="grid items-center gap-1 px-5 py-3 md:grid-cols-[160px_1fr_1fr] md:px-6">
            <span className="font-semibold text-content-secondary">{t('taxReport.expenseOpening.row.carry', { year, month })}</span>
            <span><strong className="text-lg tabular-nums" data-testid="expense-opening-carry">{baseline ? yenText(baseline.carryover) : '—'}</strong> {t('taxReport.expenseOpening.yen')}</span>
            <span className="tabular-nums text-content-secondary">
              {baseline && baseline.applies
                ? t('taxReport.expenseOpening.formula', {
                  start: yenText(baseline.startAmount), deposits: yenText(baseline.depositsTotal), expenses: yenText(baseline.expensesTotal),
                  from: current.asOfDate.replace(/-/g, '/'),
                })
                : t('taxReport.expenseOpening.preview.notApplies', { carry: baseline ? yenText(baseline.carryover) : '—' })}
            </span>
          </div>
          <div className="grid items-center gap-1 px-5 py-3 md:grid-cols-[160px_1fr_1fr] md:px-6">
            <span className="font-semibold text-content-secondary">{t('taxReport.expenseOpening.row.last')}</span>
            <span>{current.setBy ?? '—'}{'\u3000'}{current.setAt.replace('T', ' ').slice(0, 16).replace(/-/g, '/')}</span>
            <span className="text-content-secondary">{t('taxReport.expenseOpening.onlyCsv')}</span>
          </div>
          {showHistory && (
            <div data-testid="expense-opening-history">
              <p className="px-5 py-2 font-bold md:px-6">{t('taxReport.expenseOpening.history.title')} <span className="text-xs font-normal text-content-secondary">{t('taxReport.expenseOpening.history.note')}</span></p>
              <div role="table">
                <div role="row" className="grid grid-cols-[150px_90px_110px_190px_1fr] gap-2 bg-surface-alt px-5 py-2 text-xs font-semibold text-content-secondary md:px-6">
                  <span role="columnheader">{t('taxReport.expenseOpening.history.when')}</span>
                  <span role="columnheader">{t('taxReport.expenseOpening.history.who')}</span>
                  <span role="columnheader">{t('taxReport.expenseOpening.history.date')}</span>
                  <span role="columnheader">{t('taxReport.expenseOpening.history.change')}</span>
                  <span role="columnheader">{t('taxReport.expenseOpening.history.memo')}</span>
                </div>
                {entries.map(({ row, previousAmount }) => (
                  <div role="row" key={row.id} className="grid grid-cols-[150px_90px_110px_190px_1fr] gap-2 border-t border-line px-5 py-2 tabular-nums md:px-6">
                    <span role="cell">{row.setAt.replace('T', ' ').slice(0, 16).replace(/-/g, '/')}</span>
                    <span role="cell">{row.setBy ?? '—'}</span>
                    <span role="cell">{row.asOfDate.replace(/-/g, '/')}</span>
                    <span role="cell" className="font-bold">{previousAmount === null ? t('taxReport.expenseOpening.history.none') : yenText(previousAmount)} → {yenText(row.amount)}</span>
                    <span role="cell" className="text-content-secondary">{row.note ?? ''}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {!loading && !loadError && editing && (
        <div className="grid gap-5 px-5 py-4 md:grid-cols-2 md:px-6">
          <div className="flex flex-col gap-3">
            <label className="block">
              <span className="text-xs font-semibold text-content-secondary">{t('taxReport.expenseOpening.field.date')}</span>
              <DateField size="l" className="mt-1 flex w-60 max-md:w-60 text-base font-bold" ariaLabel={t('taxReport.expenseOpening.field.date')} value={asOfDate} max={today} onChange={setAsOfDate} onErrorChange={setDateTypoError} invalid={!!dateErr} />
              <span className={`mt-1 block text-xs ${dateErr ? 'font-semibold text-red-600' : 'text-content-secondary'}`}>{dateErr ?? t('taxReport.expenseOpening.field.dateHint')}</span>
            </label>
            <div>
              <label htmlFor="expense-opening-amount" className="text-xs font-semibold text-content-secondary">{t('taxReport.expenseOpening.field.amount')}</label>
              <div className="mt-1 flex items-center gap-2">
                <button type="button" onClick={() => setAmountText((v) => flipSign(v))} aria-label={t('taxReport.expenseOpening.flip')} title={t('taxReport.expenseOpening.flip')}
                  className="system-action min-h-[44px] min-w-[44px] rounded-lg border border-line text-base font-bold hover:bg-surface-alt">±</button>
                <input id="expense-opening-amount" inputMode="numeric" value={amountText} onChange={(e) => setAmountText(e.target.value)} aria-invalid={!!amountErr}
                  className={`system-field min-h-[44px] w-52 rounded-lg border bg-surface-input px-3 text-right text-xl font-bold tabular-nums text-content ${amountErr ? 'border-red-500' : 'border-line'}`} />
                <span className="text-sm text-content-secondary">{t('taxReport.expenseOpening.yen')}</span>
              </div>
              <span className={`mt-1 block text-xs ${amountErr ? 'font-semibold text-red-600' : 'text-content-secondary'}`}>{amountErr ?? t('taxReport.expenseOpening.field.amountHint')}</span>
            </div>
            <label className="block">
              <span className="text-xs font-semibold text-content-secondary">{t('taxReport.expenseOpening.field.note')}</span>
              <input value={note} maxLength={200} onChange={(e) => setNote(e.target.value)}
                className="system-field mt-1 block min-h-[44px] w-full rounded-lg border border-line bg-surface-input px-3 text-content" />
            </label>
            <p className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-2 text-xs leading-6 text-content">{t('taxReport.expenseOpening.info')}</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setEditing(false)} disabled={saving} className="system-action min-h-[44px] rounded-lg border border-line px-4 text-sm font-semibold text-content">{t('taxReport.expenseOpening.cancel')}</button>
              <button type="button" onClick={() => void save()} disabled={!valid || saving || !!dateTypoError} className="system-action min-h-[44px] min-w-[140px] rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-40">{t('taxReport.expenseOpening.save')}</button>
            </div>
          </div>

          <div className="flex flex-col gap-3" data-testid="expense-opening-preview">
            <p className="font-bold">{t('taxReport.expenseOpening.preview.title', { year, month })}</p>
            {previewError && <p className="text-sm text-red-600">{t('taxReport.expenseOpening.error.preview')}</p>}
            {!preview && !previewError && <p className="text-sm text-content-secondary">{t('taxReport.expenseOpening.preview.waiting')}</p>}
            {preview && preview.applies && (
              <div className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm tabular-nums">
                <span className="text-content-secondary">{t('taxReport.expenseOpening.preview.start', { date: preview.asOfDate.replace(/-/g, '/') })}</span><span>{yenText(preview.startAmount)}</span>
                <span className="text-content-secondary">{t('taxReport.expenseOpening.preview.deposits', { count: preview.depositsCount })}</span><span>{yenText(preview.depositsTotal)}</span>
                <span className="text-content-secondary">{t('taxReport.expenseOpening.preview.expenses', { count: preview.expensesCount })}</span><span>{yenText(preview.expensesTotal)}</span>
                <span className="border-t border-line pt-1 text-base font-bold">{t('taxReport.expenseOpening.preview.carry', { year, month })}</span>
                <span className="border-t border-line pt-1 text-base font-bold" data-testid="expense-opening-preview-carry">
                  {baseline && current && baseline.carryover !== preview.carryover && <s className="mr-2 font-normal text-content-secondary">{yenText(baseline.carryover)}</s>}
                  {yenText(preview.carryover)}
                </span>
              </div>
            )}
            {preview && !preview.applies && (
              <p className="rounded-lg border border-line bg-surface-alt px-3 py-2 text-sm">{t('taxReport.expenseOpening.preview.notApplies', { carry: yenText(preview.carryover) })}</p>
            )}
            {preview && (
              <pre className="overflow-hidden rounded-lg border border-line bg-surface-alt px-3 py-2 font-mono text-xs leading-6" data-testid="expense-opening-csv">
                {'年,月,日,摘　　　要,借方金額,貸方金額,差引残高,,,,,,,,,\n'}{preview.csvLine}
              </pre>
            )}
            {/* 111: 非同期の結果で下を押し下げないよう、提示の席を 2 行分いつも取っておく */}
            <div data-testid="expense-opening-asof-slot" className="min-h-[66px]">
              {preview && (preview.asOfDayDepositsCount ?? 0) > 0 && (
                <p data-testid="expense-opening-asof-deposits" data-no-jump="reserved" role="status" className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold leading-6 text-amber-800">
                  {t('taxReport.expenseOpening.preview.asOfDayDeposits', { date: preview.asOfDate.replace(/-/g, '/'), count: preview.asOfDayDepositsCount ?? 0 })}
                </p>
              )}
            </div>
            {valid && <p className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold leading-6 text-amber-800">{t('taxReport.expenseOpening.impact')}</p>}
          </div>
        </div>
      )}
    </section>
  );
}
