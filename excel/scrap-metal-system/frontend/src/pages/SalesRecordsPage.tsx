import { useState, useEffect, useCallback, useMemo, useRef, type ReactNode } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../api/client';
import { slipApi } from '../api/slips';
import { customerApi } from '../api/customers';
import type { Customer } from '../types';
import { salesRecordApi, type SalesRecordRow, type SalesRecordSummary, type SalesByCustomer,
  type SalesByProduct, type SalesMonthlyPoint, type SalesWarnings, type SalesPeriodParams } from '../api/salesRecords';
import { fiscalYearOf, salesRowsToCsv, salesCsvFileName, salesSlipHref } from '../utils/salesRecords';
import { salesDate } from '../utils/salesRecordDisplay';
import { formatYen } from '../utils/money';
import { useAuthStore } from '../stores/useAuthStore';
import { useI18n } from '../i18n/useI18n';
import { Card } from '../components/ui';
import Modal from '../components/ui/Modal';
import Segmented from '../components/ui/Segmented';
import Skeleton from '../components/ui/Skeleton';
import ConfirmDialog from '../components/ConfirmDialog';
import PageHeader from '../components/PageHeader';
import QuantityBreakdownView from '../components/QuantityBreakdownView';
import { SalesRecordRows, SalesCustomerRows, SalesProductRows, SalesMonthlyRows, SalesTaxAverages } from '../components/SalesRecordViews';
import SelectField from '../components/ui/SelectField';
import { useLayer } from '../hooks/useLayer';
import SalesInspectionSheet, { type ExcelSlotHandle, type ExcelSlotInfo, type InspectionVoidTarget, type LedgerSearchInfo } from '../components/sales/SalesInspectionSheet';
import { ExcelLedgerSlot } from '../components/sales/ExcelLedger';
import { ledgerSearchKey, parseLedgerSearch, type LedgerSearch } from '../utils/saleLedgerSearch';

// 裁定 261〔仮番〕: 画面は仕切書の一覧（SalesInspectionSheet）だけ。年度の数字・明細行・買主別・品目別・月次は
// 「集計」の窓の中の 5 枚（overview＝以前の数字の札・平均・確認事項）。旧 'check' は overview として読む
type ViewMode = 'overview' | 'rows' | 'customer' | 'product' | 'monthly';
const VIEWS: ViewMode[] = ['overview', 'rows', 'customer', 'product', 'monthly'];
type MoreAction = 'csv' | 'shortcuts' | 'help';
const MONTHS = [9, 10, 11, 12, 1, 2, 3, 4, 5, 6, 7, 8];
const SIZE = 100;
const VIEW_STATE_KEY = 'sales-records-view-v1';
/** 打ち終わりを待つ時間（1 字ごとに全期間を探さない）。Enter は待たずに探す */
const SEARCH_DELAY_MS = 350;
const action = 'min-h-touch min-w-touch rounded-lg px-3 py-2 text-base font-medium focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400 disabled:opacity-40';
const field = 'min-h-touch min-w-0 rounded-lg border border-line bg-surface-input px-3 py-2 text-base text-content focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400';

type SalesRecordViewState = {
  fiscalYear: number;
  month: number | null;
  view: ViewMode;
  page: number;
  customerId: number | null;
  productName: string | null;
};

function restoreViewState(thisFy: number, storageKey: string): SalesRecordViewState {
  const fallback: SalesRecordViewState = {
    fiscalYear: thisFy, month: null, view: 'overview', page: 0, customerId: null, productName: null,
  };
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return fallback;
    const saved = JSON.parse(raw) as Partial<SalesRecordViewState>;
    const fiscalYears = [thisFy + 1, thisFy, thisFy - 1, thisFy - 2, thisFy - 3];
    return {
      fiscalYear: typeof saved.fiscalYear === 'number' && fiscalYears.includes(saved.fiscalYear)
        ? saved.fiscalYear : thisFy,
      month: saved.month === null || (typeof saved.month === 'number' && MONTHS.includes(saved.month))
        ? saved.month : null,
      view: typeof saved.view === 'string' && VIEWS.includes(saved.view as ViewMode)
        ? saved.view as ViewMode : 'overview',
      page: typeof saved.page === 'number' && Number.isSafeInteger(saved.page) && saved.page >= 0
        ? saved.page : 0,
      customerId: typeof saved.customerId === 'number' && Number.isSafeInteger(saved.customerId) && saved.customerId > 0
        ? saved.customerId : null,
      productName: typeof saved.productName === 'string' && saved.productName.trim()
        ? saved.productName : null,
    };
  } catch {
    return fallback;
  }
}

function SummaryCard({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return <Card className="min-w-0 p-4"><h2 className="text-sm font-medium text-content-secondary">{label}</h2>
    <div className="mt-2 text-xl font-semibold tabular-nums [overflow-wrap:anywhere]">{value}</div>
    {sub && <div className="mt-2 text-sm text-content-secondary">{sub}</div>}
  </Card>;
}

export default function SalesRecordsPage() {
  const { t, locale } = useI18n();
  const operatorName = useAuthStore(s => s.operatorName);
  const operatorId = useAuthStore(s => s.operatorId);
  const thisFy = fiscalYearOf(new Date());
  const viewStateKey = `${VIEW_STATE_KEY}:${operatorId ?? 'anonymous'}`;
  const restoredView = useRef(restoreViewState(thisFy, viewStateKey)).current;
  const [fiscalYear, setFiscalYear] = useState(restoredView.fiscalYear);
  const [month, setMonth] = useState<number | null>(restoredView.month);
  const [view, setView] = useState<ViewMode>(restoredView.view);
  const [statsOpen, setStatsOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // Excel 売鉄記録の席（裁定 307〔仮番〕）。中身は表が読み、押した時の動きは handle で表へ返す
  const [excelInfo, setExcelInfo] = useState<ExcelSlotInfo>({ state: 'loading', at: '', count: null });
  const excelHandleRef = useRef<ExcelSlotHandle | null>(null);
  // 窓は層の帳簿へ載せる。快捷键で抽屉の上に集計を開いたとき、抽屉が自分を最前面と思って
  // 同じ Escape で一緒に閉じていた（Modal 自身は帳簿に載らない・PR #1522 査読）
  useLayer('salesRecords:stats', statsOpen);
  useLayer('salesRecords:help', helpOpen);
  useLayer('salesRecords:shortcuts', shortcutsOpen);
  const [summary, setSummary] = useState<SalesRecordSummary | null>(null);
  const [rows, setRows] = useState<SalesRecordRow[]>([]);
  const [rowTotal, setRowTotal] = useState(0);
  const [page, setPage] = useState(restoredView.page);
  const [byCustomer, setByCustomer] = useState<SalesByCustomer[]>([]);
  const [byProduct, setByProduct] = useState<SalesByProduct[]>([]);
  const [monthly, setMonthly] = useState<SalesMonthlyPoint[]>([]);
  const [warnings, setWarnings] = useState<SalesWarnings | null>(null);
  const [loading, setLoading] = useState(false);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [warningsLoading, setWarningsLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [summaryError, setSummaryError] = useState('');
  const [warningsError, setWarningsError] = useState('');
  const [voidTarget, setVoidTarget] = useState<(InspectionVoidTarget & { from: 'sheet' | 'lines' }) | null>(null);
  const [sheetGeneration, setSheetGeneration] = useState(0);
  const [voidLoading, setVoidLoading] = useState(false);
  const voidInFlight = useRef(false);
  const voidDialog = useRef<HTMLDivElement>(null);
  const [exporting, setExporting] = useState(false);
  const exportInFlight = useRef(false);
  const mounted = useRef(true);
  const [salesPartners, setSalesPartners] = useState<Customer[]>([]);
  const [partnersError, setPartnersError] = useState('');
  const [partnersLoading, setPartnersLoading] = useState(false);
  const [partnersAttempt, setPartnersAttempt] = useState(0);
  const [filterCustomerId, setFilterCustomerId] = useState<number | null>(restoredView.customerId);
  const [filterProductName, setFilterProductName] = useState<string | null>(restoredView.productName);
  const [productOptions, setProductOptions] = useState<string[]>([]);
  const [optionsError, setOptionsError] = useState('');
  const [optionsLoading, setOptionsLoading] = useState(false);
  const [optionsAttempt, setOptionsAttempt] = useState(0);
  // 検索（第 3 便 F）: 打った字（searchText）と、読んで実際に探している物（search）を分けて持つ。
  // 読みが同じ間は同じ物を保つ（「539,759」→「¥539,759」で読み直さない）
  const [searchText, setSearchText] = useState('');
  const [search, setSearch] = useState<LedgerSearch | null>(null);
  const [searchInfo, setSearchInfo] = useState<LedgerSearchInfo | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const applySearch = useCallback((text: string) => {
    const next = parseLedgerSearch(text);
    setSearch(prev => ledgerSearchKey(prev) === ledgerSearchKey(next) ? prev : next);
  }, []);
  useEffect(() => {
    const timer = setTimeout(() => applySearch(searchText), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [searchText, applySearch]);
  const clearSearch = useCallback(() => { setSearchText(''); setSearch(null); }, []);
  // 最高指示 111 ④: どの期間の集計が返り終わったか（鍵で持つ —— loading フラグは effect で立つので、
  // 期間を変えた直後の 1 描画は古い false のまま）。揃うまで集計の窓の概要は骨架
  const [periodDoneKey, setPeriodDoneKey] = useState<string | null>(null);

  const period: SalesPeriodParams = useMemo(() => month == null ? { fiscalYear }
    : { year: month >= 9 ? fiscalYear : fiscalYear + 1, month }, [fiscalYear, month]);

  useEffect(() => {
    try {
      sessionStorage.setItem(viewStateKey, JSON.stringify({
        fiscalYear, month, view, page, customerId: filterCustomerId, productName: filterProductName,
      } satisfies SalesRecordViewState));
    } catch { /* private browsing / storage quota: keep the page usable without persistence */ }
  }, [viewStateKey, fiscalYear, month, view, page, filterCustomerId, filterProductName]);

  const periodKey = JSON.stringify(period);
  // Failures are displayed independently. 集計と確認事項は期間だけで決まるので、表示・頁・絞り込みの
  // 切替では取り直さない（以前は切替のたびに消えて出直し、下の表が押し下がった・最高指示 111）。
  const periodSeqRef = useRef<AbortController | null>(null);
  const loadPeriod = useCallback(async () => {
    periodSeqRef.current?.abort();
    const seq = new AbortController(); periodSeqRef.current = seq;
    const current = () => mounted.current && !seq.signal.aborted;
    const key = JSON.stringify(period);
    setSummaryLoading(true); setWarningsLoading(true);
    // 裁定 120 ②: 揃ってから一度で画く。同じ期間の取り直し（作廃の後・再読み込み）は前の確認事項の枠を残したまま待つ。
    // 以前は先に消して「取得中」の 1 行に替え、返ると 3〜5 行の枠が出直して下の表を押し下げた（最高指示 111・audit 11-13 06 の 1）。
    // 期間が変わったときは summaryReady が外れて骨架になるので、前の期間の値は画面に出ない
    const [summaryResult, warningsResult] = await Promise.allSettled([salesRecordApi.summary(period), salesRecordApi.warnings(period)]);
    if (!current()) return;
    if (summaryResult.status === 'fulfilled') { setSummary(summaryResult.value.data); setSummaryError(''); }
    else { setSummary(null); setSummaryError(getApiErrorMessage(summaryResult.reason, t('salesRecords.summaryFailed'))); }
    if (warningsResult.status === 'fulfilled') { setWarnings(warningsResult.value.data); setWarningsError(''); }
    else { setWarnings(null); setWarningsError(getApiErrorMessage(warningsResult.reason, t('salesRecords.warningsFailed'))); }
    setSummaryLoading(false); setWarningsLoading(false);
    setPeriodDoneKey(key);
  }, [period, t]);
  const rowsSeqRef = useRef<AbortController | null>(null);
  const loadRows = useCallback(async () => {
    rowsSeqRef.current?.abort();
    const seq = new AbortController(); rowsSeqRef.current = seq;
    const current = () => mounted.current && !seq.signal.aborted;
    setLoading(true); setLoadError('');
    try {
      if (!statsOpen || view === 'overview') {
        // 仕切書の一覧は自分で読む（SalesInspectionSheet）。集計の窓の表は窓を開いたときだけ取る
      } else if (view === 'rows') {
        const response = await salesRecordApi.list({ ...period, page, size: SIZE,
          customerId: filterCustomerId ?? undefined, productName: filterProductName ?? undefined });
        if (!current()) return;
        setRows(response.data.list); setRowTotal(response.data.total);
        if (response.data.list.length === 0 && page > 0) {
          setPage(Math.max(0, response.data.totalPages - 1));
        }
      } else if (view === 'customer') {
        const response = await salesRecordApi.byCustomer(period); if (current()) setByCustomer(response.data);
      } else if (view === 'product') {
        const response = await salesRecordApi.byProduct(period); if (current()) setByProduct(response.data);
      } else {
        const response = await salesRecordApi.monthly(fiscalYear); if (current()) setMonthly(response.data);
      }
    } catch (error) { if (current()) setLoadError(getApiErrorMessage(error, t('salesRecords.loadFailed'))); }
    finally { if (current()) setLoading(false); }
  }, [statsOpen, period, view, page, fiscalYear, filterCustomerId, filterProductName, t]);
  // 検収で直した後: 集計だけ黙って取り直す（'…' に戻さない＝カードの高さを変えない・111）。続けて打つ間は 1 回にまとめる
  const quietTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshSummaryQuietly = useCallback(() => {
    if (quietTimer.current) clearTimeout(quietTimer.current);
    quietTimer.current = setTimeout(() => {
      quietTimer.current = null;
      const key = JSON.stringify(period);
      salesRecordApi.summary(period).then(response => {
        if (mounted.current && JSON.stringify(period) === key) setSummary(response.data);
      }).catch(() => { /* 古い集計のまま。次に期間を開き直せば取れる */ });
    }, 1500);
  }, [period]);
  useEffect(() => () => { if (quietTimer.current) clearTimeout(quietTimer.current); }, []);
  const load = useCallback(async () => { await Promise.all([loadPeriod(), loadRows()]); }, [loadPeriod, loadRows]);
  const latestLoad = useRef(load); latestLoad.current = load;
  useEffect(() => { void loadPeriod(); return () => { periodSeqRef.current?.abort(); }; }, [loadPeriod]);
  useEffect(() => { void loadRows(); return () => { rowsSeqRef.current?.abort(); }; }, [loadRows]);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; periodSeqRef.current?.abort(); rowsSeqRef.current?.abort(); }; }, []);
  const pageContext = JSON.stringify({ period, view, filterCustomerId, filterProductName });
  const previousPageContext = useRef(pageContext);
  useEffect(() => {
    if (previousPageContext.current === pageContext) return;
    previousPageContext.current = pageContext;
    setPage(0);
  }, [pageContext]);

  useEffect(() => {
    let alive = true; setPartnersError(''); setPartnersLoading(true);
    customerApi.listSalesPartners().then(response => { if (alive) setSalesPartners(response.data); })
      .catch(error => { if (alive) setPartnersError(getApiErrorMessage(error, t('salesRecords.partnersFailed'))); })
      .finally(() => { if (alive) setPartnersLoading(false); });
    return () => { alive = false; };
  }, [partnersAttempt, t]);
  // A real period change invalidates an exact-match product filter. Do not clear the restored
  // filter on the initial mount: returning from a slip preserves the operator's working context.
  const previousPeriod = useRef(JSON.stringify(period));
  useEffect(() => {
    const nextPeriod = JSON.stringify(period);
    if (previousPeriod.current !== nextPeriod) {
      previousPeriod.current = nextPeriod;
      setFilterProductName(null);
    }
  }, [period]);
  useEffect(() => {
    let alive = true; setProductOptions([]); setOptionsError(''); setOptionsLoading(true);
    salesRecordApi.byProduct(period).then(response => {
      if (alive) setProductOptions([...new Set(response.data.map(product => product.productName).filter((name): name is string => !!name))].sort());
    }).catch(error => { if (alive) setOptionsError(getApiErrorMessage(error, t('salesRecords.optionsFailed'))); })
      .finally(() => { if (alive) setOptionsLoading(false); });
    return () => { alive = false; };
  }, [period, optionsAttempt, t]);
  const summaryReady = periodDoneKey === periodKey;
  useEffect(() => { if (voidTarget) voidDialog.current?.querySelector<HTMLButtonElement>('button')?.focus(); }, [voidTarget]);

  // Existing semantics: void the original whole slip, not only this derived item row.
  const doVoid = async () => {
    if (!voidTarget || voidInFlight.current) return;
    const target = voidTarget;
    voidInFlight.current = true; setVoidLoading(true);
    try {
      // Persisted audit reason remains Japanese, like the original implementation and exported documents.
      await slipApi.delete(target.slipId, '売鉄記録画面から作廃', operatorName || '');
      if (!mounted.current) return;
      toast.success(t('salesRecords.voidSuccess', { number: target.slipNo ?? target.slipId }));
      setVoidTarget(null); setSheetGeneration(n => n + 1); await latestLoad.current();
    } catch (error) { if (mounted.current) toast.error(getApiErrorMessage(error, t('salesRecords.voidFailed'))); }
    finally { voidInFlight.current = false; if (mounted.current) setVoidLoading(false); }
  };

  // CSV remains the original Excel contract and fetches all pages for the captured filters.
  const exportCsv = useCallback(async () => {
    if (exportInFlight.current) return;
    exportInFlight.current = true; setExporting(true);
    try {
      const all: SalesRecordRow[] = []; let csvPage = 0;
      for (;;) {
        const response = await salesRecordApi.list({ ...period, page: csvPage, size: 500,
          customerId: filterCustomerId ?? undefined, productName: filterProductName ?? undefined });
        if (!mounted.current) return;
        all.push(...response.data.list);
        if (all.length >= response.data.total || response.data.list.length === 0) break;
        csvPage += 1;
      }
      const blob = new Blob([salesRowsToCsv(all)], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob); const anchor = document.createElement('a');
      anchor.href = url; anchor.download = salesCsvFileName(fiscalYear, month); anchor.click(); URL.revokeObjectURL(url);
      toast.success(t('salesRecords.csvSuccess', { count: all.length }));
    } catch (error) { if (mounted.current) toast.error(getApiErrorMessage(error, t('salesRecords.csvFailed'))); }
    finally { exportInFlight.current = false; if (mounted.current) setExporting(false); }
  }, [period, fiscalYear, month, filterCustomerId, filterProductName, t]);

  // noJump: 集計・確認事項・候補の失敗は骨架の後に一度で出る（後で変わるのは「再読み込み」等この頁の操作の後か、
  // 期間を変えて骨架からやり直したときだけ）。一覧の失敗は一覧の枠の中で表の代わりに出る
  const retryBody = (error: string, onRetry: () => void, label?: string) => <>
    <p>{error}</p><button type="button" className={`${action} border border-line bg-surface-card`} onClick={onRetry} aria-label={label}>{t('salesRecords.retry')}</button>
  </>;
  const retryClass = 'flex flex-wrap items-center justify-between gap-3 rounded-xl border accent-amber-border accent-amber-bg px-4 py-3 text-base';
  const retry = (error: string, onRetry: () => void, label?: string, noJump: 'initial' | 'replace' = 'initial') => error && (noJump === 'replace'
    ? <div role="alert" data-no-jump="replace" className={retryClass}>{retryBody(error, onRetry, label)}</div>
    : <div role="alert" data-no-jump="initial" className={retryClass}>{retryBody(error, onRetry, label)}</div>);
  const totalPages = Math.max(1, Math.ceil(rowTotal / SIZE));
  const summaryValue = (value: number | undefined) => summaryLoading ? '…' : value == null ? '—' : formatYen(value);

  const runMore = (value: string) => {
    const picked = value as MoreAction;
    if (picked === 'csv') void exportCsv();
    else if (picked === 'shortcuts') setShortcutsOpen(true);
    else if (picked === 'help') setHelpOpen(true);
  };
  const hasFilter = filterCustomerId != null || filterProductName != null;
  const warnCount = warnings?.misclassified.length ?? 0;
  const periodLabel = month == null ? `${fiscalYear}/09 – ${fiscalYear + 1}/08` : `${month >= 9 ? fiscalYear : fiscalYear + 1}/${String(month).padStart(2, '0')}`;
  // 鍵は「読み＋探す範囲（買主・品目）」。範囲を替えたら一覧を作り直して探し直す（後端が範囲の中で上限を数える）
  const searchKey = ledgerSearchKey(search, { customerId: filterCustomerId, productName: filterProductName });
  // 件数は「いま探している物」の答えが返ってから言う（前の検索の数を新しい検索の数として見せない）
  // 読めなかったときは「0 件」と言わない。上限で切ったときは、並べていない組の数も言う（黙って切らない）
  // 席は検索欄の上の 1 行（224px）。長い言い方は切れて肝心の数が見えなくなるので、席には短く書き、全文は title へ
  const searchState = !search ? null : searchInfo?.key !== searchKey ? 'loading' : searchInfo.failed ? 'failed' : searchInfo.truncated ? 'truncated' : 'done';
  const searchCounts = { count: searchInfo?.shown ?? 0, more: searchInfo?.more ?? 0 };
  const searchStatus = searchState == null ? '' : searchState === 'loading' ? t('saleLedger.search.statusLoading')
    : searchState === 'failed' ? t('saleLedger.search.statusFailed')
      : searchState === 'truncated' ? t('saleLedger.search.statusTruncated', searchCounts) : t('saleLedger.search.status', searchCounts);
  const searchStatusFull = searchState === 'failed' ? t('saleLedger.search.statusFailedFull')
    : searchState === 'truncated' ? t('saleLedger.search.statusTruncatedFull', searchCounts) : searchStatus;
  const searchBackPeriod = month == null ? t('saleLedger.search.periodYear', { year: fiscalYear }) : t('saleLedger.search.periodMonth', { month });
  const periodDim = search ? 'opacity-50' : '';
  const barLabel = 'flex min-w-0 flex-col gap-1 text-sm font-medium text-content-secondary';

  const overview = !summaryReady
    ? <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" data-testid="sales-records-summary-skeleton">{[1, 2, 3, 4].map(i => <Card key={i} className="min-w-0 space-y-3 p-4"><Skeleton className="h-4 w-24" /><Skeleton className="h-7 w-36" /></Card>)}</div>
    : <div className="space-y-4">
      {retry(summaryError, () => void loadPeriod(), t('salesRecords.retrySummary'))}
      <section className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4" aria-label={t('salesRecords.summary')}>
        <SummaryCard label={t('salesRecords.slipCount')} value={summaryLoading ? '…' : summary ? t('salesRecords.slipCountValue', { count: summary.slipCount }) : '—'}
          sub={summary && summary.rescuedCount > 0 ? t('salesRecords.rescuedCount', { count: summary.rescuedCount }) : undefined} />
        <SummaryCard label={t('salesRecords.salesIncl')} value={summaryValue(summary?.totalInclTax)} />
        <SummaryCard label={t('salesRecords.salesExcl')} value={summaryValue(summary?.totalExclTax)} sub={`${t('salesRecords.tax')} ${summaryValue(summary?.taxAmount)}`} />
        <SummaryCard label={t('salesRecords.netQuantity')} value={summaryLoading ? '…' : <QuantityBreakdownView breakdown={summary?.quantityBreakdown} compact />} />
      </section>
      {summary && <details className="rounded-xl border border-line bg-surface-card p-4"><summary className={`${action} font-medium`}>{t('salesRecords.periodAverages')}</summary><div className="pt-3"><SalesTaxAverages groups={summary.taxBasisGroups} /></div></details>}
      <section className="space-y-3 text-sm leading-relaxed text-content-secondary">
        {/* 取り直しの間も前の枠を残す（上の loadPeriod）。読み上げにだけ知らせ、流れには何も足さない（111） */}
        {warningsLoading && <p role="status" className="sr-only">{t('salesRecords.warningsLoading')}</p>}
        {retry(warningsError, () => void loadPeriod(), t('salesRecords.retryWarnings'))}
        {warnings && warnings.misclassified.length > 0 && <div data-no-jump="initial" className="rounded-xl border accent-amber-border accent-amber-bg p-4 space-y-2">
          <h2 className="text-base font-semibold accent-amber">{t('salesRecords.misclassified', { count: warnings.misclassified.length, amount: formatYen(warnings.misclassifiedAmount) })}</h2>
          <p>{t('salesRecords.misclassifiedHelp')}</p><div className="flex flex-wrap gap-2">{warnings.misclassified.slice(0, 8).map(row => row.slipNo != null
            ? <a key={row.slipId} className={`${action} underline accent-amber`} href={salesSlipHref(row.slipNo)} target="_blank" rel="noreferrer">No.{row.slipNo}</a>
            : <span key={row.slipId}>ID {row.slipId}</span>)}</div>
        </div>}
        {warnings && warnings.unlinkedSaleCount > 0 && <p>{t('salesRecords.unlinkedCount', { count: warnings.unlinkedSaleCount })}</p>}
        <p>{t('salesRecords.scope', { date: warnings?.epoch?.slice(0, 10) ?? '2026-09-01' })}</p>
      </section>
    </div>;

  const tables = <>
    {view === 'monthly' && <p className="text-sm text-content-secondary">{t('salesRecords.monthlyScope', { year: fiscalYear })}</p>}
    <Card className="overflow-hidden">
      {loading && <p role="status" data-no-jump="replace" className="p-6 text-base text-content-secondary">{t('salesRecords.loading')}</p>}
      {!loading && loadError && <div className="p-4">{retry(loadError, () => void loadRows(), t('salesRecords.retryRows'), 'replace')}</div>}
      {!loading && !loadError && <>
        {view === 'rows' && <><SalesRecordRows rows={rows} onVoid={row => setVoidTarget({ slipId: row.slipId, slipNo: row.slipNo, customerName: row.customerName,
          transactionDate: row.transactionDate, lineCount: rows.filter(r => r.slipId === row.slipId).length, from: 'lines' })} />{rowTotal > SIZE && <nav className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-4 text-base" aria-label={t('salesRecords.pagination')}>
          <p className="text-content-secondary tabular-nums">{page * SIZE + 1}–{Math.min((page + 1) * SIZE, rowTotal)} / {t('salesRecords.lineCountValue', { count: rowTotal })}</p>
          <div className="flex items-center gap-2"><button type="button" disabled={page === 0} onClick={() => setPage(value => value - 1)} className={`${action} border border-line`}>{t('salesRecords.previous')}</button>
            <span className="tabular-nums">{page + 1} / {totalPages}</span><button type="button" disabled={page + 1 >= totalPages} onClick={() => setPage(value => value + 1)} className={`${action} border border-line`}>{t('salesRecords.next')}</button></div>
        </nav>}</>}
        {view === 'customer' && <SalesCustomerRows rows={byCustomer} />}
        {view === 'product' && <><SalesProductRows rows={byProduct} /><p className="border-t border-line p-4 text-sm leading-relaxed text-content-secondary">{t('salesRecords.productAmountRules')}</p></>}
        {view === 'monthly' && <SalesMonthlyRows rows={monthly} />}
      </>}
    </Card>
  </>;

  return <div className="system-page" data-system-page="SalesRecordsPage">
    <PageHeader title={t('salesRecords.title')} actions={<div className="flex items-center gap-2">
      <ExcelLedgerSlot state={excelInfo.state} at={excelInfo.at} count={excelInfo.count} onRetry={() => excelHandleRef.current?.retry()} onOpen={() => excelHandleRef.current?.open()} />
      {/* 確認事項がある期間は角に琥珀の点（位置を取らない・111） */}
      <button type="button" aria-haspopup="dialog" data-testid="sales-records-stats-open" onClick={() => setStatsOpen(true)} className={`${action} relative border border-line bg-surface-card`}>
        {t('saleLedger.stats')}
        <span aria-hidden className={`absolute right-1 top-1 h-2 w-2 rounded-full bg-amber-500 ${warnCount > 0 ? '' : 'invisible'}`} data-testid="sales-records-stats-dot" />
        {warnCount > 0 && <span className="sr-only">{t('saleLedger.statsWarn', { count: warnCount })}</span>}
      </button>
      <SelectField value="" action placeholder={t(exporting ? 'salesRecords.exporting' : 'saleLedger.menu.more')} aria-label={t('saleLedger.menu.more')}
        disabled={exporting} onChange={event => runMore(event.target.value)} className={`${action} border border-line bg-surface-card`} data-testid="sales-records-more">
        <option value="csv">{t('salesRecords.exportCsv')}</option>
        <option value="shortcuts">{t('salesInspection.shortcuts')}</option>
        <option value="help">{t('saleLedger.menu.help')}</option>
      </SelectField>
    </div>} />
    <div className="space-y-3 px-3 pb-5 md:px-6 [@media(min-width:768px)_and_(pointer:fine)]:pb-5">
      {/* 裁定 261〔仮番〕: 期間と絞り込みは 1 本の棒。数字の札・5 枚の表は「集計」へ（仕切書の一覧が画面の上から始まる） */}
      <section className="flex flex-wrap items-end gap-3 rounded-xl border border-line bg-surface-card p-3" aria-label={t('salesRecords.period')}>
        {/* 1366 幅（縦のスクロール棒 17px を引いて内側 1275px）で 1 行に収める予算: 224+296+96+176+160+72+176＋間 12×6＝1272。右端の席は 176px（通期の「2026/09 – 2027/08」が 163px）。
            どれも幅を決めて置く（中身の長さ・書体で棒が伸びると右端が 2 行目へ落ち、一覧が 45px 下がる・111） */}
        <label className={`${barLabel} w-56`}>
          {/* 見出しの行が席。探している間は「検索」の 2 字をその場で一言へ差し替える（行の高さは同じ・何も動かさない・111）。
              2 字を残すと 188px しか無く「…・200 件」が切れる。欄の名前は aria-label と placeholder が言っている */}
          <span className="flex h-5 min-w-0 gap-2">{!search && <span className="shrink-0" data-testid="sales-records-search-label">{t('saleLedger.search.label')}</span>}
            <span role="status" className="min-w-0 truncate accent-amber" title={searchStatusFull} data-testid="sales-records-search-status">{searchStatus}</span></span>
          <input ref={searchRef} type="text" enterKeyHint="search" autoComplete="off" spellCheck={false} value={searchText}
            onChange={event => setSearchText(event.target.value)} onKeyDown={event => { if (event.key === 'Enter') applySearch(searchText); }}
            placeholder={t('saleLedger.search.placeholder')} aria-label={t('saleLedger.search.aria')} title={t('saleLedger.search.aria')}
            className={`${field} w-full placeholder:text-sm`} data-testid="sales-records-search" />
        </label>
        <label className={`${barLabel} ${periodDim}`} title={search ? t('saleLedger.search.periodIgnored') : undefined}>{t('salesRecords.fiscalYear')}
          <SelectField aria-label={t('salesRecords.fiscalYear')} value={fiscalYear} onChange={event => setFiscalYear(Number(event.target.value))} className={`${field} w-[18.5rem]`}>
            {[thisFy + 1, thisFy, thisFy - 1, thisFy - 2, thisFy - 3].map(year => <option key={year} value={year}>FY{year} ({year}/09 – {year + 1}/08)</option>)}
          </SelectField>
        </label>
        <label className={`${barLabel} ${periodDim}`} title={search ? t('saleLedger.search.periodIgnored') : undefined}>{t('salesRecords.month')}
          <SelectField aria-label={t('salesRecords.month')} value={month ?? 'all'} onChange={event => setMonth(event.target.value === 'all' ? null : Number(event.target.value))} className={`${field} w-24`}>
            <option value="all">{t('salesRecords.fullYear')}</option>
            {MONTHS.map(item => <option key={item} value={item}>{t('salesRecords.monthValue', { month: item })}</option>)}
          </SelectField>
        </label>
        <label className={barLabel}>{t('salesRecords.customer')}
          <SelectField aria-label={t('salesRecords.customerFilter')} value={filterCustomerId ?? ''} onChange={event => setFilterCustomerId(event.target.value === '' ? null : Number(event.target.value))} className={`${field} w-44`}>
            <option value="">{t('salesRecords.allCustomers')}</option>{salesPartners.map(customer => <option key={customer.id} value={customer.id}>{customer.name}</option>)}
          </SelectField>
        </label>
        <label className={barLabel}>{t('salesRecords.product')}
          <SelectField aria-label={t('salesRecords.productFilter')} value={filterProductName ?? ''} onChange={event => setFilterProductName(event.target.value || null)} className={`${field} w-40`}>
            <option value="">{t('salesRecords.allProducts')}</option>{productOptions.map(name => <option key={name} value={name}>{name}</option>)}
          </SelectField>
        </label>
        {/* 買主・品目は幅を決めて置く（いちばん長い名前で棒が伸びると、1366 幅で期間の表示が 2 行目へ落ちて一覧が 45px 下がった） */}
        {/* 解除の釦は席を残して見えなくする（絞った瞬間に右の期間表示を押さない・111） */}
        <button type="button" onClick={() => { setFilterCustomerId(null); setFilterProductName(null); }} aria-hidden={!hasFilter} tabIndex={hasFilter ? 0 : -1}
          aria-label={t('salesRecords.clearFilters')} title={t('salesRecords.clearFilters')}
          className={`${action} w-[4.5rem] whitespace-nowrap px-0 text-content-secondary underline ${hasFilter ? '' : 'invisible'}`} data-testid="sales-records-clear-filters">{t('salesRecords.clearFiltersShort')}</button>
        {/* 右端の席は幅と高さを決めて、中身だけ差し替える（ふだん＝見ている期間／探している間＝その期間へ戻る釦・111） */}
        <div className="ml-auto flex h-11 w-44 items-center justify-end" data-testid="sales-records-bar-status">
          {search
            ? <button type="button" onClick={clearSearch} className={`${action} max-w-full truncate border border-line bg-surface-card text-sm`} data-testid="sales-records-search-back">{t('saleLedger.search.back', { period: searchBackPeriod })}</button>
            : <p className="truncate text-base font-medium tabular-nums">{periodLabel}</p>}
        </div>
        {(partnersLoading || optionsLoading) && <span className="sr-only" role="status">{t('salesRecords.filtersLoading')}</span>}
      </section>
      {retry(partnersError, () => setPartnersAttempt(value => value + 1), t('salesRecords.retryPartners'))}
      {retry(optionsError, () => setOptionsAttempt(value => value + 1), t('salesRecords.retryOptions'))}
      <Card className="overflow-hidden">
        <SalesInspectionSheet key={`${search ? `q:${searchKey}` : periodKey}:${sheetGeneration}`} period={period} customerId={filterCustomerId} productName={filterProductName}
          search={search} onSearchInfo={setSearchInfo}
          onVoid={target => setVoidTarget({ ...target, from: 'sheet' })} onChanged={refreshSummaryQuietly}
          shortcutsOpen={shortcutsOpen} onShortcutsClose={() => setShortcutsOpen(false)}
          onExcelInfo={setExcelInfo} excelHandleRef={excelHandleRef}
          onPageAction={id => { if (id === 'stats') setStatsOpen(true); else if (id === 'search') { searchRef.current?.focus(); searchRef.current?.select(); } else void exportCsv(); }} />
      </Card>
    </div>
    {statsOpen && <Modal title={t('saleLedger.stats')} ariaLabel={t('saleLedger.stats')} onClose={() => setStatsOpen(false)} maxWidth="max-w-6xl" mobileFull>
      <div className="space-y-4 p-4 md:p-6" data-testid="sales-records-stats">
        <div className="flex flex-wrap items-center gap-3">
          <Segmented ariaLabel={t('salesRecords.view')} value={view} onChange={setView} testId="sales-records-view"
            options={VIEWS.map(item => ({ value: item, label: t(`salesRecords.view.${item}`) }))} />
          <p className="text-sm tabular-nums text-content-secondary">{periodLabel}{view === 'rows' && hasFilter ? `・${t('saleLedger.statsFiltered')}` : ''}</p>
        </div>
        {view === 'overview' ? overview : tables}
      </div>
    </Modal>}
    {helpOpen && <Modal title={t('saleLedger.menu.help')} ariaLabel={t('saleLedger.menu.help')} onClose={() => setHelpOpen(false)} maxWidth="max-w-2xl">
      <div className="p-4 md:p-6" data-testid="sales-records-help">
      <ol className="list-decimal space-y-2 pl-5 text-base leading-relaxed">
        <li>{t('saleLedger.help.step1')}</li><li>{t('saleLedger.help.step2')}</li><li>{t('saleLedger.help.step3')}</li><li>{t('saleLedger.help.keys')}</li>
      </ol>
      <div className="mt-4 space-y-2 text-sm leading-relaxed text-content-secondary">
        <p>{t('salesRecords.scope', { date: warnings?.epoch?.slice(0, 10) ?? '2026-09-01' })}</p>
        <p>{t('salesRecords.quantityRules')}</p>
      </div>
      </div>
    </Modal>}
    {voidTarget && <div ref={voidDialog}><ConfirmDialog open variant="warning" title={t('salesRecords.voidTitle')}
      message={t(voidTarget.from === 'sheet' ? 'salesInspection.voidMessage' : 'salesRecords.voidMessage', { number: voidTarget.slipNo ?? voidTarget.slipId,
        customer: voidTarget.customerName || t('salesRecords.noName'), date: salesDate(voidTarget.transactionDate, locale),
        count: voidTarget.lineCount })}
      confirmText={t(voidLoading ? 'salesRecords.voidLoading' : 'salesRecords.voidConfirm')}
      onConfirm={() => void doVoid()} onCancel={() => { if (!voidInFlight.current) setVoidTarget(null); }} />
    </div>}
  </div>;
}
