import { lazy, Suspense, useEffect, useState, Component, type ReactNode } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import Layout from './components/Layout';
import { PAGE_FALLBACK } from './components/PageTransition';
import ProtectedRoute from './components/ProtectedRoute';
import RequireRole from './components/RequireRole';
import RoleLanding from './components/RoleLanding';
import GlobalToaster from './components/GlobalToaster';
import ReauthDialog from './components/ReauthDialog';
import IdScanDriver from './components/customer/IdScanDriver';
import CounterDeviceDriver from './components/counter/CounterDeviceDriver';
import SlotPrizeDriver from './components/counter/SlotPrizeDriver';
import { LanguageProvider } from './i18n/LanguageProvider';
import PinGate from './components/PinGate';
import { startEditLogRecording } from './stores/useSlipEditLogStore';
import LoginPage from './pages/LoginPage';
import { useAuthStore } from './stores/useAuthStore';
import { useI18n } from './i18n/useI18n';
import { fieldDemoRouteEnabled } from './field/fieldRouteGate';
import { recoverFromStaleChunk, staleChunkErrorView, type StaleChunkOutcome } from './utils/staleChunk';

const Dashboard = lazy(() => import('./pages/Dashboard'));
const NewSlip = lazy(() => import('./pages/NewSlip'));
const FieldWorkViewerPage = lazy(() => import('./pages/FieldWorkViewerPage'));
const FieldDemoRoute = lazy(() => import('./field/FieldDemoRoute'));
const FieldLiveRoute = lazy(() => import('./field/FieldLiveRoute'));
const FIELD_DEMO_ROUTE = fieldDemoRouteEnabled(import.meta.env);

const TransactionHistory = lazy(() => import('./pages/TransactionHistory'));
const ScaleHistoryPage = lazy(() => import('./pages/ScaleHistoryPage'));
const CustomerManagement = lazy(() => import('./pages/CustomerManagement'));
const CustomerFollowPage = lazy(() => import('./pages/CustomerFollowPage'));
const PriceManagement = lazy(() => import('./pages/PriceManagement'));
const Reports = lazy(() => import('./pages/Reports'));
const RemarkSettings = lazy(() => import('./pages/RemarkSettings'));
const CompanySettingsPage = lazy(() => import('./pages/CompanySettingsPage'));
const CashEntryRoute = lazy(() => import('./pages/CashEntryRoute'));
const CashDailyPage = lazy(() => import('./pages/CashDailyPage'));
const CashLedgerPage = lazy(() => import('./pages/CashLedgerPage'));
const PettyCashPage = lazy(() => import('./pages/PettyCashPage'));
const ChangePasswordPage = lazy(() => import('./pages/ChangePasswordPage'));
const NotificationSettingsPage = lazy(() => import('./pages/NotificationSettingsPage'));
const ExpenseAccountsPage = lazy(() => import('./pages/ExpenseAccountsPage'));
const OffSlipChargeTypesPage = lazy(() => import('./pages/OffSlipChargeTypesPage'));
const OffSlipChargeStatsPage = lazy(() => import('./pages/OffSlipChargeStatsPage'));
const OperatorManagementPage = lazy(() => import('./pages/OperatorManagementPage'));
const LookupDeviceSettingsPage = lazy(() => import('./pages/LookupDeviceSettingsPage'));
const StoreAgentSettingsPage = lazy(() => import('./pages/StoreAgentSettingsPage'));
const PayablesPage = lazy(() => import('./pages/PayablesPage'));
const PayLaterPage = lazy(() => import('./pages/PayLaterPage'));
const TaxReportPage = lazy(() => import('./pages/TaxReportPage'));
const LegalLedgerPage = lazy(() => import('./pages/LegalLedgerPage'));
const LegalLedgerStaleAfterSignPage = lazy(() => import('./pages/LegalLedgerStaleAfterSignPage'));
const TaxReportReviewPage = lazy(() => import('./pages/TaxReportReviewPage'));
const SalesRecordsPage = lazy(() => import('./pages/SalesRecordsPage'));
const PurchaseMatrixPage = lazy(() => import('./pages/PurchaseMatrixPage'));
const ReceivablesPage = lazy(() => import('./pages/ReceivablesPage'));
const PriceCenterPage = lazy(() => import('./pages/ProductPriceCenterPage'));
const PublicPricePage = lazy(() => import('./pages/PublicPricePage'));
const SyncHealthPage = lazy(() => import('./pages/SyncHealthPage'));
const CounterUxStatsPage = lazy(() => import('./pages/CounterUxStatsPage'));
const AppearanceSettingsPage = lazy(() => import('./pages/AppearanceSettingsPage'));
const SettingsHubPage = lazy(() => import('./pages/SettingsHubPage'));
const SetPinPage = lazy(() => import('./pages/SetPinPage'));
const PinSettingsPage = lazy(() => import('./pages/PinSettingsPage'));
const PinPolicySettingsPage = lazy(() => import('./pages/PinPolicySettingsPage'));
const CounterTabletPage = lazy(() => import('./pages/CounterTabletPage'));
const MetalTrendPage = lazy(() => import('./pages/MetalTrendPage'));
const EmergencyLockPage = lazy(() => import('./pages/EmergencyLockPage'));
const EmergencyRecoverPage = lazy(() => import('./pages/EmergencyRecoverPage'));
const CounterDevicesPage = lazy(() => import('./pages/CounterDevicesPage'));
const CounterTodayPage = lazy(() => import('./pages/CounterTodayPage'));
const CounterPerksPage = lazy(() => import('./pages/CounterPerksPage'));
const CounterScreenPage = lazy(() => import('./pages/CounterScreenPage'));

function NotFound() {
  const { t } = useI18n();
  return (
    <div className="flex flex-col items-center justify-center h-full gap-3 text-content">
      <h1 className="text-3xl font-bold">404</h1>
      <p className="text-content-secondary text-sm">{t('app.notFound.message')}</p>
      <a href="/new-slip" className="mt-2 px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm transition-colors">
        {t('app.notFound.back')}
      </a>
    </div>
  );
}

// Error Boundary to prevent white screen on runtime errors
// 発布で消えた塊（古い画面が読みに行った assets の JS）なら一度だけ自動で読み直す（utils/staleChunk.ts）
type ErrorBoundaryLabels = { title: string; reload: string; staleTitle: string; staleHint: string };
class ErrorBoundary extends Component<{
  children: ReactNode;
  labels: ErrorBoundaryLabels;
}, { hasError: boolean; error: Error | null; chunk: StaleChunkOutcome | 'not-chunk' }> {
  constructor(props: { children: ReactNode; labels: ErrorBoundaryLabels }) {
    super(props);
    this.state = { hasError: false, error: null, chunk: 'not-chunk' };
  }
  static getDerivedStateFromError(error: Error) {
    // 2 回呼ばれても読み直しは 1 回だけ（staleChunk 側が覚えている）
    return { hasError: true, error, chunk: recoverFromStaleChunk(error) };
  }
  render() {
    if (this.state.hasError) {
      const view = staleChunkErrorView(this.state.error, this.state.chunk);
      if (view === 'none') return null;
      const stale = view === 'stale';
      return (
        <div className="flex flex-col items-center justify-center h-screen text-content p-8" style={{ backgroundColor: 'rgb(var(--layout-bg))' }} data-testid={stale ? 'app-error-stale' : 'app-error'}>
          <h1 className="text-2xl font-bold mb-4">{stale ? this.props.labels.staleTitle : this.props.labels.title}</h1>
          <p className="text-content-secondary mb-2 text-sm max-w-lg text-center">
            {stale ? this.props.labels.staleHint : (this.state.error?.message || 'Unknown error')}
          </p>
          <button
            onClick={() => { this.setState({ hasError: false, error: null, chunk: 'not-chunk' }); window.location.reload(); }}
            className="mt-4 px-6 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg transition-colors"
          >
            {this.props.labels.reload}
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

function LocalizedErrorBoundary({ children }: { children: ReactNode }) {
  const { t } = useI18n();
  return (
    <ErrorBoundary labels={{ title: t('app.error.title'), reload: t('app.error.reload'), staleTitle: t('app.error.staleTitle'), staleHint: t('app.error.staleHint') }}>
      {children}
    </ErrorBoundary>
  );
}

function AuthenticatedReauth() {
  const isAuthenticated = useAuthStore(s => s.isAuthenticated);
  return isAuthenticated ? <ReauthDialog /> : null;
}

export default function App() {
  const [ready, setReady] = useState(false);
  const restore = useAuthStore(s => s.restore);

  // Restore auth state from localStorage on app start
  useEffect(() => {
    restore();
    setReady(true);
  }, [restore]);

  /**
   * 入力の記録を開始する。
   *
   * <p><b>NewSlip ではなく App で張る。</b> 取引履歴や顧客詳細から
   * `addTabFromSlip` / `addTabFromSlipCopy` が呼ばれるとき、
   * 伝票入力ページはまだマウントされていないことがある。</p>
   */
  useEffect(() => startEditLogRecording(), []);

  if (!ready) return null;

  return (
    /* 画面の文言だけを切り替える供給元。伝票印刷・CSV・PDF はここを通らない */
    <LanguageProvider>
      <LocalizedErrorBoundary>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          {/* 外場（DT3）。本番の版は本物だけ（FieldLiveRoute）、偽データの見本は開発サーバー／VITE_FIELD_DEMO=1 だけ —— fieldRouteGate.ts */}
          <Route path="/field" element={<Suspense fallback={PAGE_FALLBACK}>{FIELD_DEMO_ROUTE ? <FieldDemoRoute /> : <FieldLiveRoute />}</Suspense>} />
          <Route path="/change-password" element={
            <ProtectedRoute>
              <Suspense fallback={PAGE_FALLBACK}><ChangePasswordPage /></Suspense>
            </ProtectedRoute>
          } />
          {/* 緊急ロック（裁定 300）。特別アカウントだけの頁: PinGate・Layout に入れない（メニューも業務画面も出さない）。
              パスワードを忘れたときの再設定はログインなしで開く */}
          <Route path="/emergency-lock" element={
            <ProtectedRoute>
              <Suspense fallback={PAGE_FALLBACK}><EmergencyLockPage /></Suspense>
            </ProtectedRoute>
          } />
          <Route path="/emergency-recover" element={
            <Suspense fallback={PAGE_FALLBACK}><EmergencyRecoverPage /></Suspense>
          } />
          <Route path="/set-pin" element={
            <ProtectedRoute>
              <Suspense fallback={PAGE_FALLBACK}><SetPinPage /></Suspense>
            </ProtectedRoute>
          } />
          {/* 🔴 カウンター受付端末（iPad・V93）。**ProtectedRoute にも PinGate にも入れない** ——
              操作員の JWT を持たない設備で、PIN を聞く相手も居ない。持っているのは
              設備資格 1 本だけで、叩けるのは「この 1 回の接客」の 4 端点のみ（裁定 B-12）。
              ⚠️ `/` の配下へ移すと、無人の iPad が 3 分で施錠されて客の前で PIN を聞く。 */}
          <Route path="/counter" element={
            <Suspense fallback={PAGE_FALLBACK}><CounterTabletPage /></Suspense>
          } />
          {/* お客様に見せる「相場のうごき」（大王 2026-11-19）。**ログインなしで開く** —— 店の端末でも客の手機でも、
              LINE で送った先でも同じ頁。ProtectedRoute・PinGate・Layout に入れない（客に PIN を聞かない・菜单を見せない）。
              叩くのは公開口 GET /public/metal-trend の 1 本だけ。 */}
          <Route path="/trend" element={
            <Suspense fallback={PAGE_FALLBACK}><MetalTrendPage /></Suspense>
          } />
          {/* OCR 端末の画面を観る別窓（2026-10-16）。開いたまま柜台の横に置くので PinGate・Layout には入れない
              （3 分で施錠されると客が止まった瞬間を見逃す）。認証と役割は通常どおり。 */}
          <Route path="/counter-screen" element={
            <ProtectedRoute>
              <RequireRole roles={['ADMIN', 'OPERATOR']}>
                <Suspense fallback={PAGE_FALLBACK}><CounterScreenPage /></Suspense>
              </RequireRole>
            </ProtectedRoute>
          } />
          <Route path="/" element={
            <ProtectedRoute>
              <PinGate>
                <Layout />
              </PinGate>
            </ProtectedRoute>
          }>
            <Route index element={<RoleLanding />} />
            <Route path="dashboard" element={<RequireRole roles={['ADMIN']}><Dashboard /></RequireRole>} />
            <Route path="new-slip" element={<NewSlip />} />
            <Route path="field-work" element={<RequireRole roles={['ADMIN', 'OPERATOR']}><FieldWorkViewerPage /></RequireRole>} />

            <Route path="history" element={<TransactionHistory />} />
            <Route path="scale-history" element={<ScaleHistoryPage />} />
            <Route path="customers" element={<CustomerManagement />} />
            <Route path="customer-follow" element={<RequireRole roles={['ADMIN', 'OPERATOR']}><CustomerFollowPage /></RequireRole>} />
            <Route path="products" element={<PriceManagement />} />
            <Route path="price-center" element={<PriceCenterPage />} />
            <Route path="reports" element={<RequireRole roles={['ADMIN']}><Reports /></RequireRole>} />
            <Route path="counter-ux-stats" element={<RequireRole roles={['ADMIN']}><CounterUxStatsPage /></RequireRole>} />
            {/* 現金日結（新・横並び版）。2026-10-16 大王「切到正式页面上去」で /cash の本体にした。
                /cash/new は旧ブックマーク用に同じ画面。旧画面は /cash/old（メニューに出さない・コードは残す・権限は /cash と同線） */}
            <Route path="cash" element={<CashDailyPage />} />
            <Route path="cash/new" element={<CashDailyPage />} />
            <Route path="cash/old" element={<CashEntryRoute />} />
            {/* 出納帳（月次査帳）。権限は /cash と同線 — GET のみ・ロール制限なし */}
            <Route path="ledger" element={<CashLedgerPage />} />
            <Route path="petty-cash" element={<PettyCashPage />} />
            <Route path="payables" element={<PayablesPage />} />
            <Route path="pay-later" element={<PayLaterPage />} />
            <Route path="tax-reports" element={<RequireRole roles={['ADMIN']}><TaxReportPage /></RequireRole>} />
            <Route path="legal-ledger" element={<RequireRole roles={['ADMIN']}><LegalLedgerPage /></RequireRole>} />
            <Route path="legal-ledger/stale-after-sign" element={<RequireRole roles={['ADMIN']}><LegalLedgerStaleAfterSignPage /></RequireRole>} />
            <Route path="tax-reports/:year/:month/review" element={<RequireRole roles={['ADMIN']}><TaxReportReviewPage /></RequireRole>} />
            <Route path="sales-records" element={<RequireRole roles={['ADMIN']}><SalesRecordsPage /></RequireRole>} />
            <Route path="purchase-matrix" element={<RequireRole roles={['ADMIN', 'OPERATOR']}><PurchaseMatrixPage /></RequireRole>} />
            <Route path="receivables" element={<RequireRole roles={['ADMIN']}><ReceivablesPage /></RequireRole>} />
            {/* 旧官网公開価格は ADMIN 保守用。日常の公開操作は /price-center へ移行済み */}
            <Route path="public-prices" element={<RequireRole roles={['ADMIN']}><PublicPricePage /></RequireRole>} />
            <Route path="sync-health" element={<SyncHealthPage />} />
            {/* 設定のまとめ頁（2026-10-26）。門は無い・札はロールで絞る。各頁の門は下のまま */}
            <Route path="settings" element={<SettingsHubPage />} />
            <Route path="settings/appearance" element={<AppearanceSettingsPage />} />
            <Route path="settings/remarks" element={<RemarkSettings />} />
            <Route path="settings/company" element={<RequireRole roles={['ADMIN']}><CompanySettingsPage /></RequireRole>} />
            <Route path="settings/notifications" element={<RequireRole roles={['ADMIN']}><NotificationSettingsPage /></RequireRole>} />
            <Route path="settings/expense-accounts" element={<RequireRole roles={['ADMIN']}><ExpenseAccountsPage /></RequireRole>} />
            <Route path="settings/off-slip-charge-types" element={<RequireRole roles={['ADMIN']}><OffSlipChargeTypesPage /></RequireRole>} />
            <Route path="off-slip-charges" element={<RequireRole roles={['ADMIN', 'OPERATOR']}><OffSlipChargeStatsPage /></RequireRole>} />
            <Route path="settings/operators" element={<RequireRole roles={['ADMIN']}><OperatorManagementPage /></RequireRole>} />
            <Route path="settings/lookup-devices" element={<RequireRole roles={['ADMIN']}><LookupDeviceSettingsPage /></RequireRole>} />
            <Route path="settings/store-agents" element={<RequireRole roles={['ADMIN']}><StoreAgentSettingsPage /></RequireRole>} />
            {/* 今日の受付（V123・BOARD #66）。朝の開始は現場の操作員が押すので ADMIN / OPERATOR */}
            <Route path="settings/counter-today" element={<RequireRole roles={['ADMIN', 'OPERATOR']}><CounterTodayPage /></RequireRole>} />
            <Route path="settings/counter-perks" element={<RequireRole roles={['ADMIN', 'OPERATOR']}><CounterPerksPage /></RequireRole>} />
            <Route path="settings/counter-devices" element={<RequireRole roles={['ADMIN']}><CounterDevicesPage /></RequireRole>} />
            <Route path="settings/pin" element={<PinSettingsPage />} />
            <Route path="settings/pin-policy" element={<RequireRole roles={['ADMIN']}><PinPolicySettingsPage /></RequireRole>} />
            <Route path="*" element={<NotFound />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
      <GlobalToaster />
      {/*
        ログインの期限（毎朝 4:00）が営業中に来たら、頁を捨てずにパスワードだけ聞き直す小窓（大王 2026-11-16）。
        置き場所の理由は下の IdScanDriver と同じ —— 頁移動・PinGate の施錠で張り直されない位置。ログイン中だけ居る
      */}
      <AuthenticatedReauth />
      {/*
        走っているスキャンを進める常駐部品（第 2 便 2-B）。何も描かない。
        🔴 **置き場所が仕様の一部**: LanguageProvider の中・BrowserRouter の外。
        Layout の中へ移すと PinGate が施錠のたびに落とす（別アプリへ切り替えただけでも施錠する）。
        BrowserRouter の中へ移すと PageTransition の key={pathname} で毎回張り直される。
        どちらも大王の裁定「扫描……不耽误标签间的跳转」を静かに破る。
      */}
      <IdScanDriver />
      {/*
        この PC の既定 iPad が繋がっているかを追う常駐部品（大王の裁定 2026-09-18・②）。
        置き場所の理由は上の IdScanDriver と同じ —— 頁移動と施錠で張り直されない位置。
        これが止まると「iPad を開いたのに交给 iPad が灰色のまま」になる。
      */}
      <CounterDeviceDriver />
      {/* 明細待ちスロットの当たり（PC 右上の浮き層）。置き場所の理由は上と同じ */}
      <SlotPrizeDriver />
      </LocalizedErrorBoundary>
    </LanguageProvider>
  );
}
