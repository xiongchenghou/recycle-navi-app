import client from './client';
import { LONG_API_TIMEOUT_MS } from './apiTimeouts';

export interface NotificationSettings {
  id?: number;
  // メール設定
  emailEnabled: boolean;
  emailTo: string;
  taxReportEmailTo: string;
  smtpHost: string;
  smtpPort: number;
  smtpUsername: string;
  smtpPassword: string;
  smtpSslEnabled: boolean;
  // LINE設定
  lineEnabled: boolean;
  lineBotToken: string;
  lineGroupId: string;
  // Slack設定
  slackEnabled: boolean;
  slackWebhookUrl: string;
  /** 伝票カードの宛先（V158）。空なら slackWebhookUrl へ落とす */
  slackPurchaseWebhookUrl?: string;
  slackSaleWebhookUrl?: string;
  /** 営業日報の宛先（#経営日報・V161）。空なら Slack へは送らない（slackWebhookUrl へ落とさない・メールは送る） */
  slackReportWebhookUrl?: string;
  // 本文テンプレート（V39）— 空文字 = 既定の書式を使う
  slipTemplate: string;
  slipItemTemplate: string;
  emailHtmlEnabled: boolean;
  // 売掛金リマインダ（V41）— 既定 OFF。テンプレートは空 = 既定の書式
  receivableReminderEnabled: boolean;
  receivableTemplate: string;
  receivableItemTemplate: string;
  // 動作設定
  autoNotifyOnCreate: boolean;
  updatedAt?: string;
}

/** 既製テンプレート（画面のプリセット） */
export interface TemplatePreset {
  key: string;
  name: string;
  description: string;
  bodyTemplate: string;
  itemTemplate: string;
}

/** `GET /notifications/status` — いま生きている通知チャネル。秘密は含まない（ロール制限なし） */
export interface NotificationChannelStatusDto {
  emailEnabled?: boolean;
  lineEnabled?: boolean;
  slackEnabled?: boolean;
}

export interface NotificationDelivery {
  id: number;
  eventType: string;
  channel: 'EMAIL' | 'LINE' | 'SLACK';
  status: 'IN_PROGRESS' | 'SENT' | 'FAILED';
  attemptCount: number;
  lastError?: string | null;
  lastAttemptAt: string;
  sentAt?: string | null;
  createdAt: string;
}

export const notificationSettingsApi = {
  get: () => client.get<NotificationSettings>('/notification-settings'),
  /**
   * 開単画面が「どのチャネルを出すか」を決めるために読む。
   * 設定本体（`/notification-settings`）は ADMIN 前提の重い応答なので、こちらを使う。
   */
  channelStatus: () => client.get<NotificationChannelStatusDto>('/notifications/status'),
  save: (data: NotificationSettings) => client.put<NotificationSettings>('/notification-settings', data),
  testEmail: () => client.post<{ success: boolean }>('/notification-settings/test-email', undefined, { timeout: LONG_API_TIMEOUT_MS }),
  testLine: () => client.post<{ success: boolean }>('/notification-settings/test-line', undefined, { timeout: LONG_API_TIMEOUT_MS }),
  testSlack: () => client.post<{ success: boolean; results?: Record<string, 'SENT' | 'FAILED' | 'NOT_SET'> }>('/notification-settings/test-slack', undefined, { timeout: LONG_API_TIMEOUT_MS }),
  deliveries: (limit = 30) =>
    client.get<NotificationDelivery[]>('/notification-settings/deliveries', { params: { limit } }),
  retryDelivery: (id: number) =>
    client.post<NotificationDelivery>(`/notification-settings/deliveries/${id}/retry`),
  presets: () => client.get<TemplatePreset[]>('/notification-settings/template-presets'),
  /**
   * 本文プレビュー（送信しない）。保存前の値をそのまま渡せる。
   * 描画は後端の実送信と同じ処理を通るので、見た目がずれない。
   */
  preview: (slipTemplate: string, slipItemTemplate: string) =>
    client.post<{ text: string; html: string }>('/notification-settings/preview', {
      slipTemplate, slipItemTemplate,
    }),

  // ── 売掛金リマインダ（V41）──
  receivablePresets: () =>
    client.get<TemplatePreset[]>('/notification-settings/receivable-template-presets'),
  previewReceivable: (receivableTemplate: string, receivableItemTemplate: string) =>
    client.post<{ text: string }>('/notification-settings/preview-receivable', {
      receivableTemplate, receivableItemTemplate,
    }),
  /**
   * リマインダを今すぐ実行する（本物の送信 + 防重複標記まで定期実行と同じ経路）。
   * test-* と同じく DB に保存済みの設定で走る。
   */
  runReceivableReminder: () =>
    client.post<{ sent: boolean; targetCustomers: number; targetShipments: number; reason?: string }>(
      '/notification-settings/run-receivable-reminder'),
};
