import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { createPortal, flushSync } from 'react-dom';
import PurchaseMatrixPrint from '../components/PurchaseMatrixPrint';
import { toast } from 'sonner';
import { purchaseMatrixApi } from '../api/purchaseMatrix';
import { cashApi } from '../api/cashManagement';
import { getApiErrorMessage } from '../api/client';
import { formatYen } from '../utils/money';
import { pendingSlipHref } from '../utils/cashLedgerPending';
import {
  ARCHIVE_FLOOR_DATE,
  crossesArchiveFloor,
  periodPresetRange,
  type PeriodPreset,
} from '../utils/purchaseMatrixPeriod';
import { buildPurchaseMatrixCsv, purchaseMatrixCsvFileName } from '../utils/purchaseMatrixCsv';
import { printWithTitle, purchaseMatrixPrintTitle } from '../utils/purchaseMatrixPrint';
import { useI18n } from '../i18n/useI18n';
import type { TranslationKey } from '../i18n';
import PageHeader from '../components/PageHeader';
import LoadGate from '../components/ui/LoadGate';
import Skeleton from '../components/ui/Skeleton';
import QuantityBreakdownView from '../components/QuantityBreakdownView';
import UnitAverageView from '../components/UnitAverageView';
import LedgerCancelReasonDialog from '../components/LedgerCancelReasonDialog';
import CustomerDetailModal from '../components/CustomerDetailModal';
import { PurchaseMatrixGrid, PurchaseMatrixSuppliers } from '../components/PurchaseMatrixViews';
import '../styles/purchase-matrix.css';
import { useLayer } from '../hooks/useLayer';
import { sortMatrixProducts, validMatrixPeriod } from '../utils/purchaseMatrixUnits';
import type { QuantityAnalysis } from '../types';
import type {
  PurchaseMatrixResponse,
  PurchaseMatrixGranularity,
  PurchaseMatrixCellSlip,
  PurchaseMatrixCoverage,
  PurchaseMatrixBreakdownRow,
  PurchaseMatrixMisfiledWarning,
  PurchaseMatrixSupplierRow,
} from '../types';
import { buildHistoryUrl } from '../utils/historyLinks';
import { DateField } from '../components/ui';
import SelectField from '../components/ui/SelectField';

type Metric = 'weight' | 'amount' | 'unitPrice';

function todayStr(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function daysAgoStr(n: number): string {
  const d = new Date();
  d.setDate(d.getDate() - n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const GRANULARITIES: { value: PurchaseMatrixGranularity; labelKey: TranslationKey }[] = [
  { value: 'day', labelKey: 'purchaseMatrix.granularity.day' },
  { value: 'week', labelKey: 'purchaseMatrix.granularity.week' },
  { value: 'month', labelKey: 'purchaseMatrix.granularity.month' },
  { value: 'year', labelKey: 'purchaseMatrix.granularity.year' },
];

const PRESETS: { value: PeriodPreset; labelKey: TranslationKey }[] = [
  { value: 'thisMonth', labelKey: 'purchaseMatrix.preset.thisMonth' },
  { value: 'lastMonth', labelKey: 'purchaseMatrix.preset.lastMonth' },
  { value: 'thisYear', labelKey: 'purchaseMatrix.preset.thisYear' },
  { value: 'last30', labelKey: 'purchaseMatrix.preset.last30' },
];

/** CSV に書く粒度の呼び名。画面の言語に関わらず固定の日本語（`purchaseMatrixCsv.ts` の規約） */
const GRANULARITY_CSV_LABEL: Record<PurchaseMatrixGranularity, string> = {
  day: '日', week: '週', month: '月', year: '年',
};

/**
 * 仕入記録(設計 §B)。Excel「仕入統計」と同じ升目レイアウト
 * (行=期間・列=品目)を出納帳から自動集計する。
 *
 * <p>画面の言葉は「在庫」ではなく「仕入れた量」——この数値は入ってきた累計であって
 * 売った分を引いた残高ではない(設計 §B-5)。</p>
 */
export default function PurchaseMatrixPage() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const [dateFrom, setDateFrom] = useState(daysAgoStr(13));
  const [dateTo, setDateTo] = useState(todayStr());
  const [granularity, setGranularity] = useState<PurchaseMatrixGranularity>('day');
  const [metric, setMetric] = useState<Metric>('weight');
  const [data, setData] = useState<PurchaseMatrixResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [breakdown, setBreakdown] = useState<PurchaseMatrixBreakdownRow[]>([]);
  const [coverage, setCoverage] = useState<PurchaseMatrixCoverage | null>(null);
  const [misfiled, setMisfiled] = useState<PurchaseMatrixMisfiledWarning | null>(null);
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const beforePrint = () => flushSync(() => setPrinting(true));
    const afterPrint = () => setPrinting(false);
    window.addEventListener('beforeprint', beforePrint);
    window.addEventListener('afterprint', afterPrint);
    return () => { window.removeEventListener('beforeprint', beforePrint); window.removeEventListener('afterprint', afterPrint); };
  }, []);
  const [pendingExpanded, setPendingExpanded] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);
  const [view, setView] = useState<'matrix' | 'supplier'>('matrix');
  const [suppliers, setSuppliers] = useState<PurchaseMatrixSupplierRow[]>([]);
  const [groupByCategory, setGroupByCategory] = useState(false);
  const [productQuery, setProductQuery] = useState('');
  const [sortBy, setSortBy] = useState<'amount' | 'weight'>('amount');
  const [sortUnit, setSortUnit] = useState('');
  const [loadError, setLoadError] = useState<string | null>(null);
  const [extraErrors, setExtraErrors] = useState<string[]>([]);
  const [extrasLoading, setExtrasLoading] = useState(false);
  // 最高指示 111 ④: どの期間（と粒度）の主表・付帯が返り終わったか。今の期間と一致するまでは骨架を出す
  // （loading フラグは effect で立つので、期間を変えた直後の 1 描画は古い false のまま —— 鍵で判定する）
  const [mainDoneKey, setMainDoneKey] = useState<string | null>(null);
  const [extrasDoneKey, setExtrasDoneKey] = useState<string | null>(null);
  const [quantityCoverage, setQuantityCoverage] = useState<QuantityAnalysis | null>(null);
  const [customerId, setCustomerId] = useState<number | null>(null);
  useLayer('purchase-matrix:customer', customerId !== null);
  const [removeConfirm, setRemoveConfirm] = useState<PurchaseMatrixCellSlip | null>(null);
  const [drillError, setDrillError] = useState<string | null>(null);
  const [drillRequest, setDrillRequest] = useState<{ product: string; row: PurchaseMatrixResponse['rows'][number] } | null>(null);
  const mainEpoch = useRef(0); const extraEpoch = useRef(0); const drillEpoch = useRef(0);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; mainEpoch.current += 1; extraEpoch.current += 1; drillEpoch.current += 1; };
  }, []);
  const [drillProduct, setDrillProduct] = useState<{ label: string; from: string; to: string } | null>(null);
  const [drillRows, setDrillRows] = useState<PurchaseMatrixCellSlip[]>([]);
  const [drillLoading, setDrillLoading] = useState(false);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const drillPanelRef = useRef<HTMLElement>(null);
  const removeDialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!drillProduct) return;
    drillPanelRef.current?.scrollIntoView?.({ block: 'start', behavior: 'auto' });
    drillPanelRef.current?.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
  }, [drillProduct]);
  useEffect(() => {
    if (removeConfirm) removeDialogRef.current?.querySelector<HTMLTextAreaElement>('textarea')?.focus();
  }, [removeConfirm]);

  const periodValid = validMatrixPeriod(dateFrom, dateTo);
  const mainKey = `${dateFrom}|${dateTo}|${granularity}`;
  const extrasKey = `${dateFrom}|${dateTo}`;
  const settled = !periodValid || (mainDoneKey === mainKey && extrasDoneKey === extrasKey);
  const load = useCallback(async () => {
    const epoch = ++mainEpoch.current;
    setData(null); setLoadError(null);
    if (!validMatrixPeriod(dateFrom, dateTo)) { setLoading(false); return; }
    setLoading(true);
    try {
      const res = await purchaseMatrixApi.getMatrix(dateFrom, dateTo, granularity);
      if (alive.current && epoch === mainEpoch.current) setData(res.data);
    } catch (error) {
      if (alive.current && epoch === mainEpoch.current) setLoadError(getApiErrorMessage(error, t('purchaseMatrix.loadFailed')));
    } finally {
      if (alive.current && epoch === mainEpoch.current) {
        setLoading(false);
        setMainDoneKey(`${dateFrom}|${dateTo}|${granularity}`);
      }
    }
  }, [dateFrom, dateTo, granularity, t]);
  useEffect(() => { void load(); }, [load]);

  const loadExtras = useCallback(async () => {
    const epoch = ++extraEpoch.current;
    setBreakdown([]); setCoverage(null); setMisfiled(null); setSuppliers([]); setQuantityCoverage(null); setExtraErrors([]);
    if (!validMatrixPeriod(dateFrom, dateTo)) { setExtrasLoading(false); return; }
    setExtrasLoading(true);
    const request = async <T,>(label: string, fetch: () => Promise<{ data: T }>, apply: (value: T) => void) => {
      try {
        const response = await fetch();
        if (alive.current && epoch === extraEpoch.current) apply(response.data);
      } catch {
        if (alive.current && epoch === extraEpoch.current) setExtraErrors(previous => [...previous, label]);
      }
    };
    await Promise.all([
      request(t('matrixUnits.breakdown'), () => purchaseMatrixApi.getBreakdown(dateFrom, dateTo), setBreakdown),
      request(t('matrixUnits.coverage'), () => purchaseMatrixApi.getCoverage(dateFrom, dateTo), setCoverage),
      request(t('matrixUnits.misfiled'), () => purchaseMatrixApi.getMisfiled(dateFrom, dateTo), setMisfiled),
      request(t('matrixUnits.suppliers'), () => purchaseMatrixApi.getSuppliers(dateFrom, dateTo), setSuppliers),
      request(t('matrixUnits.quantityCoverage'), () => cashApi.getLedgerQuantitySummary(dateFrom, dateTo), setQuantityCoverage),
    ]);
    if (alive.current && epoch === extraEpoch.current) {
      setExtrasLoading(false);
      setExtrasDoneKey(`${dateFrom}|${dateTo}`);
    }
  }, [dateFrom, dateTo, t]);
  useEffect(() => { void loadExtras(); }, [loadExtras]);
  const refresh = useRef({ load, loadExtras });
  refresh.current = { load, loadExtras };

  // 升目のクリック元セルは表示中の [dateFrom, dateTo] の外まで含みうる(週/月/年粒度は
  // バックエンドが暦の境界へ外側丸めするため)。その升目が丸ごと無関係になった時点で
  // ドリルダウンパネルを畳む — フィルタを変えたのに古いバケットの明細が残るのを防ぐ。
  useEffect(() => {
    drillEpoch.current += 1;
    setDrillProduct(null); setDrillRequest(null); setDrillError(null);
    setDrillRows([]); setDrillLoading(false); setRemoveConfirm(null);
    setPendingExpanded(false);
  }, [dateFrom, dateTo, granularity]);

  const openDrilldown = useCallback(async (product: string, row: PurchaseMatrixResponse['rows'][number]) => {
    // row.bucketStart/bucketEnd はバックエンドの bucketBounds() が暦単位(週/月/年)へ
    // 外側丸めした期間で、画面が選択中の [dateFrom, dateTo] より広いことがある。
    // 升目の合計(findMatrixRows)は選択範囲に clip 済みなので、ドリルダウンも同じ範囲へ
    // 収めないと「表示された合計に含まれない明細」が出て、しかも削除できてしまう。
    const clampedFrom = row.bucketStart < dateFrom ? dateFrom : row.bucketStart;
    const clampedTo = row.bucketEnd > dateTo ? dateTo : row.bucketEnd;
    const epoch = ++drillEpoch.current;
    setFullscreen(false);
    setDrillRequest({ product, row }); setDrillRows([]); setDrillError(null);
    setDrillProduct({ label: `${row.bucketLabel} · ${product}`, from: clampedFrom, to: clampedTo });
    setDrillLoading(true);
    try {
      const res = await purchaseMatrixApi.getCellSlips(clampedFrom, clampedTo, product);
      if (alive.current && epoch === drillEpoch.current) setDrillRows(res.data);
    } catch (err) {
      if (alive.current && epoch === drillEpoch.current) setDrillError(getApiErrorMessage(err, t('purchaseMatrix.drilldownFailed')));
    } finally {
      if (alive.current && epoch === drillEpoch.current) setDrillLoading(false);
    }
  }, [t, dateFrom, dateTo]);

  const handleDrillRemove = useCallback(async (entryId: number, reason: string) => {
    setRemoveConfirm(null);
    setRemovingId(entryId);
    try {
      const res = await cashApi.cancelLedgerEntry(entryId, reason);
      if (!alive.current) return;
      if (res.data?.warning) toast.warning(res.data.warning, { duration: 12000 });
      toast.success(t('purchaseMatrix.drilldownRemoved'));
      setDrillRows((rows) => rows.filter((r) => r.entryId !== entryId));
      void refresh.current.load();
      void refresh.current.loadExtras();
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('purchaseMatrix.drilldownRemoveFailed')));
    } finally {
      if (alive.current) setRemovingId(null);
    }
  }, [t]);

  // 全画面の出口。IME 変換中の Escape は拾わない(既存の Modal と同じ守衛)
  useEffect(() => {
    if (!fullscreen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.isComposing) setFullscreen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreen]);

  const applyPreset = useCallback((preset: PeriodPreset) => {
    const range = periodPresetRange(preset, new Date());
    setDateFrom(range.dateFrom);
    setDateTo(range.dateTo);
  }, []);

  const handleCsvExport = useCallback(() => {
    if (!data) return;
    const csv = buildPurchaseMatrixCsv({
      periodLabel: `${dateFrom} 〜 ${dateTo}`,
      granularityLabel: GRANULARITY_CSV_LABEL[granularity],
      data,
      breakdown,
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = purchaseMatrixCsvFileName(dateFrom, dateTo);
    a.click();
    URL.revokeObjectURL(url);
  }, [data, breakdown, dateFrom, dateTo, granularity]);

  /**
   * 実際に列として出す品目。検索と並べ替えはここ1箇所で決める。
   *
   * <p>⚠️ 列を絞っても<b>合計行・総量カードは絞らない</b> —— 表示を絞った瞬間に総額まで
   * 変わると「いくら仕入れたか」が検索欄の状態に依存してしまう。絞るのは見え方だけ。</p>
   */
  const visibleProducts = useMemo(() => {
    const all = data?.products ?? [];
    const q = productQuery.trim().toLowerCase();
    const filtered = q ? all.filter((p) => p.toLowerCase().includes(q)) : all;
    if (sortBy === 'amount') return filtered; // 後端が金額降順で返している(裁定14)
    return sortMatrixProducts(filtered, data?.productTotals ?? [], sortUnit);
  }, [data, productQuery, sortBy, sortUnit]);

  /** 分類でまとめるときの列。カテゴリ合計は後端が計算済み(前端で足さない) */
  const visibleCategories = useMemo(() => {
    const cats = data?.categoryTotals ?? [];
    const shown = new Set(visibleProducts);
    const filtered = productQuery.trim() ? cats.filter(category => category.products.some(product => shown.has(product))) : cats;
    if (sortBy === 'amount') return filtered;
    const names = sortMatrixProducts(filtered.map(category => category.category), filtered.map(category => ({ ...category, productName: category.category })), sortUnit);
    const byName = new Map(filtered.map(category => [category.category, category]));
    return names.map(name => byName.get(name)!);
  }, [data, productQuery, visibleProducts, sortBy, sortUnit]);

  const availableUnits = useMemo(() => [...new Set((data?.productTotals ?? []).flatMap(total =>
    total.quantityBreakdown?.quantities.map(row => row.unit) ?? []))].sort(), [data]);
  const effectiveSortUnit = availableUnits.includes(sortUnit) ? sortUnit : '';
  const grand = data?.grand;

  return (
    <div className="system-page" data-system-page="PurchaseMatrixPage">
      {printing && data && createPortal(<PurchaseMatrixPrint data={data} dateFrom={dateFrom} dateTo={dateTo}
        products={visibleProducts} categories={visibleCategories} grouped={groupByCategory} view={view}
        suppliers={suppliers} breakdown={breakdown} coverage={coverage} misfiled={misfiled} pendingExpanded={pendingExpanded}
        missingDetailSlips={quantityCoverage?.quantityBreakdown?.missingDetailSlips ?? 0}
        extrasUnavailable={extrasLoading || extraErrors.length > 0} drill={drillProduct} drillRows={drillRows}
        drillUnavailable={drillLoading || !!drillError} />, document.body)}
      <PageHeader title={t('purchaseMatrix.title')} subtitle={t('purchaseMatrix.subtitle')} />
      <div className="px-4 pb-4 md:px-6 md:pb-6 space-y-4 purchase-matrix-print-root">
        {/* 総量ヒーローカード(裁定16: 表の中ではなく画面最上部に置く) */}
        <div className="rounded-xl border border-line accent-blue-border bg-surface-card px-4 py-4 flex flex-wrap items-start gap-x-6 gap-y-4">
          {/* 最高指示 111 ④: 総量・総額・記入率は期間のデータが揃うまで同じ大きさの骨架（日付の欄は普通に出す） */}
          {settled ? <>
              <div>
                <div className="system-caption text-sm text-content-secondary">{t('matrixUnits.quantity')}</div>
                <div className="system-number text-2xl font-semibold text-content tabular-nums">
                  <QuantityBreakdownView breakdown={grand?.quantityBreakdown} />
                </div>
              </div>
              <div className="min-w-0">
                <div className="system-caption text-sm text-content-secondary">{t('purchaseMatrix.grandAmount')}</div>
                <div className="system-number text-lg font-semibold text-content tabular-nums">
                  {grand ? formatYen(grand.totalAmount) : '—'}
                </div>
                {grand && <p className="mt-1 text-sm text-content-secondary">{t('purchaseMatrix.lineCount', { count: grand.totalCount })}</p>}
              </div>
              {grand?.prevPeriodDeltaPct != null && (
                <div className="min-w-0">
                  <div className="system-caption text-sm text-content-secondary">{t('purchaseMatrix.prevPeriodDelta')}</div>
                  <div className={`system-number text-lg font-semibold tabular-nums ${grand.prevPeriodDeltaPct < 0 ? 'accent-red' : 'accent-green'}`}>
                    {grand.prevPeriodDeltaPct > 0 ? '+' : ''}{grand.prevPeriodDeltaPct}%
                  </div>
                </div>
              )}
              {/*
                未記入の差額をここに置く理由: この画面の総額は「出納帳へ記入済みのみ」の口径だが、
                /reports と Excel 原表は「印刷済も数える」口径で、同じ「今月の仕入」に二つの数がある。
                差額(＝まだ記入されていない伝票)を総額の真横に出しておかないと、
                二つの数が食い違ったときに「どちらかが壊れている」と読まれる。
              */}
              {coverage && (
                <div className="system-caption text-sm text-content-tertiary text-right">
                  {t('purchaseMatrix.coverage', { covered: coverage.coveredDays, total: coverage.totalDays })}
                  {coverage.missingDays > 0 && (
                    <button
                      type="button"
                      onClick={() => setPendingExpanded((v) => !v)}
                      className="system-action min-h-touch block ml-auto accent-amber underline decoration-dotted hover:opacity-80"
                    >
                      {t('purchaseMatrix.coverageMissing', { missing: coverage.missingDays })}
                    </button>
                  )}
                  {coverage.pendingCount > 0 && (
                    <div className="accent-amber">
                      {t('purchaseMatrix.pendingAmount', {
                        count: coverage.pendingCount,
                        amount: formatYen(coverage.pendingAmount),
                      })}
                    </div>
                  )}
                </div>
              )}
          </> : <>
            <div className="space-y-1" data-load-gate="skeleton"><Skeleton className="h-4 w-16" /><Skeleton className="h-8 w-40" /></div>
            <div className="space-y-1" data-load-gate="skeleton"><Skeleton className="h-4 w-20" /><Skeleton className="h-6 w-32" /><Skeleton className="h-4 w-16" /></div>
          </>}
          <div className="ml-auto flex max-w-full flex-col gap-1">
            <span className="system-label text-content-secondary">{t('purchaseMatrix.dateFrom')} 〜 {t('purchaseMatrix.dateTo')}</span>
            <DateField kind="range" size="l" from={dateFrom} to={dateTo} max={todayStr()}
              ariaLabelFrom={t('purchaseMatrix.dateFrom')} ariaLabelTo={t('purchaseMatrix.dateTo')}
              onChange={r => { setDateFrom(r.from); setDateTo(r.to); }} />
          </div>
        </div>

        {pendingExpanded && coverage && (coverage.pendingSlips?.length ?? 0) > 0 && (
          <div className="system-panel rounded-xl border border-line bg-surface-card p-3 space-y-1.5">
            <div className="system-caption text-sm font-medium text-content-secondary">
              {t('purchaseMatrix.lineCount', { count: coverage.pendingCount })}
              {' · '}
              {formatYen(coverage.pendingAmount)}
            </div>
            {coverage.pendingSlips.map((slip) => (
              <button
                key={slip.slipId}
                type="button"
                onClick={() => navigate(pendingSlipHref(slip))}
                data-matrix-value-button
                className="system-action min-h-touch w-full flex items-center gap-2 px-2.5 py-1.5 max-md:min-h-touch rounded-md border border-line hover:border-amber-300 hover:bg-surface-hover text-left transition-colors"
              >
                <span className="system-caption text-sm font-mono text-content-tertiary shrink-0">No.{slip.slipNo}</span>
                <span className="text-base text-content break-words min-w-0 flex-1">
                  {slip.customerName || t('ledger.list.noCustomerName')}
                </span>
                <span className="system-caption text-sm text-content-tertiary shrink-0 hidden sm:inline">
                  {slip.printedAt.slice(0, 10)}
                </span>
                <span className="system-number text-sm font-semibold text-content tabular-nums shrink-0">
                  {formatYen(slip.totalAmount)}
                </span>
              </button>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-line overflow-hidden">
            <button
              type="button"
              onClick={() => setMetric('weight')}
              className={`system-action min-h-touch px-3 py-1.5 text-sm font-semibold ${metric === 'weight' ? 'bg-blue-600 text-white' : 'text-content-secondary hover:bg-surface-hover'}`}
            >
              {t('matrixUnits.quantity')}
            </button>
            <button
              type="button"
              onClick={() => setMetric('amount')}
              className={`system-action min-h-touch px-3 py-1.5 text-sm font-semibold border-l border-line ${metric === 'amount' ? 'bg-blue-600 text-white' : 'text-content-secondary hover:bg-surface-hover'}`}
            >
              {t('purchaseMatrix.metric.amount')}
            </button>
            <button
              type="button"
              onClick={() => setMetric('unitPrice')}
              className={`system-action min-h-touch px-3 py-1.5 text-sm font-semibold border-l border-line ${metric === 'unitPrice' ? 'bg-blue-600 text-white' : 'text-content-secondary hover:bg-surface-hover'}`}
            >
              {t('purchaseMatrix.metric.unitPrice')}
            </button>
          </div>
          <div className="inline-flex rounded-md border border-line overflow-hidden">
            {PRESETS.map((p) => (
              <button
                key={p.value}
                type="button"
                onClick={() => applyPreset(p.value)}
                className="system-action min-h-touch px-3 py-1.5 text-sm font-semibold text-content-secondary border-l border-line first:border-l-0 hover:bg-surface-hover"
              >
                {t(p.labelKey)}
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button
              type="button"
              onClick={handleCsvExport}
              disabled={!data}
              className="system-action min-h-touch px-3 py-1.5 text-sm font-semibold rounded-md border border-line text-content-secondary hover:bg-surface-hover disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {t('purchaseMatrix.csvExport')}
            </button>
            <button
              type="button"
              onClick={() => printWithTitle(purchaseMatrixPrintTitle(dateFrom, dateTo))}
              disabled={!data}
              className="system-action min-h-touch px-3 py-1.5 text-sm font-semibold rounded-md border border-line text-content-secondary hover:bg-surface-hover disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {t('purchaseMatrix.print')}
            </button>
            <button
              type="button"
              onClick={() => setFullscreen((v) => !v)}
              className="system-action min-h-touch px-3 py-1.5 text-sm font-semibold rounded-md border border-line text-content-secondary hover:bg-surface-hover"
            >
              {fullscreen ? t('purchaseMatrix.exitFullscreen') : t('purchaseMatrix.fullscreen')}
            </button>
          </div>
        </div>

        {/*
          9/1 のアーカイブ退避より前を指定したときだけ出す。無言で空表を返すと
          利用者は不具合と読む（Excel には 2025-09〜2026-08 の1年分がある）。
        */}
        {crossesArchiveFloor(dateFrom) && (
          <div className="system-caption rounded-lg border accent-amber-border accent-amber-bg px-3 py-2 text-sm accent-amber">
            {t('purchaseMatrix.archiveNotice', { date: ARCHIVE_FLOOR_DATE })}
          </div>
        )}

        {/*
          二重計上の疑い。/ledger は同じ行を「要人手確認」と出すのに、この画面は黙って
          総量に入れていた(V19 の ¥5.55億 誤計上と同じ形)。2種類は意味が違うので分けて出す。
          訂正はここではできない —— 出納帳側の既存経路へ誘導する。
        */}
        {/* 付帯（misfiled）は主表と同時に一度で出す（最高指示 111 ④）。期間を変えたら下の表と一緒に描き直す */}
        {settled && misfiled && (misfiled.includedCount > 0 || misfiled.excludedCount > 0) && (
          <div className="system-caption rounded-lg border accent-amber-border accent-amber-bg px-3 py-2 text-sm accent-amber space-y-0.5">
            {misfiled.includedCount > 0 && (
              <div className="font-semibold">
                {t('purchaseMatrix.misfiledIncluded', {
                  count: misfiled.includedCount,
                  amount: formatYen(misfiled.includedAmount),
                })}
              </div>
            )}
            {misfiled.excludedCount > 0 && (
              <div>
                {t('purchaseMatrix.misfiledExcluded', {
                  count: misfiled.excludedCount,
                  amount: formatYen(misfiled.excludedAmount),
                })}
              </div>
            )}
            <div className="text-content-tertiary">{t('purchaseMatrix.misfiledHint')}</div>
          </div>
        )}

        <p className="text-sm leading-relaxed text-content-secondary">{t('matrixUnits.rules')}</p>

        <div className="flex flex-wrap items-center gap-2">
          {/* 升目 ⇄ 仕入先別。同じ期間・同じ口径を別の切り口で見るだけ */}
          <div className="inline-flex rounded-md border border-line overflow-hidden">
            <button
              type="button"
              onClick={() => setView('matrix')}
              className={`system-action min-h-touch px-3 py-1.5 text-sm font-semibold ${view === 'matrix' ? 'bg-blue-600 text-white' : 'text-content-secondary hover:bg-surface-hover'}`}
            >
              {t('purchaseMatrix.view.matrix')}
            </button>
            <button
              type="button"
              onClick={() => setView('supplier')}
              className={`system-action min-h-touch px-3 py-1.5 text-sm font-semibold border-l border-line ${view === 'supplier' ? 'bg-blue-600 text-white' : 'text-content-secondary hover:bg-surface-hover'}`}
            >
              {t('purchaseMatrix.view.supplier')}
            </button>
          </div>
          {view === 'matrix' && (
            <>
              <label className="system-label system-choice inline-flex items-center gap-1.5 text-sm text-content-secondary max-md:min-h-touch">
                <input
                  type="checkbox"
                  checked={groupByCategory}
                  onChange={(e) => setGroupByCategory(e.target.checked)}
                />
                {t('purchaseMatrix.groupByCategory')}
              </label>
              <input
                type="search"
                value={productQuery}
                onChange={(e) => setProductQuery(e.target.value)}
                placeholder={t('purchaseMatrix.search')}
                className="system-field min-h-touch text-base rounded-md border border-line px-3 py-2 bg-surface-input w-full md:w-64"
              />
              <SelectField
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'amount' | 'weight')}
                aria-label={t('purchaseMatrix.sortByAmount')}
                className="system-field min-h-touch text-base rounded-md border border-line px-2 py-1 bg-surface-input text-content-secondary"
              >
                <option value="amount">{t('purchaseMatrix.sortByAmount')}</option>
                <option value="weight">{t('matrixUnits.sortQuantity')}</option>
              </SelectField>
              {sortBy === 'weight' && <label className="system-label flex flex-wrap items-center gap-2">
                {t('matrixUnits.sortUnit')}
                <SelectField value={effectiveSortUnit} onChange={event => setSortUnit(event.target.value)} className="system-field min-h-touch min-w-[140px] text-base" aria-label={t('matrixUnits.sortUnit')}>
                  <option value="">{t('matrixUnits.chooseUnit')}</option>
                  {availableUnits.map(unit => <option key={unit} value={unit}>{unit}</option>)}
                </SelectField>
              </label>}

            </>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-md border border-line overflow-hidden">
            {GRANULARITIES.map((g) => (
              <button
                key={g.value}
                type="button"
                onClick={() => setGranularity(g.value)}
                className={`system-action min-h-touch px-3 py-1.5 text-sm font-semibold border-l border-line first:border-l-0 ${
                  granularity === g.value ? 'bg-blue-600 text-white' : 'text-content-secondary hover:bg-surface-hover'
                }`}
              >
                {t(g.labelKey)}
              </button>
            ))}
          </div>
        </div>

        {/* 最高指示 111 ④: 主表と付帯（内訳・記入率・取引先・数量）が全部返るまで骨架。期間・粒度を変えたら
            この区画ごと描き直す（resetKey）—— 以前も期間を変えると表が丸ごと「読み込み中」に換わっていたので、
            警告だけ留位置にするより区画ごとの骨架のほうが跳ねない。
            区画の中の文は: 期間不正・読込中・読込失敗は表の代わりに出る（replace）。付帯の失敗は描画の時点で決まり、
            後で変わるのは利用者の「再試行」・明細の取消の後だけ（initial）。 */}
        <LoadGate settled={settled} resetKey={mainKey} testId="purchase-matrix-skeleton" skeleton={<div className="space-y-4">
          <Skeleton className="h-64 rounded-lg" />
          <div className="grid gap-3 md:grid-cols-3">{[1, 2, 3].map(i => <Skeleton key={i} className="h-36 rounded-xl" />)}</div>
        </div>}>
        <div className="space-y-4">
          {!periodValid && <p role="alert" data-no-jump="replace" className="rounded-lg border border-line p-4 text-base accent-red">{t('matrixUnits.invalidDates')}</p>}
          {loading && <p role="status" data-no-jump="replace" className="p-4 text-base text-content-secondary">{t('purchaseMatrix.loading')}</p>}
          {loadError && <div role="alert" data-no-jump="replace" className="rounded-lg border border-line p-4 space-y-2"><p>{loadError}</p><button type="button" className="system-action min-h-touch border border-line rounded-lg px-4" onClick={() => void load()}>{t('matrixUnits.retry')}</button></div>}
          {extraErrors.length > 0 && <div role="alert" data-no-jump="initial" className="rounded-lg border border-line p-4 space-y-2"><p>{t('matrixUnits.extrasError')} {extraErrors.join(' / ')}</p>
            <button type="button" disabled={extrasLoading} className="system-action min-h-touch border border-line rounded-lg px-4" onClick={() => void loadExtras()}>{t('matrixUnits.retry')}</button></div>}
          {quantityCoverage?.quantityBreakdown && quantityCoverage.quantityBreakdown.missingDetailSlips > 0 && <p className="rounded-lg border border-line p-4 text-sm text-content-secondary">{t('matrixUnits.partialMissing', { count: quantityCoverage.quantityBreakdown.missingDetailSlips })}</p>}
          {view === 'supplier' && !extrasLoading && <PurchaseMatrixSuppliers suppliers={suppliers} onCustomer={setCustomerId} />}
          {view === 'matrix' && data && <PurchaseMatrixGrid data={data} products={visibleProducts} categories={visibleCategories}
            grouped={groupByCategory} metric={metric} fullscreen={fullscreen} onExitFullscreen={() => setFullscreen(false)} onDrilldown={openDrilldown} />}

          {breakdown.length > 0 && <section className="grid gap-3 md:grid-cols-3" aria-label={t('matrixUnits.breakdown')}>
            {breakdown.map(row => <article key={row.paymentMethod} className="rounded-xl border border-line p-4 space-y-3 bg-surface-card">
              <h2 className="font-semibold">{t(`purchaseMatrix.payment.${row.paymentMethod}` as never)}</h2>
              <p className="text-lg font-semibold tabular-nums [overflow-wrap:anywhere]">{formatYen(row.totalAmount)}</p>
              <QuantityBreakdownView breakdown={row.quantityBreakdown} compact />
              <UnitAverageView averages={row.unitAverages} excluded={row.excludedAmounts} />
            </article>)}
          </section>}
        </div>
        </LoadGate>

        {drillProduct && <section ref={drillPanelRef} className="rounded-xl border border-line bg-surface-card p-4 space-y-3" data-testid="purchase-matrix-drilldown">
          <div className="flex items-start justify-between gap-3"><h2 tabIndex={-1} className="text-lg font-semibold break-words">{drillProduct.label}</h2>
            <button type="button" className="system-action min-h-touch shrink-0" onClick={() => { drillEpoch.current += 1; setDrillProduct(null); setDrillRows([]); }} aria-label={t('matrixUnits.closeDetail')}>{t('ui.common.close')}</button></div>
          {drillLoading ? <p role="status" className="text-base text-content-secondary">{t('purchaseMatrix.loading')}</p>
            : drillError ? <div role="alert"><p>{drillError}</p><button type="button" className="system-action min-h-touch" onClick={() => drillRequest && void openDrilldown(drillRequest.product, drillRequest.row)}>{t('matrixUnits.retry')}</button></div>
              : drillRows.length === 0 ? <p className="text-base text-content-secondary">{t('purchaseMatrix.drilldownEmpty')}</p>
                : drillRows.map((row, index) => <article key={`${row.entryId}:${index}`} className="border-t border-line pt-3 flex flex-col gap-2 md:flex-row md:items-start">
                  <button type="button" onClick={() => navigate(buildHistoryUrl({ slipNo: row.slipNo }))} data-matrix-value-button className="system-action min-h-touch flex-1 min-w-0 text-left space-y-2 px-2 py-2 rounded-lg hover:bg-surface-hover">
                    <span className="block text-sm text-content-secondary">{row.entryDate} · No.{row.slipNo}{row.paymentMethod && ` · ${t(`purchaseMatrix.payment.${row.paymentMethod}` as never)}`}</span>
                    <span className="block font-semibold break-words">{row.customerName || t('ledger.list.noCustomerName')}</span>
                    <span className="flex flex-wrap justify-between gap-3 text-base tabular-nums"><span>{row.netWeight === 0 ? '—' : `${row.netWeight.toLocaleString('ja-JP', { maximumFractionDigits: 2 })} ${row.recordedUnit?.trim() || 'kg'}`}</span><strong>{formatYen(row.amount)}</strong></span>
                  </button>
                  <button type="button" onClick={() => setRemoveConfirm(row)} disabled={removingId !== null} className="system-action min-h-touch px-4 self-end border border-line rounded-lg disabled:opacity-40">{t('purchaseMatrix.drilldownRemove')}</button>
                </article>)}
        </section>}
        {customerId !== null && <CustomerDetailModal layerToken="purchase-matrix:customer" customerId={customerId} onClose={() => setCustomerId(null)} />}
        {removeConfirm && <div ref={removeDialogRef}><LedgerCancelReasonDialog title={t('matrixUnits.removeTitle')}
          summary={t('matrixUnits.removeMessage', { date: removeConfirm.entryDate, slipNo: removeConfirm.slipNo,
            customer: removeConfirm.customerName || t('ledger.list.noCustomerName'), amount: formatYen(removeConfirm.amount) })}
          confirmText={t('purchaseMatrix.drilldownRemove')} onCancel={() => setRemoveConfirm(null)}
          onConfirm={(reason) => void handleDrillRemove(removeConfirm.entryId, reason)} /></div>}

      </div>
    </div>
  );
}
