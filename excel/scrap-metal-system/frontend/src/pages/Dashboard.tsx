import { useEffect, useState, useCallback, useMemo, useRef, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import type { DashboardV2 } from '../types';
import { Card, Skeleton } from '../components/ui';
import PageHeader from '../components/PageHeader';
import QuantityBreakdownView from '../components/QuantityBreakdownView';
import ProfileGapPanel from '../components/customer/ProfileGapPanel';
import TaxMaterialReminderRow from '../components/product/TaxMaterialReminderRow';
import { useTaxMaterialUnconfirmed } from '../hooks/useTaxMaterialUnconfirmed';
import { statsApi, type HomeSummary } from '../api/statistics';
import { marketPriceApi } from '../api/marketPrices';
import { useSlipTabStore } from '../stores/useSlipTabStore';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../api/client';
import {
  AreaChart, Area,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend,
  ResponsiveContainer,
} from 'recharts';
import { CHART_COLORS, useChartAxisColors } from '../utils/chartColors';
import { useI18n } from '../i18n/useI18n';
import type { I18nContextValue } from '../i18n/LanguageProvider';
import type { TranslationKey } from '../i18n/types';
import { buildHistoryUrl } from '../utils/historyLinks';
import HomeTopBlocks from '../components/dashboard/HomeTopBlocks';
import { buildHomeAttention, homeNeedsRefetch } from '../utils/homeAttention';
import { buildReportUrl, type ReportTab } from '../utils/reportLinks';
import { CHECK_TIMEOUT_MS, STATS_TIMEOUT_MS, useDashboardChecks } from '../hooks/useDashboardChecks';
import { TimeoutError, withTimeout } from '../utils/withTimeout';
import FloatingNotice from '../components/ui/FloatingNotice';
import LoadFailedPanel from '../components/ui/LoadFailedPanel';
import { DateField } from '../components/ui';

type Translate = I18nContextValue['t'];

// ── Constants ──


// ── Helpers ──

function pctChange(today: number, yesterday: number): { text: string; isUp: boolean; isNew: boolean } {
  if (yesterday === 0 && today > 0) return { text: 'NEW', isUp: true, isNew: true };
  if (yesterday === 0) return { text: '0%', isUp: true, isNew: false };
  const pct = ((today - yesterday) / yesterday) * 100;
  return { text: `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`, isUp: pct >= 0, isNew: false };
}

function fmt(n: number): string {
  return n.toLocaleString('ja-JP');
}

function fmtCompact(n: number, locale: string): string {
  return n.toLocaleString(locale, { notation: 'compact', maximumFractionDigits: 1 });
}

function toDateStr(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ── Skeleton ──

function SkeletonDashboard() {
  return (
    <div className="px-4 pt-4 pb-4 md:px-6 [@media(min-width:768px)_and_(pointer:fine)]:pb-6 space-y-6 max-w-[1600px]">
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        {[1,2,3,4,5].map(i => <Skeleton key={i} className="h-32 rounded-xl" />)}
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <Skeleton className="lg:col-span-7 h-80 rounded-xl" />
        <Skeleton className="lg:col-span-5 h-80 rounded-xl" />
      </div>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <Skeleton className="h-72 rounded-xl" />
        <Skeleton className="h-72 rounded-xl" />
      </div>
    </div>
  );
}

// ── KPI Stat Tile ──

type StatAccent = 'blue' | 'emerald' | 'amber' | 'purple' | 'copper';

const NO_CHANGE = { text: '', isUp: true, isNew: false };

function StatTile({ label, value, unit, accent, icon, change, compLabel, caption }: {
  label: string; value: number; unit: '枚' | '円' | 'kg' | '円/枚';
  accent: StatAccent; icon: ReactNode;
  change: { text: string; isUp: boolean; isNew: boolean };
  compLabel: string; caption?: string;
}) {
  const isYen = unit === '円' || unit === '円/枚';
  const { t } = useI18n();
  const suffix = unit === '円' ? '' : unit === '円/枚' ? t('dashboard.unit.perSlip') : unit === '枚' ? t('dashboard.unit.slip') : unit;

  return (
    <Card className="system-panel relative overflow-hidden p-4 lg:p-5">
      {/* 銅のブランドヘアライン(売上タイルのみ) */}
      {accent === 'copper' && (
        <div
          className="absolute inset-x-0 top-0 h-[3px]"
          style={{ background: '#985829' }}
        />
      )}
      <div className="flex items-start justify-between gap-2 mb-3">
        <span className="system-caption text-2xs font-semibold uppercase tracking-[0.1em] text-content-secondary leading-tight pt-1.5">
          {label}
        </span>
        <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 accent-${accent}-bg accent-${accent}`}>
          {icon}
        </span>
      </div>
      <div className="flex items-baseline gap-1 min-w-0">
        <span className="system-number text-2xl lg:text-[1.625rem] font-bold tabular-nums tracking-tight text-content-heading leading-none truncate">
          {isYen ? `¥${fmt(value)}` : fmt(value)}
        </span>
        {suffix && <span className="system-caption text-xs font-medium text-content-tertiary shrink-0">{suffix}</span>}
      </div>
      <div className="system-caption mt-3 min-h-[1.125rem] flex items-center gap-1.5 text-2xs">
        {change.text ? (
          change.isNew ? (
            <span className="font-semibold accent-emerald accent-emerald-bg px-1.5 py-0.5 rounded-full">NEW</span>
          ) : (
            <>
              <span className={`system-number font-semibold tabular-nums ${change.isUp ? 'accent-green' : 'accent-red'}`}>
                {change.isUp ? '▲' : '▼'} {change.text}
              </span>
              <span className="text-content-tertiary">{compLabel}</span>
            </>
          )
        ) : caption ? (
          <span className="text-content-tertiary">{caption}</span>
        ) : null}
      </div>
    </Card>
  );
}

// タイル用アイコン(heroicons outline, 1.8px stroke)
function statIcon(d: string) {
  return (
    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d={d} />
    </svg>
  );
}

const ICON_SLIP = statIcon('M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m0 12.75h7.5m-7.5 3H12M10.5 2.25H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9z');
const ICON_YEN = statIcon('M9 7.5l3 4.5m0 0l3-4.5M12 12v5.25M15 12H9m6 3H9m12-3a9 9 0 11-18 0 9 9 0 0118 0z');
const ICON_SCALE = statIcon('M12 3v17.25m0 0c-1.472 0-2.882.265-4.185.75M12 20.25c1.472 0 2.882.265 4.185.75M18.75 4.97A48.416 48.416 0 0012 4.5c-2.291 0-4.545.16-6.75.47m13.5 0c1.01.143 2.01.317 3 .52m-3-.52l2.62 10.726c.122.499-.106 1.028-.589 1.202a5.988 5.988 0 01-2.031.352 5.988 5.988 0 01-2.031-.352c-.483-.174-.711-.703-.59-1.202L18.75 4.971zm-16.5.52c.99-.203 1.99-.377 3-.52m0 0l2.62 10.726c.122.499-.106 1.028-.589 1.202a5.989 5.989 0 01-2.031.352 5.989 5.989 0 01-2.031-.352c-.483-.174-.711-.703-.59-1.202L5.25 4.971z');

// ── Custom Tooltip for AreaChart ──

function TrendTooltip({ active, payload, label, t }: { active?: boolean; payload?: Array<{ value: number; dataKey: string }>; label?: string; t: Translate }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="system-caption backdrop-blur shadow-lg rounded-lg px-3 py-2 text-xs border-line" style={{ backgroundColor: 'rgb(var(--card-bg) / 0.95)', borderWidth: '1px' }}>
      <div className="font-medium text-content mb-1">{label}</div>
      {payload.map((p, i) => (
        <div key={i} className="flex justify-between gap-4">
          <span className="text-content-secondary">{p.dataKey === 'totalAmount' ? t('dashboard.chart.amount') : t('dashboard.chart.count')}</span>
          <span className="font-medium">{p.dataKey === 'totalAmount' ? `¥${fmt(p.value)}` : t('dashboard.count', { count: p.value })}</span>
        </div>
      ))}
    </div>
  );
}

// ── Donut center label ──

// ── Rank Badge ──

function RankBadge({ rank }: { rank: number }) {
  const cls = rank === 1 ? 'bg-amber-400 text-white'
    : rank === 2 ? 'bg-gray-400 text-white'
    : rank === 3 ? 'bg-amber-600 text-white'
    : 'bg-surface-alt text-content-secondary';
  return (
    <span className={`system-caption inline-flex items-center justify-center w-6 h-6 rounded-full text-xs font-bold ${cls}`}>
      {rank}
    </span>
  );
}

// ── Period presets ──

type PeriodKey = 'all' | 'month' | 'week' | 'today' | 'custom';

interface PeriodOption {
  key: PeriodKey;
  label: string;
  getRange: () => { from?: string; to?: string };
  compLabel: string;
  kpiPrefix: string;
}

function getPeriodOptions(t: Translate): PeriodOption[] {
  const today = toDateStr(new Date());
  const d = new Date();
  const monthStart = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
  const dow = d.getDay() || 7; // Mon=1
  const weekStart = new Date(d);
  weekStart.setDate(d.getDate() - dow + 1);

  return [
    { key: 'all', label: t('dashboard.period.all'), getRange: () => ({}), compLabel: '', kpiPrefix: t('dashboard.prefix.all') },
    { key: 'month', label: t('dashboard.period.month'), getRange: () => ({ from: monthStart, to: today }), compLabel: t('dashboard.compare.month'), kpiPrefix: t('dashboard.prefix.month') },
    { key: 'week', label: t('dashboard.period.week'), getRange: () => ({ from: toDateStr(weekStart), to: today }), compLabel: t('dashboard.compare.week'), kpiPrefix: t('dashboard.prefix.week') },
    { key: 'today', label: t('dashboard.period.today'), getRange: () => ({ from: today, to: today }), compLabel: t('dashboard.compare.day'), kpiPrefix: t('dashboard.prefix.today') },
    // 'custom' はピルとして描画しない（下の periodOptions.filter で除外）が、
    // 日付入力が periodKey を 'custom' にするので**候補には必ず居させる**。
    // 以前ここに無かったため find() が undefined を返し、`!` で握り潰した先の
    // activePeriod.compLabel が TypeError → ルート ErrorBoundary が発火して
    // 画面全体が「エラーが発生しました」に落ちていた（日付を1つ選ぶだけで100%再現）。
    { key: 'custom', label: t('dashboard.period.custom'), getRange: () => ({}), compLabel: t('dashboard.compare.period'), kpiPrefix: t('dashboard.prefix.period') },
  ];
}

// ── Price Alert Banner ──

/** 一度に出す行数。これを超える分は「他 N 件」に畳む（読む気を失わせない） */
const REPORT_LINKS: { tab: ReportTab; labelKey: TranslationKey }[] = [
  { tab: 'daily', labelKey: 'reports.tab.daily' },
  { tab: 'monthly', labelKey: 'reports.tab.monthly' },
  { tab: 'customer', labelKey: 'reports.tab.customer' },
  { tab: 'margin', labelKey: 'reports.tab.margin' },
  { tab: 'copper', labelKey: 'reports.tab.copper' },
];

export default function Dashboard() {
  const { t, locale } = useI18n();
  const ax = useChartAxisColors();
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardV2 | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [statsError, setStatsError] = useState<string | null>(null);
  const statsRequest = useRef(0);
  const [currentTime, setCurrentTime] = useState(new Date());
  // 既定は「今日」— 朝いちばんに見るのは今日の枚数・支払額・残作業であって、
  // 3.4万枚の累計ではない。全期間を見たいときはピルで切り替えられる。
  const [periodKey, setPeriodKey] = useState<PeriodKey>('today');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  // 裁定 207。首屏の骨架が明けるまでに揃える（裁定 111 ④: 後から差し込んで下を押し下げない）
  const materialReminder = useTaxMaterialUnconfirmed();

  // 横幅の材料は等齐して一度に画く（稿 E ③）。404／403 は黙る・500／断線は 1 行で言う
  const checks = useDashboardChecks();
  const { clearAlerts } = checks;

  // ホーム上段（今日・今月・伝票の残・日結）。8 項目と一緒に揃ってから画く（裁定 111 ④）
  const [home, setHome] = useState<HomeSummary | null>(null);
  const [homeSettled, setHomeSettled] = useState(false);
  const [homeFailed, setHomeFailed] = useState(false);
  /** 一度読めた後の更新に失敗した（数字は前のまま・見出しで言う） */
  const [homeStale, setHomeStale] = useState(false);
  const homeRequest = useRef(0);
  const fetchHome = useCallback(async () => {
    const request = ++homeRequest.current;
    try {
      const res = await withTimeout(statsApi.getHome(), CHECK_TIMEOUT_MS);
      if (request !== homeRequest.current) return;
      setHome(res.data);
      setHomeFailed(false);
      setHomeStale(false);
    } catch {
      if (request !== homeRequest.current) return;
      // 前に読めた数字があれば残す（消して「—」にしない）
      setHome(prev => { if (prev) setHomeStale(true); else setHomeFailed(true); return prev; });
    } finally {
      if (request === homeRequest.current) setHomeSettled(true);
    }
  }, []);
  useEffect(() => {
    void fetchHome();
    const id = setInterval(() => { void fetchHome(); }, 60_000);
    return () => { clearInterval(id); homeRequest.current += 1; };
  }, [fetchHome]);

  // 再確認で読めた値はその場で差し替える（要対応の枠は高さ固定なので下は動かない）
  const checkValues = useMemo(() => ({ ...checks.values, ...(checks.recheck.values ?? {}) }), [checks.values, checks.recheck.values]);
  const attention = useMemo(() => (checks.settled && homeSettled ? buildHomeAttention({
    values: checkValues,
    failed: checks.failed,
    home,
    homeFailed,
    printQueueUrl: buildHistoryUrl({ queue: 'open' }),
  }) : null), [checks.settled, homeSettled, checkValues, checks.failed, home, homeFailed]);
  const retryChecks = useCallback(() => {
    if (checks.failed.length > 0) checks.runRecheck();
    if (homeNeedsRefetch(home, homeFailed)) void fetchHome();
  }, [checks, home, homeFailed, fetchHome]);

  const periodOptions = useMemo(() => getPeriodOptions(t), [t]);
  // 型で穴を塞ぐ: `!` は嘘をつける。未知キーでも画面を落とさない
  const activePeriod = periodOptions.find(p => p.key === periodKey) ?? periodOptions[0];
  const isAllTime = periodKey === 'all';
  const isToday = periodKey === 'today';

  const getApiRange = useCallback(() => {
    if (periodKey === 'custom') return { from: customFrom || undefined, to: customTo || undefined };
    const today = toDateStr(new Date());
    if (periodKey === 'all') return {};
    if (periodKey === 'today') return { from: today, to: today };
    if (periodKey === 'month') {
      const d = new Date();
      return { from: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`, to: today };
    }
    if (periodKey === 'week') {
      const d = new Date();
      const dow = d.getDay() || 7;
      const ws = new Date(d);
      ws.setDate(d.getDate() - dow + 1);
      return { from: toDateStr(ws), to: today };
    }
    return {};
  }, [periodKey, customFrom, customTo]);

  const fetchData = useCallback(async (showRefresh = false) => {
    const request = ++statsRequest.current;
    if (showRefresh) setRefreshing(true);
    try {
      const { from, to } = getApiRange();
      const res = await withTimeout(statsApi.getDashboardV2(from, to), STATS_TIMEOUT_MS);
      if (request !== statsRequest.current) return;
      setData(res.data);
      setStatsError(null);
    } catch (err) {
      if (request !== statsRequest.current) return;
      setStatsError(err instanceof TimeoutError ? t('ui.loadFailed.title') : getApiErrorMessage(err, t('dashboard.error.stats')));
      // 自動更新（60秒ポーリング）の失敗は既存データを保持して静かに継続。
      // 手動更新時のみエラーを通知する。
      if (showRefresh) toast.error(getApiErrorMessage(err, t('dashboard.error.refresh')));
    } finally {
      if (request === statsRequest.current) { setLoading(false); setRefreshing(false); }
    }
  }, [getApiRange, t]);

  useEffect(() => {
    setLoading(true); setData(null); setStatsError(null); fetchData();
    return () => { statsRequest.current += 1; };
  }, [fetchData]);

  // Auto-refresh every 60s only for today
  useEffect(() => {
    if (!isToday) return;
    const id = setInterval(() => fetchData(), 60_000);
    return () => clearInterval(id);
  }, [fetchData, isToday]);

  const dismissAlerts = useCallback(async () => {
    try { await marketPriceApi.markAlertsRead(); } catch { /* 既読化失敗は無視 */ }
    clearAlerts();
  }, [clearAlerts]);

  // Live clock
  useEffect(() => {
    const id = setInterval(() => setCurrentTime(new Date()), 1000);
    return () => clearInterval(id);
  }, []);

  // トップ顧客からのクイック開単: 顧客情報を事前入力して伝票入力へ
  const handleQuickSlip = useCallback((customerName: string, plateNo?: string) => {
    useSlipTabStore.getState().prefillCustomer(customerName, plateNo || undefined);
    navigate('/new-slip');
  }, [navigate]);

  const compLabel = activePeriod.compLabel;

  // Range display text
  const rangeText = (() => {
    const { from, to } = getApiRange();
    if (!from && !to) return t('dashboard.range.all');
    if (from && to && from === to) {
      const d = new Date(from + 'T00:00:00');
      return d.toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric', weekday: 'short' });
    }
    const fmtD = (s: string) => { const d = new Date(s + 'T00:00:00'); return `${d.getMonth()+1}/${d.getDate()}`; };
    return `${from ? fmtD(from) : '〜'} ~ ${to ? fmtD(to) : '〜'}`;
  })();

  const asOf = home?.asOf ? new Date(home.asOf) : null;
  const asOfTime = asOf && !Number.isNaN(asOf.getTime()) ? asOf.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }) : '—';
  const headerSubtitle = (
    <span data-testid="home-as-of" className={homeStale ? 'accent-amber' : undefined}>
      {homeStale
        ? t('home.header.stale', { time: asOfTime })
        : t('home.header.asOf', { date: currentTime.toLocaleDateString(locale, { month: 'long', day: 'numeric', weekday: 'short' }), time: asOfTime })}
    </span>
  );

  const refreshAll = () => {
    void fetchHome();
    if (checks.failed.length > 0) checks.runRecheck();
    void fetchData(true);
  };

  const periodControls = (
    <>
      {/* Period preset pills */}
      <div className="system-panel system-tab-track items-center bg-surface-card border-line rounded-md" style={{ borderWidth: '1px' }}>
        {periodOptions.filter(p => p.key !== 'custom').map(p => (
          <button
            key={p.key}
            onClick={() => setPeriodKey(p.key)}
            className={`system-action px-3 py-1.5 text-sm font-medium transition-colors ${
              periodKey === p.key
                ? 'bg-blue-600 text-white'
                : 'text-content-secondary hover:bg-surface-hover'
            }`}
          >
            {p.label}
          </button>
        ))}
      </div>
      {/* Custom range */}
      <DateField kind="range" allowOpen className="h-10 max-md:h-auto"
        from={periodKey === 'custom' ? customFrom : ''}
        to={periodKey === 'custom' ? customTo : ''}
        max={toDateStr(new Date())}
        ariaLabelFrom={t('dashboard.range.start')} ariaLabelTo={t('dashboard.range.end')}
        onChange={r => { setPeriodKey('custom'); setCustomFrom(r.from); setCustomTo(r.to); }} />
    </>
  );

  // 読込中も同じ位置に出す（期間を先に切り替えられる・骨架が明けても動かない）
  const detailHeader = (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <h2 id="dashboard-detail-title" className="text-base font-semibold text-content-heading">{t('home.detail.title')}</h2>
      <span className="text-sm text-content-secondary">{rangeText}</span>
      <div className="ml-auto flex flex-wrap items-center gap-2 max-md:w-full">{periodControls}</div>
    </div>
  );

  const headerActions = (
    <>
      <button
        type="button"
        onClick={refreshAll}
        disabled={refreshing}
        className="system-action flex items-center gap-1.5 px-3 py-1.5 bg-surface-card border-line rounded-lg text-sm text-content-secondary
          hover:bg-surface-hover transition-all disabled:opacity-50" style={{ borderWidth: '1px' }}
      >
        <svg className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
        </svg>
        {t('common.refresh')}
      </button>
    </>
  );

  // 最初の集計が読めないのに骨架を出し続けない（出口を消さない）
  if (!loading && !data && statsError) {
    return (
      <>
      <PageHeader title={t('nav.menu.dashboard')} subtitle={headerSubtitle} actions={headerActions} />
      <div className="px-4 md:px-6 space-y-6 max-w-[1600px]">
        <HomeTopBlocks home={home} homeLoading={!homeSettled || !checks.settled} homeFailed={homeFailed}
        attention={attention} asOfText={asOfTime} onRetryHome={() => { void fetchHome(); }}
        onRetryChecks={retryChecks} retrying={checks.recheck.running} onDismissAlerts={() => { void dismissAlerts(); }} />
        <LoadFailedPanel className="system-panel bg-surface-card rounded-xl" testId="dashboard-load-failed" message={statsError} onRetry={() => { setLoading(true); void fetchData(); }} />
      </div>
      </>
    );
  }

  if (loading || !data || !materialReminder.settled || !checks.settled || !homeSettled) {
    return (
      <>
      <PageHeader title={t('nav.menu.dashboard')} subtitle={headerSubtitle} actions={headerActions} />
      <div className="px-4 md:px-6 space-y-6 max-w-[1600px]">
        <HomeTopBlocks home={null} homeLoading homeFailed={false} attention={null} asOfText="" onRetryHome={() => {}}
          onRetryChecks={() => {}} retrying={false} onDismissAlerts={() => {}} />
        <div className="border-t border-line pt-5">{detailHeader}</div>
      </div>
      <SkeletonDashboard />
      </>
    );
  }

  const s = data.todaySummary;
  const catTotal = data.categoryBreakdown.reduce((acc, c) => acc + c.totalAmount, 0);
  const maxProductAmount = data.topProducts.length > 0 ? data.topProducts[0].totalAmount : 1;
  const totalStatusSlips = data.statusSummary.savedCount + data.statusSummary.printedCount + data.statusSummary.ledgerConfirmedCount;

  return (
    <div className="system-page" data-system-page="Dashboard">
    {/* 税理士資料の確認待ち・顧客資料の未完成は見出しの上に残す（0 件の日は何も画かない） */}
    <div className="px-4 pt-4 md:px-6 md:pt-6 space-y-6 max-w-[1600px] empty:hidden">
      <TaxMaterialReminderRow reminder={materialReminder} />
      <ProfileGapPanel />
    </div>

    <PageHeader title={t('nav.menu.dashboard')} subtitle={headerSubtitle} actions={headerActions} />

    <div className="px-4 pb-4 md:px-6 [@media(min-width:768px)_and_(pointer:fine)]:pb-6 space-y-6 max-w-[1600px]">

      <HomeTopBlocks home={home} homeLoading={!homeSettled || !checks.settled} homeFailed={homeFailed}
        attention={attention} asOfText={asOfTime} onRetryHome={() => { void fetchHome(); }}
        onRetryChecks={retryChecks} retrying={checks.recheck.running} onDismissAlerts={() => { void dismissAlerts(); }} />

      {/* ── 詳しく（期間を選んで見る）── */}
      <section aria-labelledby="dashboard-detail-title" className="space-y-4 border-t border-line pt-5" data-testid="dashboard-detail">
      {detailHeader}
      <FloatingNotice>{statsError && <div data-no-jump="float" role="alert" className="system-panel p-4 text-content-secondary">{t('dashboard.error.staleData', { error: statsError })}</div>}</FloatingNotice>
      {/* ── ROW 1: KPI Stat Tiles ── */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-4">
        <StatTile
          label={t('dashboard.kpi.slips', { period: activePeriod.kpiPrefix })}
          value={s.slipCount} unit="枚" icon={ICON_SLIP} accent="blue"
          change={isAllTime ? NO_CHANGE : pctChange(s.slipCount, s.yesterdaySlipCount)}
          compLabel={compLabel}
        />
        <StatTile
          label={t('dashboard.kpi.purchaseAmount', { period: activePeriod.kpiPrefix })}
          value={s.totalAmount} unit="円" icon={ICON_YEN} accent="emerald"
          change={isAllTime ? NO_CHANGE : pctChange(s.totalAmount, s.yesterdayTotalAmount)}
          compLabel={compLabel}
        />
        {/* 売上は仕入と別掲。左の「合計金額」に売上が入っていないことは画面から
            見えないので、隣に並べて初めて口径が読める（F8-E） */}
        <StatTile
          label={t('dashboard.kpi.saleAmount', { period: activePeriod.kpiPrefix })}
          value={s.saleAmount ?? 0} unit="円" icon={ICON_YEN} accent="copper"
          change={isAllTime ? NO_CHANGE : pctChange(s.saleAmount ?? 0, s.yesterdaySaleAmount ?? 0)}
          compLabel={compLabel}
          caption={t('home.detail.saleCaption')}
        />
        <Card className="system-panel min-w-0 p-4 lg:p-5 col-span-2 order-last md:col-span-1 md:order-none" data-testid="dashboard-quantities">
          <div className="flex items-start justify-between gap-2 mb-3">
            <h2 className="text-sm font-semibold text-content-secondary">{t('dashboard.kpi.purchaseQuantity', { period: activePeriod.kpiPrefix })}</h2>
            <span className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0 accent-amber-bg accent-amber">{ICON_SCALE}</span>
          </div>
          <QuantityBreakdownView breakdown={s.quantityBreakdown} comparison={s.yesterdayQuantityBreakdown} comparisonLabel={isAllTime ? undefined : compLabel} />
        </Card>
        {/* 未処理＝保存のまま＋印刷済みで出納帳に未記入の買取（裁定 250〔仮番〕: 後日払いの買取は
            支払うまで出納帳に入らないので数えない・販売は印刷で完了）。旧サーバーは印刷済み全部 */}
        {(() => {
          const unrecorded = data.statusSummary.unrecordedPurchaseCount ?? data.statusSummary.printedCount;
          const pending = data.statusSummary.savedCount + unrecorded;
          const allDone = pending === 0;
          return (
            <button
              onClick={() => navigate('/history')}
              className="system-action system-panel relative overflow-hidden p-4 lg:p-5 bg-surface-card text-left
                transition-colors hover:bg-surface-hover   "
              title={t('dashboard.pending.openTitle')}
            >
              <div className="flex items-start justify-between gap-2 mb-3">
                <span className="system-caption text-2xs font-semibold uppercase tracking-[0.1em] text-content-secondary leading-tight pt-1.5">
                  {t('dashboard.kpi.pending', { period: activePeriod.kpiPrefix })}
                </span>
                <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                  allDone ? 'accent-green-bg accent-green' : 'accent-amber-bg accent-amber'
                }`}>
                  {allDone ? '✓' : ICON_SLIP}
                </span>
              </div>
              <div className="flex items-baseline gap-1 min-w-0">
                <span className={`system-number text-2xl lg:text-[1.625rem] font-bold tabular-nums tracking-tight leading-none truncate ${
                  allDone ? 'accent-green' : 'text-content-heading'
                }`}>
                  {fmt(pending)}
                </span>
                <span className="system-caption text-xs font-medium text-content-tertiary shrink-0">{t('dashboard.unit.slip')}</span>
              </div>
              <div className="system-caption mt-3 min-h-[1.125rem] flex items-center gap-1.5 text-2xs text-content-secondary">
                {allDone
                  ? t('dashboard.pending.allDone')
                  : t('dashboard.pending.breakdown', { saved: data.statusSummary.savedCount, printed: unrecorded })}
              </div>
            </button>
          );
        })()}
      </div>

      {/* ── ROW 2: Trend Chart + Category Donut ── */}
      <div className="dash-section grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Weekly Trend */}
        <div className="system-panel lg:col-span-7 bg-surface-card rounded-xl t-shadow p-5">
          <h3 className="system-section-title text-sm font-semibold text-content mb-4">{isToday ? t('dashboard.chart.weekly') : t('dashboard.chart.recent30')}</h3>
          {data.weeklyTrend.length > 0 ? (
            <ResponsiveContainer width="100%" height={260}>
              <AreaChart data={data.weeklyTrend}>
                <defs>
                  <linearGradient id="gAmount" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.25} />
                    <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={ax.grid} />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} stroke={ax.axis} />
                <YAxis
                  yAxisId="left" tick={{ fontSize: 11 }} stroke={ax.axis}
                  tickFormatter={(v: number) => fmtCompact(v, locale)}
                />
                <YAxis yAxisId="right" orientation="right" tick={{ fontSize: 11 }} stroke={ax.axis} />
                <Tooltip content={<TrendTooltip t={t} />} />
                <Legend
                  formatter={(v: string) => v === 'totalAmount' ? t('dashboard.chart.amount') : t('dashboard.chart.count')}
                  wrapperStyle={{ fontSize: 11 }}
                />
                <Area
                  yAxisId="left" type="monotone" dataKey="totalAmount"
                  stroke="#3b82f6" fill="url(#gAmount)" strokeWidth={2.5}
                  animationDuration={1000}
                />
                <Area
                  yAxisId="right" type="monotone" dataKey="slipCount"
                  stroke="#10b981" fill="none" strokeWidth={2}
                  strokeDasharray="5 5" animationDuration={1000}
                />
              </AreaChart>
            </ResponsiveContainer>
          ) : (
            <div className="h-64 flex items-center justify-center text-content-tertiary text-sm">{t('common.noData')}</div>
          )}
        </div>

        {/* Category Donut */}
        <div className="system-panel lg:col-span-5 bg-surface-card rounded-xl t-shadow p-5">
          <h3 className="system-section-title text-sm font-semibold text-content mb-4">{t('dashboard.category.title')}</h3>
          {data.categoryBreakdown.length > 0 ? (
            <div className="space-y-3" data-testid="dashboard-category-bars">
              {data.categoryBreakdown.map((c, i) => {
                const pct = catTotal > 0 ? (c.totalAmount / catTotal) * 100 : 0;
                return (
                  <div key={c.categoryName}>
                    <div className="flex items-baseline justify-between gap-3 text-sm">
                      <span className="min-w-0 font-medium text-content [overflow-wrap:anywhere]">{c.categoryName}</span>
                      <span className="shrink-0 tabular-nums text-content">¥{fmt(c.totalAmount)} <span className="text-content-secondary">{pct.toFixed(0)}%</span></span>
                    </div>
                    <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-alt">
                      <div className="h-full rounded-full" style={{ width: `${pct}%`, background: c.color || CHART_COLORS[i % CHART_COLORS.length] }} />
                    </div>
                  </div>
                );
              })}
              <div className="flex justify-between border-t border-line pt-2 text-sm">
                <span className="text-content-secondary">{t('dashboard.total')}</span>
                <span className="font-semibold tabular-nums text-content">¥{fmt(catTotal)}</span>
              </div>
            </div>
          ) : (
            <div className="h-64 flex items-center justify-center text-content-tertiary text-sm">{t('common.noData')}</div>
          )}
        </div>
      </div>

      {/* ── ROW 3: Top Products + Top Customers ── */}
      <div className="dash-section grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Top Products */}
        <div className="system-panel bg-surface-card rounded-xl t-shadow p-5">
          <h3 className="system-section-title text-sm font-semibold text-content mb-4">{t('dashboard.products.title')}</h3>
          {data.topProducts.length > 0 ? (
            <div className="space-y-2.5">
              {data.topProducts.map((p, i) => {
                const barWidth = maxProductAmount > 0 ? (p.totalAmount / maxProductAmount) * 100 : 0;
                return (
                  <div key={p.productName} className="flex items-center gap-3">
                    <RankBadge rank={i + 1} />
                    <div className="flex-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2 mb-1">
                        <span className="text-base font-medium text-content [overflow-wrap:anywhere]">{p.productName}</span>
                        {p.category && (
                          <span className="text-sm px-1.5 py-0.5 rounded bg-surface-alt text-content-secondary max-w-full [overflow-wrap:anywhere]">{p.category}</span>
                        )}
                      </div>
                      <div className="relative h-2 bg-surface-alt rounded-full overflow-hidden">
                        <div
                          className="absolute inset-y-0 left-0 rounded-full bg-blue-600"
                          style={{ width: `${barWidth}%` }}
                        />
                      </div>
                    </div>
                    <div className="text-right min-w-0 w-[42%] sm:w-40 shrink-0">
                      <div className="text-base font-semibold text-content tabular-nums [overflow-wrap:anywhere]">¥{fmt(p.totalAmount)}</div>
                      <QuantityBreakdownView breakdown={p.quantityBreakdown} compact />
                      <div className="text-sm text-content-secondary">{t('dashboard.count', { count: p.transactionCount })}</div>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="h-48 flex items-center justify-center text-content-tertiary text-sm">{t('dashboard.noTransactions')}</div>
          )}
        </div>

        {/* Top Customers + Status */}
        <div className="space-y-6">
          {/* Top Customers */}
          <div className="system-panel bg-surface-card rounded-xl t-shadow p-5">
            <h3 className="system-section-title text-sm font-semibold text-content mb-4">{t('dashboard.customers.title')}</h3>
            {data.topCustomers.length > 0 ? (
              <div className="space-y-3">
                {data.topCustomers.map((c, i) => (
                  <div key={c.customerName} className="group flex items-center gap-3">
                    <div className={`system-caption w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold text-white ${
                      ['bg-blue-500','bg-emerald-500','bg-amber-500','bg-purple-500','bg-pink-500'][i] || 'bg-gray-500'
                    }`}>
                      {c.customerName.charAt(0)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-content truncate">{c.customerName}</div>
                      <div className="system-caption text-[10px] text-content-tertiary">{t('dashboard.customers.meta', { plate: c.plateNo || '-', count: c.slipCount })}</div>
                    </div>
                    <div className="text-sm font-semibold text-content">¥{fmt(c.totalAmount)}</div>
                    <button
                      onClick={() => handleQuickSlip(c.customerName, c.plateNo)}
                      title={t('dashboard.customers.openSlipTitle', { customer: c.customerName })}
                      className="system-action shrink-0 px-2 py-1 rounded-md text-xs font-medium border border-blue-500/30 text-blue-600 dark:text-blue-400
                        hover:bg-blue-600 hover:text-white hover:border-blue-600 transition-colors
                        opacity-80 md:opacity-0 md:group-hover:opacity-100 focus:opacity-100"
                    >
                      {t('dashboard.customers.openSlip')}
                    </button>
                  </div>
                ))}
              </div>
            ) : (
              <div className="h-24 flex items-center justify-center text-content-tertiary text-sm">{t('common.noData')}</div>
            )}
          </div>

          {/* Status Summary */}
          <div className="system-panel bg-surface-card rounded-xl t-shadow p-5">
            <h3 className="system-section-title text-sm font-semibold text-content mb-3">{t('dashboard.status.title')}</h3>
            {totalStatusSlips > 0 ? (
              <>
                <div className="flex rounded-full overflow-hidden h-3 mb-3">
                  {data.statusSummary.savedCount > 0 && (
                    <div className="bg-blue-500 transition-all" style={{ width: `${(data.statusSummary.savedCount / totalStatusSlips) * 100}%` }} />
                  )}
                  {data.statusSummary.printedCount > 0 && (
                    <div className="bg-amber-500 transition-all" style={{ width: `${(data.statusSummary.printedCount / totalStatusSlips) * 100}%` }} />
                  )}
                  {data.statusSummary.ledgerConfirmedCount > 0 && (
                    <div className="bg-green-500 transition-all" style={{ width: `${(data.statusSummary.ledgerConfirmedCount / totalStatusSlips) * 100}%` }} />
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div>
                    <div className="text-lg font-bold accent-blue">{data.statusSummary.savedCount}</div>
                    <div className="system-caption text-[10px] text-content-secondary">{t('dashboard.status.saved')}</div>
                  </div>
                  <div>
                    <div className="text-lg font-bold accent-amber">{data.statusSummary.printedCount}</div>
                    <div className="system-caption text-[10px] text-content-secondary">{t('dashboard.status.printed')}</div>
                  </div>
                  <div>
                    <div className="text-lg font-bold accent-green">{data.statusSummary.ledgerConfirmedCount}</div>
                    <div className="system-caption text-[10px] text-content-secondary">{t('dashboard.status.recorded')}</div>
                  </div>
                </div>
                {/* 全期間では「印刷済 2.6万 vs 記帳済 9千」の 1.7 万差が
                    「巨大な残作業」に見えるが、実態は Web 記帳運用開始(2026年)
                    以前の紙運用伝票 — 記帳対象ではない歴史在庫。誤読を防ぐ */}
                {isAllTime && (
                  <p className="system-note mt-2 text-[10px] leading-snug text-content-tertiary">
                    {t('dashboard.status.historyNote')}
                  </p>
                )}
              </>
            ) : (
              <div className="h-16 flex items-center justify-center text-content-tertiary text-sm">{t('common.noData')}</div>
            )}
          </div>

          {/* Cash Flow — 時間帯別活動の棒グラフは撤去（ほぼ空で行動に繋がる情報が
              無かった）ため、右列のステータスの下に収める */}
          <div className="system-panel bg-surface-card rounded-xl t-shadow p-5">
          <h3 className="system-section-title text-sm font-semibold text-content mb-4">{t('dashboard.cashFlow.title')}</h3>
          <div className="space-y-4">
            <div className="flex items-center justify-between py-2.5 border-b border-line">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg flex items-center justify-center accent-green accent-green-bg text-sm">↑</div>
                <span className="text-sm text-content-secondary">{t('dashboard.cashFlow.deposits')}</span>
              </div>
              <span className="text-sm font-semibold accent-green">+¥{fmt(data.cashFlow.totalDeposits)}</span>
            </div>
            <div className="flex items-center justify-between py-2.5 border-b border-line">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg flex items-center justify-center accent-red accent-red-bg text-sm">↓</div>
                <span className="text-sm text-content-secondary">{t('dashboard.cashFlow.payments')}</span>
              </div>
              <span className="text-sm font-semibold accent-red">-¥{fmt(data.cashFlow.totalPayments)}</span>
            </div>
            <div className="flex items-center justify-between py-2.5 border-b border-line">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-lg flex items-center justify-center accent-amber accent-amber-bg text-sm">…</div>
                <span className="text-sm text-content-secondary">{t('dashboard.cashFlow.expenses')}</span>
              </div>
              <span className="text-sm font-semibold accent-amber">-¥{fmt(data.cashFlow.totalExpenses)}</span>
            </div>
            {(data.cashFlow.totalPayablePayments ?? 0) > 0 && (
              <div className="flex items-center justify-between py-2.5 border-b border-line">
                <div className="flex items-center gap-2">
                  <div className="w-8 h-8 rounded-lg flex items-center justify-center accent-red accent-red-bg text-sm">↓</div>
                  <span className="text-sm text-content-secondary">{t('dashboard.cashFlow.payablePayments')}</span>
                </div>
                <span className="text-sm font-semibold accent-red">-¥{fmt(data.cashFlow.totalPayablePayments!)}</span>
              </div>
            )}
            {/* P2-17: 繰越を含まない期間の純増減 — 現金管理の「残高」と同名だと別物の数字が同じ顔になる。
                明細行（買掛金現金支払を含む）の加算がそのまま総額に一致する。
                全期間では開業以来の現金流出が丸ごと出て「-7.7億」のような
                驚かすだけの数字になるため、期間を絞ったときだけ表示する */}
            {!isAllTime && (
              <div className="flex items-center justify-between pt-3">
                <span className="text-sm font-medium text-content">{t('dashboard.cashFlow.net', { period: activePeriod.kpiPrefix })}</span>
                <span className={`text-xl font-bold ${data.cashFlow.balance >= 0 ? 'accent-emerald' : 'accent-red'}`}>
                  ¥{fmt(data.cashFlow.balance)}
                </span>
              </div>
            )}
          </div>
          </div>
        </div>
      </div>

      {/* ── 統計レポートへ（選んだ期間のまま開く）── */}
      <nav aria-label={t('home.detail.reportsLabel')} className="flex flex-wrap items-center gap-2" data-testid="dashboard-report-links">
        <span className="text-sm text-content-secondary">{t('home.detail.reportsLabel')}</span>
        {REPORT_LINKS.map(r => (
          <button key={r.tab} type="button" onClick={() => navigate(buildReportUrl(r.tab, getApiRange()))}
            className="system-action min-h-9 rounded-lg border border-line bg-surface-card px-3 text-sm text-content hover:bg-surface-hover">
            {t(r.labelKey)} →
          </button>
        ))}
      </nav>
      </section>
    </div>
    </div>
  );
}
