import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { notificationSettingsApi, type NotificationDelivery, type NotificationSettings, type TemplatePreset } from '../api/notificationSettings';
import { getApiErrorMessage } from '../api/client';
import { Skeleton } from '../components/ui';
import PageHeader from '../components/PageHeader';
import { useI18n } from '../i18n/useI18n';
import { formatSlackTestResults } from '../utils/slackTestResults';

const DEFAULT: NotificationSettings = {
  emailEnabled: false,
  emailTo: '',
  taxReportEmailTo: '',
  smtpHost: 'smtp.gmail.com',
  smtpPort: 465,
  smtpUsername: '',
  smtpPassword: '',
  smtpSslEnabled: true,
  lineEnabled: false,
  lineBotToken: '',
  lineGroupId: '',
  slackEnabled: false,
  slackWebhookUrl: '',
  slackPurchaseWebhookUrl: '',
  slackSaleWebhookUrl: '',
  slackReportWebhookUrl: '',
  slipTemplate: '',
  slipItemTemplate: '',
  emailHtmlEnabled: true,
  receivableReminderEnabled: false,
  receivableTemplate: '',
  receivableItemTemplate: '',
  autoNotifyOnCreate: true,
};

export default function NotificationSettingsPage() {
  const { t, locale } = useI18n();
  const [form, setForm] = useState<NotificationSettings>(DEFAULT);
  /**
   * 直近にサーバへ保存された状態。テスト送信は<b>保存済みの値</b>で走るので、
   * 画面の入力と食い違っていたら送る前に止める（未保存のまま送って
   * 「失敗した、設定が悪いのか」と悩む導線を潰す）。
   */
  const [saved, setSaved] = useState<NotificationSettings>(DEFAULT);
  const [preview, setPreview] = useState<string>('');
  const [presets, setPresets] = useState<TemplatePreset[]>([]);
  const [previewing, setPreviewing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testingEmail, setTestingEmail] = useState(false);
  const [testingLine, setTestingLine] = useState(false);
  const [testingSlack, setTestingSlack] = useState(false);
  // 売掛金リマインダ（V41）
  const [receivablePresets, setReceivablePresets] = useState<TemplatePreset[]>([]);
  const [receivablePreview, setReceivablePreview] = useState<string>('');
  const [previewingReceivable, setPreviewingReceivable] = useState(false);
  const [runningReminder, setRunningReminder] = useState(false);
  const [deliveries, setDeliveries] = useState<NotificationDelivery[]>([]);
  const [deliveriesLoading, setDeliveriesLoading] = useState(false);
  const [retryingDeliveryId, setRetryingDeliveryId] = useState<number | null>(null);

  const deliveryEventLabel = (eventType: string) => {
    switch (eventType) {
      case 'SLIP_CREATED': return t('notifications.delivery.event.SLIP_CREATED');
      case 'PRICE_ALERT': return t('notifications.delivery.event.PRICE_ALERT');
      case 'SYNC_HEALTH': return t('notifications.delivery.event.SYNC_HEALTH');
      case 'RECEIVABLE_REMINDER': return t('notifications.delivery.event.RECEIVABLE_REMINDER');
      case 'COMPETITOR_DAILY_REPORT': return t('notifications.delivery.event.COMPETITOR_DAILY_REPORT');
      case 'EXCEL_EMERGENCY_REMINDER': return t('notifications.delivery.event.EXCEL_EMERGENCY_REMINDER');
      case 'METAL_WEEKLY_REPORT': return t('notifications.delivery.event.METAL_WEEKLY_REPORT');
      case 'METAL_FLASH': return t('notifications.delivery.event.METAL_FLASH');
      default: return eventType;
    }
  };

  const deliveryChannelLabel = (channel: NotificationDelivery['channel']) => {
    if (channel === 'EMAIL') return t('notifications.delivery.channel.EMAIL');
    if (channel === 'LINE') return 'LINE';
    return 'Slack';
  };

  const deliveryFailureLabel = (row: NotificationDelivery) => {
    if (!row.lastError) return '';
    if (row.lastError.includes('中断')) return t('notifications.delivery.interruptedHint');
    return t('notifications.delivery.failedHint');
  };

  const loadDeliveries = () => {
    setDeliveriesLoading(true);
    notificationSettingsApi.deliveries()
      .then(r => setDeliveries(r.data))
      .catch((err) => toast.error(getApiErrorMessage(err, t('notifications.delivery.loadError'))))
      .finally(() => setDeliveriesLoading(false));
  };

  useEffect(() => {
    notificationSettingsApi.get()
      .then(r => { setForm(r.data); setSaved(r.data); })
      .catch((err) => toast.error(getApiErrorMessage(err, t('notifications.error.load'))))
      .finally(() => setLoading(false));
    notificationSettingsApi.presets()
      .then(r => setPresets(r.data))
      .catch(() => { /* プリセットが取れなくても本体は使える */ });
    notificationSettingsApi.receivablePresets()
      .then(r => setReceivablePresets(r.data))
      .catch(() => { /* 同上 */ });
    loadDeliveries();
    // 初回取得だけでよい。送信・再送後はその操作の完了時に明示更新する。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [t]);

  const handleRetryDelivery = async (id: number) => {
    setRetryingDeliveryId(id);
    try {
      const response = await notificationSettingsApi.retryDelivery(id);
      setDeliveries(rows => rows.map(row => row.id === id ? response.data : row));
      if (response.data.status === 'SENT') toast.success(t('notifications.delivery.retrySuccess'));
      else toast.error(t('notifications.delivery.retryFailed'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('notifications.delivery.retryFailed')));
      loadDeliveries();
    } finally {
      setRetryingDeliveryId(null);
    }
  };

  const update = <K extends keyof NotificationSettings>(key: K, val: NotificationSettings[K]) => {
    setForm(prev => ({ ...prev, [key]: val }));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      const res = await notificationSettingsApi.save(form);
      setForm(res.data);
      setSaved(res.data);
      toast.success(t('notifications.success.saved'));
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('notifications.error.save')));
    } finally {
      setSaving(false);
    }
  };

  /** 未保存の変更があるか（テスト送信は保存済みの値で走るため） */
  const isDirty = JSON.stringify(form) !== JSON.stringify(saved);

  /**
   * テスト送信の前に未保存を弾く。
   * 後端の test-* 端点は引数を取らず DB の値で送るので、
   * 画面に入れただけの Webhook URL では必ず失敗する。
   */
  const guardUnsaved = () => {
    if (isDirty) {
      toast.error(t('notifications.error.unsaved'));
      return false;
    }
    return true;
  };

  /** プリセットを本文欄へ流し込み、そのままプレビューまで出す */
  const applyPreset = async (p: TemplatePreset) => {
    setForm(prev => ({ ...prev, slipTemplate: p.bodyTemplate, slipItemTemplate: p.itemTemplate }));
    setPreviewing(true);
    try {
      const res = await notificationSettingsApi.preview(p.bodyTemplate, p.itemTemplate);
      setPreview(res.data.text);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('notifications.error.preview')));
    } finally {
      setPreviewing(false);
    }
  };

  const handlePreview = async () => {
    setPreviewing(true);
    try {
      const res = await notificationSettingsApi.preview(form.slipTemplate, form.slipItemTemplate);
      setPreview(res.data.text);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('notifications.error.preview')));
    } finally {
      setPreviewing(false);
    }
  };

  // ── 売掛金リマインダ（V41）──

  const applyReceivablePreset = async (p: TemplatePreset) => {
    setForm(prev => ({ ...prev, receivableTemplate: p.bodyTemplate, receivableItemTemplate: p.itemTemplate }));
    setPreviewingReceivable(true);
    try {
      const res = await notificationSettingsApi.previewReceivable(p.bodyTemplate, p.itemTemplate);
      setReceivablePreview(res.data.text);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('notifications.error.preview')));
    } finally {
      setPreviewingReceivable(false);
    }
  };

  const handlePreviewReceivable = async () => {
    setPreviewingReceivable(true);
    try {
      const res = await notificationSettingsApi.previewReceivable(
        form.receivableTemplate, form.receivableItemTemplate);
      setReceivablePreview(res.data.text);
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('notifications.error.preview')));
    } finally {
      setPreviewingReceivable(false);
    }
  };

  /** リマインダを今すぐ実行（本物の送信 + 防重複標記。保存済みの設定で走る） */
  const handleRunReminder = async () => {
    if (!guardUnsaved()) return;
    setRunningReminder(true);
    try {
      const res = await notificationSettingsApi.runReceivableReminder();
      if (res.data.sent) {
        toast.success(t('notifications.reminder.success', {
          customers: res.data.targetCustomers,
          shipments: res.data.targetShipments,
        }));
      } else {
        toast.info(res.data.reason ?? t('notifications.reminder.noTargets'));
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('notifications.reminder.error')));
    } finally {
      setRunningReminder(false);
    }
  };

  const handleTestEmail = async () => {
    if (!guardUnsaved()) return;
    setTestingEmail(true);
    try {
      const res = await notificationSettingsApi.testEmail();
      if (res.data.success) {
        toast.success(t('notifications.test.emailSuccess'));
      } else {
        toast.error(t('notifications.test.emailFailed'));
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('notifications.test.emailError')));
    } finally {
      setTestingEmail(false);
    }
  };

  const handleTestLine = async () => {
    if (!guardUnsaved()) return;
    setTestingLine(true);
    try {
      const res = await notificationSettingsApi.testLine();
      if (res.data.success) {
        toast.success(t('notifications.test.lineSuccess'));
      } else {
        toast.error(t('notifications.test.lineFailed'));
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('notifications.test.lineError')));
    } finally {
      setTestingLine(false);
    }
  };

  const handleTestSlack = async () => {
    if (!guardUnsaved()) return;
    setTestingSlack(true);
    try {
      const res = await notificationSettingsApi.testSlack();
      // 宛先ごとの結果（既定・#買取伝票・#販売伝票・#経営日報）。旧サーバーは results を返さない
      const detail = formatSlackTestResults(res.data.results, t);
      if (res.data.success) {
        toast.success(detail ? `${t('notifications.test.slackSuccess')}（${detail}）` : t('notifications.test.slackSuccess'));
      } else {
        toast.error(detail ? `${t('notifications.test.slackFailed')}（${detail}）` : t('notifications.test.slackFailed'));
      }
    } catch (err) {
      toast.error(getApiErrorMessage(err, t('notifications.test.slackError')));
    } finally {
      setTestingSlack(false);
    }
  };

  if (loading) {
    return (
      <>
        {/* 読み込み中も見出しは同じ形（位置）で出す。
            ただし「保存」は出さない — 未取得の初期値でサーバを上書きしてしまうため */}
        <PageHeader title={t('notifications.title')} subtitle={t('notifications.subtitle')} />
        <div className="px-4 pb-4 md:px-6 md:pb-6 max-w-3xl space-y-6">
        {[1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-48 rounded-xl" />
        ))}
        </div>
      </>
    );
  }

  const inputCls = 'w-full px-3 py-2 rounded-lg border border-line bg-surface-card text-content text-sm   ';
  const labelCls = 'block text-sm font-medium text-content mb-1';
  const sectionCls = 'p-5 rounded-xl bg-surface-card border-line border';
  const toggleCls = (on: boolean) =>
    `relative inline-flex h-6 w-11 items-center rounded-full transition-colors cursor-pointer ${on ? 'bg-emerald-500' : 'bg-gray-400'}`;
  const dotCls = (on: boolean) =>
    `inline-block h-4 w-4 rounded-full bg-white transition-transform ${on ? 'translate-x-6' : 'translate-x-1'}`;

  const headerActions = (
    <button
      onClick={handleSave}
      disabled={saving}
      className="system-action px-5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-sm font-medium disabled:opacity-50"
    >
      {saving ? t('notifications.saving') : t('notifications.save')}
    </button>
  );

  return (
    <div className="system-page" data-system-page="NotificationSettingsPage">
      <PageHeader title={t('notifications.title')} subtitle={t('notifications.subtitle')} actions={headerActions} />
      <div className="px-4 pb-4 md:px-6 md:pb-6 max-w-3xl space-y-6">
      {/* 動作設定 */}
      <div className={sectionCls}>
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="font-medium text-content">{t('notifications.auto.title')}</div>
            <div className="system-caption text-xs text-content-secondary mt-0.5">{t('notifications.auto.description')}</div>
            {/* Web の伝票入力は保存時に skipNotification=true を送るため、この開関を ON に
                しても保存だけでは送信されない（実行オプションで選んだときだけ送る）。
                設定と実挙動の食い違いを画面で明言する（2026-09-01 実測 F-15⑤）。 */}
            <div className="system-caption text-[11px] text-amber-600 dark:text-amber-400 mt-1">
              {t('notifications.auto.webNote')}
            </div>
          </div>
          <button
            className="system-action system-toggle-button"
            type="button" role="switch" aria-checked={!!form.autoNotifyOnCreate}
            aria-label={t('notifications.auto.aria')}
            onClick={() => update('autoNotifyOnCreate', !form.autoNotifyOnCreate)}
          >
            <span aria-hidden="true" className={toggleCls(form.autoNotifyOnCreate)}><span className={dotCls(form.autoNotifyOnCreate)} /></span>
          </button>
        </div>
      </div>

      {/* メール設定 */}
      <div className={sectionCls}>
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="flex items-center gap-3">
            <span className="text-2xl">📧</span>
            <div>
              <div className="font-bold text-content text-base">{t('notifications.email.title')}</div>
              <div className="system-caption text-xs text-content-secondary">{t('notifications.email.description')}</div>
            </div>
          </div>
          <button
            className="system-action system-toggle-button"
            type="button" role="switch" aria-checked={!!form.emailEnabled}
            aria-label={t('notifications.email.aria')}
            onClick={() => update('emailEnabled', !form.emailEnabled)}
          >
            <span aria-hidden="true" className={toggleCls(form.emailEnabled)}><span className={dotCls(form.emailEnabled)} /></span>
          </button>
        </div>

        {form.emailEnabled && (
          <div className="space-y-3 pt-2 border-t border-line">
            {/* 送信先 */}
            <div className="mt-3">
              <label htmlFor="notification-settings-page-f7" className={labelCls}>{t('notifications.email.recipients')}</label>
              <input id="notification-settings-page-f7"
                type="text"
                className={`system-field ${inputCls}`}
                value={form.emailTo}
                onChange={e => update('emailTo', e.target.value)}
                placeholder={t('notifications.email.recipientsPlaceholder')}
              />
            </div>

            {/* SMTP設定 */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="notification-settings-page-f6" className={labelCls}>{t('notifications.email.smtpServer')}</label>
                <input id="notification-settings-page-f6"
                  type="text"
                  className={`system-field ${inputCls}`}
                  value={form.smtpHost}
                  onChange={e => update('smtpHost', e.target.value)}
                  placeholder="smtp.gmail.com"
                />
              </div>
              <div>
                <label htmlFor="notification-settings-page-f5" className={labelCls}>{t('notifications.email.port')}</label>
                <input id="notification-settings-page-f5"
                  type="number"
                  className={`system-field ${inputCls}`}
                  value={form.smtpPort}
                  onChange={e => update('smtpPort', parseInt(e.target.value) || 465)}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="notification-settings-page-f4" className={labelCls}>{t('notifications.email.username')}</label>
                <input id="notification-settings-page-f4"
                  type="text"
                  className={`system-field ${inputCls}`}
                  value={form.smtpUsername}
                  onChange={e => update('smtpUsername', e.target.value)}
                  placeholder="admin@recycle-navi.co.jp"
                />
              </div>
              <div>
                <label htmlFor="notification-settings-page-f3" className={labelCls}>{t('notifications.email.password')}</label>
                <input id="notification-settings-page-f3"
                  type="password"
                  className={`system-field ${inputCls}`}
                  value={form.smtpPassword}
                  onChange={e => update('smtpPassword', e.target.value)}
                  placeholder={t('notifications.notConfigured')}
                />
              </div>
            </div>

            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="smtpSsl"
                  checked={form.smtpSslEnabled}
                  onChange={e => update('smtpSslEnabled', e.target.checked)}
                  className="rounded"
                />
                <label htmlFor="smtpSsl" className="system-label text-sm text-content">{t('notifications.email.ssl')}</label>
              </div>
              <button
                onClick={handleTestEmail}
                disabled={testingEmail}
                className="system-action px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-medium disabled:opacity-50"
              >
                {testingEmail ? t('notifications.test.sending') : t('notifications.test.send')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* LINE設定 */}
      <div className={sectionCls}>
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="flex items-center gap-3">
            <span className="text-2xl">💬</span>
            <div>
              <div className="font-bold text-content text-base">{t('notifications.line.title')}</div>
              <div className="system-caption text-xs text-content-secondary">{t('notifications.line.description')}</div>
            </div>
          </div>
          <button
            className="system-action system-toggle-button"
            type="button" role="switch" aria-checked={!!form.lineEnabled}
            aria-label={t('notifications.line.aria')}
            onClick={() => update('lineEnabled', !form.lineEnabled)}
          >
            <span aria-hidden="true" className={toggleCls(form.lineEnabled)}><span className={dotCls(form.lineEnabled)} /></span>
          </button>
        </div>

        {form.lineEnabled && (
          <div className="space-y-3 pt-2 border-t border-line">
            <div className="mt-3">
              <label htmlFor="notification-settings-page-f2" className={labelCls}>{t('notifications.line.token')}</label>
              <input id="notification-settings-page-f2"
                type="password"
                className={`system-field ${inputCls}`}
                value={form.lineBotToken}
                onChange={e => update('lineBotToken', e.target.value)}
                placeholder={t('notifications.line.tokenPlaceholder')}
              />
            </div>

            <div>
              <label htmlFor="notification-settings-page-f1" className={labelCls}>{t('notifications.line.groupId')}</label>
              <input id="notification-settings-page-f1"
                type="text"
                className={`system-field ${inputCls}`}
                value={form.lineGroupId}
                onChange={e => update('lineGroupId', e.target.value)}
                placeholder="C1234567890abcdef..."
              />
              <p className="system-note text-xs text-content-secondary mt-1">
                {t('notifications.line.groupHelp')}
              </p>
            </div>

            <div className="flex justify-end">
              <button
                onClick={handleTestLine}
                disabled={testingLine}
                className="system-action px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-medium disabled:opacity-50"
              >
                {testingLine ? t('notifications.test.sending') : t('notifications.test.send')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Slack設定 */}
      <div className={sectionCls}>
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="flex items-center gap-3">
            <span className="text-2xl">📣</span>
            <div>
              <div className="font-bold text-content text-base">{t('notifications.slack.title')}</div>
              <div className="system-caption text-xs text-content-secondary">{t('notifications.slack.description')}</div>
            </div>
          </div>
          <button
            className="system-action system-toggle-button"
            type="button" role="switch" aria-checked={!!form.slackEnabled}
            aria-label={t('notifications.slack.aria')}
            onClick={() => update('slackEnabled', !form.slackEnabled)}
          >
            <span aria-hidden="true" className={toggleCls(form.slackEnabled)}><span className={dotCls(form.slackEnabled)} /></span>
          </button>
        </div>

        {form.slackEnabled && (
          <div className="space-y-3 pt-2 border-t border-line">
            <div className="mt-3">
              <label htmlFor="notification-settings-page-f8" className={labelCls}>Webhook URL</label>
              <input id="notification-settings-page-f8"
                type="text"
                className={`system-field ${inputCls}`}
                value={form.slackWebhookUrl}
                onChange={e => update('slackWebhookUrl', e.target.value)}
                placeholder="https://hooks.slack.com/services/..."
              />
              <p className="system-note text-xs text-content-secondary mt-1">
                {t('notifications.slack.webhookHelp')}
              </p>
            </div>

            {(['slackPurchaseWebhookUrl', 'slackSaleWebhookUrl'] as const).map((key, i) => (
              <div key={key}>
                <label htmlFor={`notification-settings-page-${key}`} className={labelCls}>
                  {t(i === 0 ? 'notifications.slack.purchaseWebhook' : 'notifications.slack.saleWebhook')}
                </label>
                <input id={`notification-settings-page-${key}`}
                  type="text"
                  className={`system-field ${inputCls}`}
                  value={form[key] ?? ''}
                  onChange={e => update(key, e.target.value)}
                  placeholder="https://hooks.slack.com/services/..."
                />
              </div>
            ))}
            <p className="system-note text-xs text-content-secondary">
              {t('notifications.slack.routeHelp')}
            </p>

            <div>
              <label htmlFor="notification-settings-page-slackReportWebhookUrl" className={labelCls}>
                {t('notifications.slack.reportWebhook')}
              </label>
              <input id="notification-settings-page-slackReportWebhookUrl"
                type="text"
                className={`system-field ${inputCls}`}
                value={form.slackReportWebhookUrl ?? ''}
                onChange={e => update('slackReportWebhookUrl', e.target.value)}
                placeholder="https://hooks.slack.com/services/..."
              />
              <p className="system-note text-xs text-content-secondary mt-1">
                {t('notifications.slack.reportHelp')}
              </p>
            </div>

            <div className="flex justify-end">
              <button
                onClick={handleTestSlack}
                disabled={testingSlack}
                className="system-action px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-medium disabled:opacity-50"
              >
                {testingSlack ? t('notifications.test.sending') : t('notifications.test.send')}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 本文テンプレート（V39） */}
      <div className={sectionCls}>
        <div className="flex items-center gap-3 mb-1">
          <span className="text-2xl">📝</span>
          <div>
            <div className="font-bold text-content text-base">{t('notifications.template.title')}</div>
            <div className="system-caption text-xs text-content-secondary">
              {t('notifications.template.description')}
            </div>
          </div>
        </div>
        <p className="system-note text-xs text-content-secondary mb-4">
          {t('notifications.template.defaultNote')}
        </p>

        <div className="space-y-3 pt-2 border-t border-line">
          {presets.length > 0 && (
            <div className="mt-3">
              <div className={labelCls}>{t('notifications.template.presets')}</div>
              <div className="grid gap-2 sm:grid-cols-3">
                {presets.map(p => (
                  <button
                    key={p.key}
                    onClick={() => applyPreset(p)}
                    className="system-action text-left p-3 rounded-lg border border-line bg-surface-muted hover:border-blue-500 transition-colors"
                  >
                    <div className="font-bold text-content text-sm mb-1">{p.name}</div>
                    <div className="system-caption text-[11px] leading-snug text-content-secondary">{p.description}</div>
                  </button>
                ))}
              </div>
              <p className="system-note text-xs text-content-secondary mt-1">
                {t('notifications.template.presetHelp')}
              </p>
            </div>
          )}

          <div className="mt-3">
            <label htmlFor="notification-tpl-body" className={labelCls}>{t('notifications.template.body')}</label>
            <textarea id="notification-tpl-body"
              className={`system-field ${inputCls} font-mono leading-relaxed`}
              rows={11}
              value={form.slipTemplate}
              onChange={e => update('slipTemplate', e.target.value)}
              placeholder={'空 = 既定の書式\n\n本日{本日件数}件目\nNo.{伝票番号} | {顧客名} 様 | 車{車号}{新規タグ}\n{明細}\n合計 {合計重量}kg  ¥{合計金額}'}
            />
            <p className="system-note text-xs text-content-secondary mt-1">
              {t('notifications.template.availableTokens')} <code>{'{本日件数}'}</code> <code>{'{伝票番号}'}</code> <code>{'{顧客名}'}</code>{' '}
              <code>{'{車号}'}</code> <code>{'{新規タグ}'}</code> <code>{'{取引日時}'}</code>{' '}
              <code>{'{入力者}'}</code> <code>{'{明細}'}</code> <code>{'{合計重量}'}</code>{' '}
              <code>{'{合計金額}'}</code> <code>{'{本日売上}'}</code>
            </p>
          </div>

          <div>
            <label htmlFor="notification-tpl-item" className={labelCls}>{t('notifications.template.itemFormat')}</label>
            <input id="notification-tpl-item"
              type="text"
              className={`system-field ${inputCls} font-mono`}
              value={form.slipItemTemplate}
              onChange={e => update('slipItemTemplate', e.target.value)}
              placeholder="空 = 既定（{品名}  {正味重量}{単位}  ¥{単価}  = ¥{金額}）"
            />
            <p className="system-note text-xs text-content-secondary mt-1">
              {t('notifications.template.itemHelpLead')} <code>{'{明細}'}</code> {t('notifications.template.itemHelpTail')}{' '}
              <code>{'{行番号}'}</code> <code>{'{品名}'}</code> <code>{'{正味重量}'}</code>{' '}
              <code>{'{単位}'}</code> <code>{'{単価}'}</code> <code>{'{金額}'}</code>
              <br />
              <code>{'{単位}'}</code> {t('notifications.template.unitHelp')}
            </p>
          </div>

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <label className="system-label system-choice flex items-center gap-2 text-sm text-content cursor-pointer">
              <input
                type="checkbox"
                checked={form.emailHtmlEnabled}
                onChange={e => update('emailHtmlEnabled', e.target.checked)}
              />
              {t('notifications.template.emailHtml')}
            </label>
            <button
              onClick={handlePreview}
              disabled={previewing}
              className="system-action px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-medium disabled:opacity-50 shrink-0"
            >
              {previewing ? t('notifications.preview.loading') : t('notifications.preview.action')}
            </button>
          </div>

          {preview && (
            <div>
              <div className="system-caption text-xs text-content-secondary mb-1">
                {t('notifications.preview.slipCaption')}
              </div>
              <pre className="p-3 rounded-lg bg-surface-muted border border-line text-content text-xs whitespace-pre-wrap font-mono overflow-x-auto">
                {preview}
              </pre>
            </div>
          )}
        </div>
      </div>

      {/* 売掛金リマインダ（V41） */}
      <div className={sectionCls}>
        <div className="flex items-start justify-between gap-4 mb-4">
          <div className="flex items-center gap-3">
            <span className="text-2xl">⏰</span>
            <div>
              <div className="font-bold text-content text-base">{t('notifications.reminder.title')}</div>
              <div className="system-caption text-xs text-content-secondary">
                {t('notifications.reminder.description')}
              </div>
            </div>
          </div>
          <button
            className="system-action system-toggle-button"
            type="button" role="switch" aria-checked={!!form.receivableReminderEnabled}
            onClick={() => update('receivableReminderEnabled', !form.receivableReminderEnabled)}
            aria-label={t('notifications.reminder.aria')}
          >
            <span aria-hidden="true" className={toggleCls(form.receivableReminderEnabled)}><span className={dotCls(form.receivableReminderEnabled)} /></span>
          </button>
        </div>
        {form.receivableReminderEnabled && (
          <div className="space-y-3 pt-2 border-t border-line">
            <p className="system-note text-xs text-content-secondary mt-3 leading-relaxed">
              {t('notifications.reminder.scheduleHelp')}
            </p>

            {receivablePresets.length > 0 && (
              <div>
                <div className={labelCls}>{t('notifications.template.presets')}</div>
                <div className="grid gap-2 sm:grid-cols-3">
                  {receivablePresets.map(p => (
                    <button
                      key={p.key}
                      onClick={() => applyReceivablePreset(p)}
                      className="system-action text-left p-3 rounded-lg border border-line bg-surface-muted hover:border-blue-500 transition-colors"
                    >
                      <div className="font-bold text-content text-sm mb-1">{p.name}</div>
                      <div className="system-caption text-[11px] leading-snug text-content-secondary">{p.description}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label htmlFor="notification-receivable-tpl" className={labelCls}>{t('notifications.template.body')}</label>
              <textarea id="notification-receivable-tpl"
                className={`system-field ${inputCls} font-mono leading-relaxed`}
                rows={8}
                value={form.receivableTemplate}
                onChange={e => update('receivableTemplate', e.target.value)}
                placeholder={'空 = 既定の書式\n\n{対象日} 売掛リマインダ\n合計 ¥{合計金額}（{買主数}社）\n{明細}'}
              />
              <p className="system-note text-xs text-content-secondary mt-1">
                {t('notifications.template.availableTokens')} <code>{'{対象日}'}</code> <code>{'{会社名}'}</code>{' '}
                <code>{'{買主数}'}</code> <code>{'{件数合計}'}</code> <code>{'{合計金額}'}</code>{' '}
                <code>{'{明細}'}</code>
              </p>
            </div>

            <div>
              <label htmlFor="notification-receivable-item-tpl" className={labelCls}>{t('notifications.reminder.buyerFormat')}</label>
              <input id="notification-receivable-item-tpl"
                type="text"
                className={`system-field ${inputCls} font-mono`}
                value={form.receivableItemTemplate}
                onChange={e => update('receivableItemTemplate', e.target.value)}
                placeholder="空 = 既定（{買主名}  未収 ¥{未収額}（{件数}件）{状態}）"
              />
              <p className="system-note text-xs text-content-secondary mt-1">
                {t('notifications.reminder.itemHelpLead')} <code>{'{明細}'}</code> {t('notifications.reminder.itemHelpTail')}{' '}
                <code>{'{買主名}'}</code> <code>{'{未収額}'}</code> <code>{'{件数}'}</code>{' '}
                <code>{'{状態}'}</code> {t('notifications.reminder.statusTokenHelp')}
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                onClick={handlePreviewReceivable}
                disabled={previewingReceivable}
                className="system-action px-4 py-1.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg text-xs font-medium disabled:opacity-50 shrink-0"
              >
                {previewingReceivable ? t('notifications.preview.loading') : t('notifications.preview.action')}
              </button>
              <button
                onClick={handleRunReminder}
                disabled={runningReminder}
                className="system-action px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-medium disabled:opacity-50 shrink-0"
                title={t('notifications.reminder.runTitle')}
              >
                {runningReminder ? t('notifications.reminder.running') : t('notifications.reminder.runNow')}
              </button>
            </div>

            {receivablePreview && (
              <div>
                <div className="system-caption text-xs text-content-secondary mb-1">
                  {t('notifications.preview.receivableCaption')}
                </div>
                <pre className="p-3 rounded-lg bg-surface-muted border border-line text-content text-xs whitespace-pre-wrap font-mono overflow-x-auto">
                  {receivablePreview}
                </pre>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 通知の投递台账。本文・宛先・秘密情報は API から返さない。 */}
      <div className={sectionCls}>
        <div className="flex items-start justify-between gap-3">
          <div>
            <div className="font-bold text-content text-base">{t('notifications.delivery.title')}</div>
            <div className="system-caption text-xs text-content-secondary mt-1">{t('notifications.delivery.description')}</div>
          </div>
          <button type="button" onClick={loadDeliveries} disabled={deliveriesLoading}
            className="system-action shrink-0 rounded-lg border border-line px-3 py-2 text-xs text-content disabled:opacity-50">
            {deliveriesLoading ? t('notifications.delivery.loading') : t('notifications.delivery.refresh')}
          </button>
        </div>
        <div className="mt-4 space-y-2">
          {!deliveriesLoading && deliveries.length === 0 && (
            <div className="rounded-lg bg-surface-muted px-4 py-5 text-center text-sm text-content-secondary">
              {t('notifications.delivery.empty')}
            </div>
          )}
          {deliveries.map(row => (
            <div key={row.id} className="flex flex-col gap-2 rounded-lg border border-line px-3 py-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-sm text-content">
                  <span className="font-semibold">{deliveryEventLabel(row.eventType)}</span>
                  <span className="rounded-md bg-surface-muted px-2 py-0.5 text-xs">{deliveryChannelLabel(row.channel)}</span>
                  <span className={`rounded-md px-2 py-0.5 text-xs font-medium ${row.status === 'SENT' ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : row.status === 'FAILED' ? 'bg-red-500/15 text-red-700 dark:text-red-300' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'}`}>
                    {t(row.status === 'SENT' ? 'notifications.delivery.status.SENT'
                      : row.status === 'FAILED' ? 'notifications.delivery.status.FAILED'
                      : 'notifications.delivery.status.IN_PROGRESS')}
                  </span>
                  <span className="text-xs text-content-secondary">{t('notifications.delivery.attempts', { count: row.attemptCount })}</span>
                </div>
                <div className="mt-1 text-xs text-content-secondary">
                  {new Date(row.lastAttemptAt).toLocaleString(locale)}
                  {row.lastError ? ` · ${deliveryFailureLabel(row)}` : ''}
                </div>
              </div>
              {row.status === 'FAILED' && (
                <button type="button" onClick={() => void handleRetryDelivery(row.id)}
                  disabled={retryingDeliveryId === row.id}
                  className="system-action min-h-10 shrink-0 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 disabled:opacity-50">
                  {retryingDeliveryId === row.id ? t('notifications.delivery.retrying') : t('notifications.delivery.retry')}
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* ヘルプ情報 */}
      <div className={`system-caption ${sectionCls} text-xs text-content-secondary space-y-2`}>
        <div className="font-medium text-content text-sm">{t('notifications.guide.title')}</div>
        <div>
          <strong>{t('notifications.guide.testLabel')}</strong> {t('notifications.guide.testBody')}
        </div>
        <div>
          <strong>{t('notifications.guide.gmailLabel')}</strong> {t('notifications.guide.gmailBody')}
        </div>
        <div>
          <strong>{t('notifications.guide.lineLabel')}</strong> {t('notifications.guide.lineBody')}
        </div>
        <div>
          <strong>{t('notifications.guide.slackLabel')}</strong> {t('notifications.guide.slackBody')}
        </div>
        <div>
          <strong>{t('notifications.guide.noteLabel')}</strong> {t('notifications.guide.noteBody')}
        </div>
      </div>
      </div>
    </div>
  );
}
