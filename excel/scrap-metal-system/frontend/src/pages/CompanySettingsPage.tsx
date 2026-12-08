import CounterFaceLookupPanel from '../components/settings/CounterFaceLookupPanel';
import DemoResetPanel from '../components/demo/DemoResetPanel';
import { useState, useEffect, useRef, useMemo, useId } from 'react';
import type { CompanySettings } from '../types';
import { companySettingsApi } from '../api/companySettings';
import { useCompanySettingsStore } from '../stores/useCompanySettingsStore';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../api/client';
import PageHeader from '../components/PageHeader';
import { useI18n } from '../i18n/useI18n';
import ScannerConfigurationPanel from '../components/settings/ScannerConfigurationPanel';
import IdDocumentOcrProviderPanel from '../components/settings/IdDocumentOcrProviderPanel';
import YardPlateReaderPanel from '../components/settings/YardPlateReaderPanel';
import CounterScreenRecordingPanel from '../components/settings/CounterScreenRecordingPanel';
import PcTracePanel from '../components/settings/PcTracePanel';
import CounterVoiceCuesPanel from '../components/settings/CounterVoiceCuesPanel';
import CounterVoiceSetPanel from '../components/settings/CounterVoiceSetPanel';
import CounterVoiceFamiliarPanel from '../components/settings/CounterVoiceFamiliarPanel';
import CounterSlotBandsPanel from '../components/settings/CounterSlotBandsPanel';
import MonthlyPurchaseTargetPanel from '../components/settings/MonthlyPurchaseTargetPanel';
import { Link, useLocation } from 'react-router-dom';
import { COMPANY_SETTINGS_TABS, tabFromHash, type CompanySettingsTab } from '../utils/companySettingsTabs';
import DateField from '../components/ui/DateField';
import { ReviewQr } from '../components/counter/CounterReviewAsk';
import { reviewUrlAcceptable } from '../utils/counterReviewAsk';

const defaultSettings: CompanySettings = {
  companyName: '',
  logoImage: null,
  sloganText: 'リサイクル管理システム',
  postalCode: '',
  address: '',
  phone: '',
  fax: '',
  businessHours: '',
  stampImage: null,
  registrationNumber: '',
  antiqueDealerLicenseNo: '',
  metalScrapNotificationNo: '',
  footerNote1: '',
  footerNote2: '',
  invoiceTitle: '仕入伝票',
  weightTicketTitle: '計量票',
  copy1Label: '仕入伝票（控）',
  copy2Label: '仕入伝票',
  webPrimarySince: null,
};

export default function CompanySettingsPage() {
  const { t } = useI18n();
  const [settings, setSettings] = useState<CompanySettings>(defaultSettings);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dateError, setDateError] = useState('');
  const [savedSettings, setSavedSettings] = useState<CompanySettings>(defaultSettings);
  const location = useLocation();
  // 頁签は URL の #… と対にする（録画の容量の横幅が #counter-screen-recording へ飛んで来る）
  const [tab, setTab] = useState<CompanySettingsTab>(() => tabFromHash(location.hash));
  useEffect(() => { setTab(tabFromHash(location.hash)); }, [location.hash]);
  // 頁签でない錨（#counter-screen-recording など）はその欄まで送る
  useEffect(() => {
    const id = location.hash.replace(/^#/, '');
    if (!id || loading || (COMPANY_SETTINGS_TABS as readonly string[]).includes(id)) return;
    const raf = requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(raf);
  }, [location.hash, loading]);
  const selectTab = (key: CompanySettingsTab) => {
    setTab(key);
    try { window.history.replaceState(window.history.state, '', `#${key}`); } catch { /* 錨が書けなくても頁签は替わる */ }
  };
  const fileInputRef = useRef<HTMLInputElement>(null);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const hasChanges = useMemo(() => {
    return JSON.stringify(settings) !== JSON.stringify(savedSettings);
  }, [settings, savedSettings]);

  useEffect(() => {
    companySettingsApi
      .get()
      .then((res) => {
        setSettings(res.data);
        setSavedSettings(res.data);
      })
      .catch((err) => toast.error(getApiErrorMessage(err, t('companySettings.error.load'))))
      .finally(() => setLoading(false));
  }, [t]);

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await companySettingsApi.save(settings);
      setSettings(res.data);
      setSavedSettings(res.data);
      // Refresh global store so Layout updates immediately
      useCompanySettingsStore.setState({ settings: res.data });
      toast.success(t('companySettings.success.save'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('companySettings.error.save')));
    } finally {
      setSaving(false);
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 500 * 1024) {
      toast.error(t('companySettings.image.maxSize'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setSettings((s) => ({ ...s, logoImage: reader.result as string }));
    };
    reader.readAsDataURL(file);
  };

  const handleStampUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 500 * 1024) {
      toast.error(t('companySettings.image.maxSize'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = reader.result as string;
      // 画素の門番（字節ではなく画素）。印章は紙の上で約20mmに印刷される —
      // 400px 未満だと約500dpi を割り、印章だけが周囲の文字よりぼやける。
      // 旧印章(Excel由来)は 95px しかなく、これが「章がにじむ」の正体だった。
      // 止めはしない（今すぐ替える画像が無い場合もある）— 警告して保存は通す。
      const probe = new Image();
      probe.onload = () => {
        if (Math.min(probe.width, probe.height) < 400) {
          toast.warning(
            t('companySettings.stamp.lowResolution', { width: probe.width, height: probe.height }),
            { duration: 8000 }
          );
        }
        setSettings((s) => ({ ...s, stampImage: dataUrl }));
      };
      probe.onerror = () => setSettings((s) => ({ ...s, stampImage: dataUrl }));
      probe.src = dataUrl;
    };
    reader.readAsDataURL(file);
  };

  const update = (field: keyof CompanySettings, value: string | null) => {
    setSettings((s) => ({ ...s, [field]: value }));
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center h-full">
        <div className="w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  return (
    <div className="system-page" data-system-page="CompanySettingsPage">
      <PageHeader title={t('companySettings.title')} subtitle={t('companySettings.subtitle')} />
      <div className="px-4 pb-[calc(96px+env(safe-area-inset-bottom,0px))] md:px-6 [@media(min-width:768px)_and_(pointer:fine)]:pb-6 max-w-4xl">
        {/* 演示套件「デモをリセット」: デモ環境・管理者だけ描く（本番は null） */}
        <DemoResetPanel />
        <div role="tablist" aria-label={t('companySettings.title')} className="mb-5 flex gap-1 overflow-x-auto border-b border-line">
          {COMPANY_SETTINGS_TABS.map((key) => (
            <button key={key} type="button" role="tab" id={`company-tab-${key}`} aria-selected={tab === key}
              data-testid={`company-settings-tab-${key}`}
              className={`-mb-px min-h-11 whitespace-nowrap border-b-2 px-3 text-sm ${tab === key ? 'border-blue-600 font-semibold text-blue-600 dark:text-blue-400' : 'border-transparent text-content-secondary'}`}
              onClick={() => selectTab(key)}>
              {t(`companySettings.tab.${key}`)}
            </button>
          ))}
          <Link to="/settings/notifications" data-testid="company-settings-tab-notifications"
            className="-mb-px flex min-h-11 items-center whitespace-nowrap border-b-2 border-transparent px-3 text-sm text-content-secondary">
            {t('companySettings.tab.notifications')}
          </Link>
        </div>
        <div role="tabpanel" aria-labelledby="company-tab-basic" hidden={tab !== 'basic'}>
        {/* ロゴ・ブランド設定 */}
        <div className="system-panel bg-surface-card rounded-xl shadow-lg border border-line overflow-hidden mb-6">
          <div className="px-5 py-3.5 bg-surface-alt border-b border-blue-500/20 border-line">
            <h2 className="system-section-title font-semibold accent-blue text-sm">{t('companySettings.brand.title')}</h2>
            <p className="system-note text-xs text-content-tertiary mt-0.5">{t('companySettings.brand.hint')}</p>
          </div>
          <div className="p-5">
            <div className="flex flex-col md:flex-row items-center md:items-start gap-4 md:gap-6">
              {/* Logo preview */}
              <div className="flex flex-col items-center gap-2 flex-shrink-0">
                <div className="w-20 h-20 border-2 border-dashed border-line rounded-xl flex items-center justify-center bg-surface-alt overflow-hidden">
                  {settings.logoImage ? (
                    <img
                      src={settings.logoImage}
                      alt={t('companySettings.logo.alt')}
                      className="w-full h-full object-cover rounded-lg"
                    />
                  ) : (
                    <div className="w-full h-full rounded-lg bg-slate-700 flex items-center justify-center text-white font-bold text-2xl">
                      {(settings.companyName || '金').charAt(0)}
                    </div>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <button
                    onClick={() => logoInputRef.current?.click()}
                    className="system-action px-3 py-1.5 bg-blue-600 text-white rounded-lg text-xs font-medium hover:bg-blue-700 transition-colors"
                  >
                    {t('companySettings.change')}
                  </button>
                  {settings.logoImage && (
                    <button
                      onClick={() => update('logoImage', null)}
                      className="system-action px-3 py-1.5 border border-red-500/30 text-red-600 rounded-lg text-xs font-medium hover:bg-red-500/10 transition-colors"
                    >
                      {t('companySettings.delete')}
                    </button>
                  )}
                </div>
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/gif,image/svg+xml"
                  className="hidden"
                  onChange={handleLogoUpload}
                />
              </div>
              {/* Company name & slogan */}
              <div className="flex-1 w-full space-y-3">
                <Field
                  label={t('companySettings.companyNameSidebar')}
                  value={settings.companyName}
                  onChange={(v) => update('companyName', v)}
                  placeholder="仁和商事株式会社"
                />
                <Field
                  label={t('companySettings.slogan')}
                  value={settings.sloganText}
                  onChange={(v) => update('sloganText', v)}
                  placeholder="リサイクル管理システム"
                />
                <p className="system-note text-xs text-content-tertiary">
                  {t('companySettings.logo.hint')}
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* 基本情報 */}
        <div className="system-panel bg-surface-card rounded-xl shadow-lg border border-line overflow-hidden mb-6">
          <div className="px-5 py-3.5 bg-surface-alt border-b border-line">
            <h2 className="system-section-title font-semibold text-content text-sm">{t('companySettings.basic.title')}</h2>
          </div>
          <div className="p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field
                label={t('companySettings.companyName')}
                value={settings.companyName}
                onChange={(v) => update('companyName', v)}
                placeholder="仁和商事株式会社"
              />
              <Field
                label={t('companySettings.postalCode')}
                value={settings.postalCode}
                onChange={(v) => update('postalCode', v)}
                placeholder="〒243-0023"
              />
            </div>
            <Field
              label={t('companySettings.address')}
              value={settings.address}
              onChange={(v) => update('address', v)}
              placeholder="神奈川県厚木市戸田1282"
            />
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <Field
                label={t('companySettings.phone')}
                value={settings.phone}
                onChange={(v) => update('phone', v)}
                placeholder="046-401-1806"
              />
              <Field
                label={t('companySettings.fax')}
                value={settings.fax}
                onChange={(v) => update('fax', v)}
                placeholder="046-401-1806"
              />
              <Field
                label={t('companySettings.businessHours')}
                value={settings.businessHours}
                onChange={(v) => update('businessHours', v)}
                placeholder="8：00-19：00 年中無休"
              />
            </div>
            <Field
              label={t('companySettings.registrationNumber')}
              value={settings.registrationNumber}
              onChange={(v) => update('registrationNumber', v)}
              placeholder="T1234567890123"
            />
            {/* V120: 本人確認書の見出しに刷る 2 つの番号（大王 2026-09-26 11:3x）。空なら紙も空欄 */}
            <Field
              label={t('companySettings.antiqueDealerLicenseNo')}
              value={settings.antiqueDealerLicenseNo ?? ''}
              onChange={(v) => update('antiqueDealerLicenseNo', v)}
              placeholder="第000000000000号"
            />
            <Field
              label={t('companySettings.metalScrapNotificationNo')}
              value={settings.metalScrapNotificationNo ?? ''}
              onChange={(v) => update('metalScrapNotificationNo', v)}
              placeholder="第00000000号"
            />
          </div>
        </div>

        {/* Web 日常運用と Excel 緊急時書込み */}
        <div className="system-panel bg-surface-card rounded-xl shadow-lg border border-line overflow-hidden mb-6">
          <div className="px-5 py-3.5 bg-surface-alt border-b border-line">
            <h2 className="system-section-title font-semibold text-content text-sm">
              {t('companySettings.operationMode.title')}
            </h2>
            <p className="system-note text-xs text-content-tertiary mt-0.5">
              {t('companySettings.operationMode.hint')}
            </p>
          </div>
          <div className="p-5 space-y-3">
            <label htmlFor="web-primary-since" className="system-label block text-sm font-medium text-content-secondary">
              {t('companySettings.operationMode.date')}
            </label>
            <DateField id="web-primary-since" size="l" full className="max-w-xs" value={settings.webPrimarySince ?? ''}
              onChange={(value) => update('webPrimarySince', value || null)} onErrorChange={setDateError} />
            <p className="system-note text-sm leading-relaxed text-content-secondary">
              {settings.webPrimarySince
                ? t('companySettings.operationMode.active', { date: settings.webPrimarySince })
                : t('companySettings.operationMode.pending')}
            </p>
            <p className="system-note text-xs leading-relaxed text-content-tertiary">
              {t('companySettings.operationMode.excelNotice')}
            </p>
          </div>
        </div>

        {/* V211: 受付 iPad の口コミのお願い（裁定 280〔仮番〕）。空なら iPad に一切出さない */}
        <div className="system-panel bg-surface-card rounded-xl shadow-lg border border-line overflow-hidden mb-6">
          <div className="px-5 py-3.5 bg-surface-alt border-b border-line">
            <h2 className="system-section-title font-semibold text-content text-sm">{t('companySettings.review.title')}</h2>
            <p className="system-note text-xs text-content-tertiary mt-0.5">{t('companySettings.review.hint')}</p>
          </div>
          <div className="p-5 flex flex-col gap-4 md:flex-row md:items-start">
            <div className="min-w-0 flex-1 space-y-2">
              <Field
                label={t('companySettings.review.url')}
                value={settings.googleReviewUrl ?? ''}
                onChange={(v) => update('googleReviewUrl', v)}
                placeholder="https://search.google.com/local/writereview?placeid=…"
              />
              {/* 予約枠（裁定 111）: 出ても消えても下を動かさない */}
              <p className="min-h-[20px] text-sm text-red-600" role="alert">
                {reviewUrlAcceptable(settings.googleReviewUrl ?? '') ? '' : t('companySettings.review.invalid')}
              </p>
              <ul className="system-note list-disc pl-5 text-xs leading-relaxed text-content-tertiary">
                <li>{t('companySettings.review.note1')}</li>
                <li>{t('companySettings.review.note2')}</li>
                <li>{t('companySettings.review.note3')}</li>
              </ul>
            </div>
            {/* 予約枠（裁定 111）: QR の見本の席は常に取っておき、中身だけ差し替える */}
            <div className="flex w-[140px] shrink-0 flex-col items-center gap-1 self-center md:self-start">
              <div className="flex h-[140px] w-[140px] items-center justify-center rounded-lg border border-dashed border-line">
                {(settings.googleReviewUrl ?? '').trim() !== '' && reviewUrlAcceptable(settings.googleReviewUrl ?? '')
                  ? <ReviewQr url={(settings.googleReviewUrl ?? '').trim()} px={140} />
                  : null}
              </div>
              <span className="text-xs text-content-tertiary">{t('companySettings.review.preview')}</span>
            </div>
          </div>
        </div>

        {/* V174: 月の仕入目標（日報メールの進み %・大王 2026-10-22 Q1）。この欄だけで保存する */}
        <MonthlyPurchaseTargetPanel />
        </div>

        <div role="tabpanel" aria-labelledby="company-tab-print" hidden={tab !== 'print'}>
        {/* 電子印鑑 */}
        <div className="system-panel bg-surface-card rounded-xl shadow-lg border border-line overflow-hidden mb-6">
          <div className="px-5 py-3.5 bg-surface-alt border-b border-red-500/20 border-line">
            <h2 className="system-section-title font-semibold accent-red text-sm">{t('companySettings.stamp.title')}</h2>
          </div>
          <div className="p-5">
            <div className="flex flex-col md:flex-row items-center md:items-start gap-4 md:gap-6">
              {/* Preview */}
              <div className="w-28 h-28 border-2 border-dashed border-line rounded-lg flex items-center justify-center bg-surface-alt/50 overflow-hidden flex-shrink-0">
                {settings.stampImage ? (
                  <img src={settings.stampImage} alt={t('companySettings.stamp.alt')} className="w-full h-full object-contain" />
                ) : (
                  <span className="system-caption text-xs text-content-tertiary text-center px-2">
                    {t('companySettings.stamp.emptyLine1')}
                    <br />
                    {t('companySettings.stamp.emptyLine2')}
                  </span>
                )}
              </div>
              {/* Controls */}
              <div className="flex-1 w-full space-y-3">
                <p className="text-sm text-content-secondary">
                  {t('companySettings.stamp.hint')}
                </p>
                <div className="flex gap-2">
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="system-action px-4 py-2 bg-blue-600 text-white rounded-lg text-sm font-medium hover:bg-blue-700 transition-colors"
                  >
                    {t('companySettings.image.select')}
                  </button>
                  {settings.stampImage && (
                    <button
                      onClick={() => update('stampImage', null)}
                      className="system-action px-4 py-2 border border-red-500/30 text-red-600 rounded-lg text-sm font-medium hover:bg-red-500/10 transition-colors"
                    >
                      {t('companySettings.delete')}
                    </button>
                  )}
                </div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/gif"
                  className="hidden"
                  onChange={handleStampUpload}
                />
              </div>
            </div>
          </div>
        </div>

        {/* 伝票設定 */}
        <div className="system-panel bg-surface-card rounded-xl shadow-lg border border-line overflow-hidden mb-6">
          <div className="px-5 py-3.5 bg-surface-alt border-b border-indigo-500/20 border-line">
            <h2 className="system-section-title font-semibold accent-indigo text-sm">{t('companySettings.slipTitles.title')}</h2>
          </div>
          <div className="p-5 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field
                label={t('companySettings.slipTitles.copy1')}
                value={settings.copy1Label}
                onChange={(v) => update('copy1Label', v)}
                placeholder="仕入伝票（控）"
              />
              <Field
                label={t('companySettings.slipTitles.copy2')}
                value={settings.copy2Label}
                onChange={(v) => update('copy2Label', v)}
                placeholder="仕入伝票"
              />
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <Field
                label={t('companySettings.slipTitles.copy3')}
                value={settings.weightTicketTitle}
                onChange={(v) => update('weightTicketTitle', v)}
                placeholder="計量票"
              />
            </div>
          </div>
        </div>

        {/* フッターメモ */}
        <div className="system-panel bg-surface-card rounded-xl shadow-lg border border-line overflow-hidden mb-6">
          <div className="px-5 py-3.5 bg-surface-alt border-b border-line">
            <h2 className="system-section-title font-semibold text-content text-sm">{t('companySettings.footer.title')}</h2>
          </div>
          <div className="p-5 space-y-4">
            <div>
              <label htmlFor="company-settings-page-f2" className="system-label block text-xs font-medium text-content-secondary mb-1">{t('companySettings.footer.memo1')}</label>
              <textarea id="company-settings-page-f2"
                value={settings.footerNote1}
                onChange={(e) => update('footerNote1', e.target.value)}
                className="system-field w-full border border-line bg-surface-alt text-content rounded-lg px-3 py-2 text-sm     transition-all"
                rows={2}
                placeholder="※5万円以上は、印紙代：200円はお客様のご負担となります。"
              />
            </div>
            <div>
              <label htmlFor="company-settings-page-f1" className="system-label block text-xs font-medium text-content-secondary mb-1">{t('companySettings.footer.memo2')}</label>
              <textarea id="company-settings-page-f1"
                value={settings.footerNote2}
                onChange={(e) => update('footerNote2', e.target.value)}
                className="system-field w-full border border-line bg-surface-alt text-content rounded-lg px-3 py-2 text-sm     transition-all"
                rows={2}
                placeholder="＊価格に疑問がある場合はお知らせください..."
              />
            </div>
          </div>
        </div>
        </div>

        <div role="tabpanel" aria-labelledby="company-tab-ocr" hidden={tab !== 'ocr'}>
        <ScannerConfigurationPanel />

        {/* V92: 身分証の読み取りエンジン（複合機の欄の直下 — 同じ「身分証」の話なので並べる） */}
        <IdDocumentOcrProviderPanel />

        {/* V234: 「看车牌」・F8 のナンバー読み取りモデル（大王 2026-12-05・身分証の読み取りエンジンの直下） */}
        <YardPlateReaderPanel />

        {/* OCR 画面の録画（2026-10-16）: 開関・容量・削除。OCR 端末の話なので身分証の欄に並べる */}
        <CounterScreenRecordingPanel />

        {/* 開単の操作記録（2026-10-22）: 開関と保存日数の表示。管理者だけ */}
        <PcTracePanel />

        {/* OCR の音声案内（大王 2026-10-18 裁定・10-19 草稿 v1）: 句ごとの開関。一押しで保存 */}
        <CounterVoiceCuesPanel />

        {/* 顔で探す（大王 2026-11-23）: 告示を貼った記録が無いと開けられない。こっそり撮る照合（V216）の開関は外した */}
        <CounterFaceLookupPanel />
        {/* 声の人（大王 10-28・10-29）: 案内・スロット日本語・スロット英語。句の開関の隣 */}
        <CounterVoiceSetPanel />
        <CounterVoiceFamiliarPanel />
        {/* 明細待ちスロットの金額の段（大王 2026-11-01・D 草稿 v1）: 管理者だけ。この頁のルートが ADMIN */}
        <CounterSlotBandsPanel />
        </div>

        {/* spacer for floating bar */}
        {hasChanges && <div className="h-32 md:h-16" />}
      </div>

      {/* Floating save bar */}
      <div
        className={`fixed bottom-[calc(64px+env(safe-area-inset-bottom,0px))] [@media(min-width:768px)_and_(pointer:fine)]:bottom-0 left-0 right-0 z-40 transition-all duration-300 ${hasChanges ? 'translate-y-0 opacity-100' : 'translate-y-full opacity-0 pointer-events-none'}`}
      >
        <div className="max-w-4xl mx-auto px-4 md:px-6 py-3">
          <div className="system-panel bg-surface-card border border-line rounded-xl shadow-2xl px-4 md:px-5 py-3 flex flex-col items-stretch gap-3 md:flex-row md:items-center md:justify-between">
            <div className="flex items-center gap-2 text-content-secondary text-sm">
              <svg
                className="w-4 h-4 text-amber-500"
                fill="none"
                viewBox="0 0 24 24"
                strokeWidth={2}
                stroke="currentColor"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  d="M12 9v3.75m9-.75a9 9 0 11-18 0 9 9 0 0118 0zm-9 3.75h.008v.008H12v-.008z"
                />
              </svg>
              {t('companySettings.unsaved')}
            </div>
            <div className="grid grid-cols-2 items-center gap-2 md:flex">
              <button
                onClick={() => {
                  setSettings(savedSettings);
                }}
                className="system-action min-h-12 md:min-h-10 px-4 py-2 rounded-lg text-sm font-medium text-content-secondary hover:bg-surface-hover transition-colors"
              >
                {t('companySettings.cancel')}
              </button>
              <button
                onClick={handleSave}
                disabled={saving || !!dateError || !reviewUrlAcceptable(settings.googleReviewUrl ?? '')}
                className={`system-action min-h-12 md:min-h-10 px-6 py-2 rounded-lg font-bold text-sm transition-all ${
                  saving
                    ? 'bg-gray-400/50 text-content-secondary cursor-not-allowed'
                    : 'bg-blue-600 text-white hover:bg-blue-700 active:scale-[0.98]'
                }`}
              >
                {saving ? t('companySettings.saving') : t('companySettings.save')}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  placeholder?: string;
}) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="system-label block text-xs font-medium text-content-secondary mb-1">{label}</label>
      <input
        id={id}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="system-field w-full border border-line bg-surface-alt text-content rounded-lg px-3 py-2.5 text-sm     transition-all hover:border-gray-400/50"
        placeholder={placeholder}
      />
    </div>
  );
}
