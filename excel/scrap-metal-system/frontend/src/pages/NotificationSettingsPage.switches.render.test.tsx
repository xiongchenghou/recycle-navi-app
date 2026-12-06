// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import NotificationSettingsPage from './NotificationSettingsPage';
import { useLayoutStore } from '../stores/useLayoutStore';

const { get, save, presets, receivablePresets, deliveries, retryDelivery } = vi.hoisted(() => ({
  get: vi.fn(),
  save: vi.fn(),
  presets: vi.fn(),
  receivablePresets: vi.fn(),
  deliveries: vi.fn(),
  retryDelivery: vi.fn(),
}));
vi.mock('../api/notificationSettings', () => ({
  notificationSettingsApi: { get, save, presets, receivablePresets, deliveries, retryDelivery },
}));
afterEach(cleanup);
beforeEach(() => {
  vi.clearAllMocks();
  useLayoutStore.setState({ locale: 'ja-JP' });
  presets.mockResolvedValue({ data: [] });
  receivablePresets.mockResolvedValue({ data: [] });
  deliveries.mockResolvedValue({ data: [] });
  get.mockResolvedValue({ data: {
    emailEnabled: false, emailTo: '', taxReportEmailTo: '', smtpHost: 'smtp.gmail.com', smtpPort: 465,
    smtpUsername: '', smtpPassword: '', smtpSslEnabled: true, lineEnabled: false, lineBotToken: '', lineGroupId: '',
    slackEnabled: false, slackWebhookUrl: '', slipTemplate: '', slipItemTemplate: '', emailHtmlEnabled: true,
    receivableReminderEnabled: false, receivableTemplate: '', receivableItemTemplate: '', autoNotifyOnCreate: true,
  } });
});

describe('notification switch identity', () => {
  it('exposes all five independent states by name and edits locally until Save', async () => {
    render(<MemoryRouter><NotificationSettingsPage /></MemoryRouter>);
    const auto = await screen.findByRole('switch', { name: '伝票作成時の自動通知' });
    expect(auto.getAttribute('aria-checked')).toBe('true');
    expect(screen.getAllByRole('switch')).toHaveLength(5);
    for (const name of ['メール通知', 'LINE通知', 'Slack通知', '売掛金リマインダの有効・無効']) {
      const control = screen.getByRole('switch', { name });
      expect(control.getAttribute('aria-checked')).toBe('false');
      fireEvent.click(control);
      expect(control.getAttribute('aria-checked')).toBe('true');
    }
    fireEvent.click(auto);
    expect(auto.getAttribute('aria-checked')).toBe('false');
    expect(save).not.toHaveBeenCalled();
  });

  it('translates controls into English while preserving Japanese template tokens and preset data', async () => {
    useLayoutStore.setState({ locale: 'en-US' });
    get.mockResolvedValue({ data: {
      emailEnabled: true, emailTo: '', taxReportEmailTo: '', smtpHost: 'smtp.gmail.com', smtpPort: 465,
      smtpUsername: '', smtpPassword: '', smtpSslEnabled: true, lineEnabled: true, lineBotToken: '', lineGroupId: '',
      slackEnabled: true, slackWebhookUrl: '', slipTemplate: '', slipItemTemplate: '', emailHtmlEnabled: true,
      receivableReminderEnabled: true, receivableTemplate: '', receivableItemTemplate: '', autoNotifyOnCreate: true,
    } });
    presets.mockResolvedValue({ data: [{
      key: 'standard',
      name: '標準',
      description: '伝票通知の標準書式',
      bodyTemplate: '{伝票番号}',
      itemTemplate: '{品名}',
    }] });

    render(<MemoryRouter><NotificationSettingsPage /></MemoryRouter>);

    expect(await screen.findByRole('heading', { name: 'Notification Settings' })).toBeTruthy();
    expect(screen.getByText('Email Notifications')).toBeTruthy();
    expect(screen.getByText('Receivables Reminder')).toBeTruthy();
    expect(screen.getByRole('button', { name: /標準/ })).toBeTruthy();
    expect(screen.getByPlaceholderText(/\{伝票番号\}/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Run now' })).toBeTruthy();
  });

  it('shows a failed automatic delivery and retries only that record', async () => {
    deliveries.mockResolvedValue({ data: [{
      id: 17, eventType: 'SLIP_CREATED', channel: 'EMAIL', status: 'FAILED', attemptCount: 1,
      lastError: 'SMTP failed', lastAttemptAt: '2026-09-08T09:10:00', createdAt: '2026-09-08T09:10:00',
    }] });
    retryDelivery.mockResolvedValue({ data: {
      id: 17, eventType: 'SLIP_CREATED', channel: 'EMAIL', status: 'SENT', attemptCount: 2,
      lastAttemptAt: '2026-09-08T09:11:00', sentAt: '2026-09-08T09:11:01', createdAt: '2026-09-08T09:10:00',
    } });

    render(<MemoryRouter><NotificationSettingsPage /></MemoryRouter>);
    const retry = await screen.findByRole('button', { name: 'この通知を再送' });
    expect(screen.getByText('伝票作成')).toBeTruthy();
    expect(screen.getByText('メール')).toBeTruthy();
    expect(screen.getByText(/通知設定を確認して再送してください/)).toBeTruthy();
    expect(screen.queryByText('SLIP_CREATED')).toBeNull();
    fireEvent.click(retry);

    expect(retryDelivery).toHaveBeenCalledWith(17);
    expect(await screen.findByText('送信済み')).toBeTruthy();
  });
});
