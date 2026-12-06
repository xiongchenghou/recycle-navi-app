// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SyncHealthPage from './SyncHealthPage';
import { syncHealthApi } from '../api/syncHealth';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { SyncHealth } from '../types';

vi.mock('../api/syncHealth', () => ({
  syncHealthApi: {
    getByDate: vi.fn(),
    getRange: vi.fn(),
    snapshot: vi.fn(),
  },
}));

vi.mock('../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

const health: SyncHealth = {
  businessDate: '2026-09-07',
  generatedAt: '2026-09-07T08:30:00+09:00',
  status: 'WARN',
  scanFrom: 101,
  scanTo: 103,
  slipNoMin: 101,
  slipNoMax: 103,
  scanSkipped: false,
  zeroSlipBusinessDay: false,
  gapCount: 1,
  gaps: [{ slipNo: 102, kind: 'MISSING' }],
  vbaSyncedCount: 2,
  webCreatedCount: 1,
  vbaErrorCount: 0,
  lastVbaSyncAt: '2026-09-07T08:20:00+09:00',
  staleMinutes: 10,
  syncLagMinutes: 5,
  inBusinessHours: true,
  notes: ['SERVER_NOTE_JA'],
};

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ role: 'OPERATOR' });
  useLayoutStore.setState({ locale: 'zh-CN' });
  vi.mocked(syncHealthApi.getByDate).mockResolvedValue({ data: health } as never);
  vi.mocked(syncHealthApi.getRange).mockResolvedValue({ data: [] } as never);
});

afterEach(() => cleanup());

describe('同步健康页面三语显示', () => {
  it('界面跟随语言切换，订单号和服务端注记保持原值', async () => {
    render(
      <MemoryRouter>
        <SyncHealthPage />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('heading', { name: '同步健康' })).toBeTruthy();
    expect(await screen.findByText('订单号缺号')).toBeTruthy();
    expect(screen.getByText('未到达')).toBeTruthy();
    expect(screen.getByText('JW-102')).toBeTruthy();
    expect(screen.getByText('SERVER_NOTE_JA')).toBeTruthy();

    act(() => useLayoutStore.setState({ locale: 'en-US' }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: 'Sync Health' })).toBeTruthy();
      expect(screen.getByText('Slip-number gaps')).toBeTruthy();
      expect(screen.getByText('Not received')).toBeTruthy();
    });
    expect(screen.getByText('JW-102')).toBeTruthy();
    expect(screen.getByText('SERVER_NOTE_JA')).toBeTruthy();
  });

  it('管理员打开补录时显示七行上限、原交易日说明和本地化控件', async () => {
    useAuthStore.setState({ role: 'ADMIN', operatorName: '管理者' });
    render(
      <MemoryRouter>
        <SyncHealthPage />
      </MemoryRouter>,
    );

    fireEvent.click(await screen.findByRole('button', { name: '补录 JW-102' }));

    const dialog = screen.getByRole('dialog', { name: 'JW-102 补录' });
    expect(dialog).toBeTruthy();
    expect(screen.getByText('明细（最多 7 行）')).toBeTruthy();
    expect(screen.getByText(/每日统计和税务 CSV/)).toBeTruthy();
    const submit = Array.from(dialog.querySelectorAll('button')).find(
      (button) => button.textContent === '补录 JW-102',
    );
    expect(submit?.hasAttribute('disabled')).toBe(true);

    act(() => useLayoutStore.setState({ locale: 'en-US' }));

    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'Recover JW-102' })).toBeTruthy();
      expect(screen.getByText('Items (up to 7 rows)')).toBeTruthy();
    });
  });
});
