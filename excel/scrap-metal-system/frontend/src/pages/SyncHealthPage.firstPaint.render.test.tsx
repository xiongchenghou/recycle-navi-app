// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SyncHealthPage from './SyncHealthPage';
import { syncHealthApi } from '../api/syncHealth';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import type { SyncHealth } from '../types';

vi.mock('../api/syncHealth', () => ({
  syncHealthApi: { getByDate: vi.fn(), getRange: vi.fn(), snapshot: vi.fn() },
}));
vi.mock('../hooks/useIsMobile', () => ({ useIsMobile: () => false }));

const health = {
  businessDate: '2026-09-07',
  generatedAt: '2026-09-07T08:30:00+09:00',
  status: 'OK',
  gapCount: 0,
  gaps: [],
  notes: [],
  emergencyExcelWriteCount: 0,
} as unknown as SyncHealth;

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

const skeleton = () => screen.queryByTestId('sync-health-skeleton');
const slot = () => screen.getByTestId('sync-health-emergency-slot');
const checking = () => document.querySelector('[data-load-notice="checking"]');
const okRow = () => document.querySelector('[data-load-notice="ok"]');

function open() {
  render(<MemoryRouter><SyncHealthPage /></MemoryRouter>);
}

beforeEach(() => {
  vi.clearAllMocks();
  useAuthStore.setState({ role: 'OPERATOR' });
  useLayoutStore.setState({ locale: 'zh-CN' });
  vi.mocked(syncHealthApi.getByDate).mockResolvedValue({ data: health } as never);
  vi.mocked(syncHealthApi.getRange).mockResolvedValue({ data: [] } as never);
});

afterEach(() => cleanup());

describe('同步健全性页 开页等齐再画（裁定 120）', () => {
  it('两个请求都回来之前只有骨架，不显示「確認中…」', async () => {
    const day = deferred<{ data: SyncHealth }>();
    const range = deferred<{ data: never[] }>();
    vi.mocked(syncHealthApi.getByDate).mockReturnValue(day.promise as never);
    vi.mocked(syncHealthApi.getRange).mockReturnValue(range.promise as never);
    open();

    expect(skeleton()).toBeTruthy();
    expect(checking()).toBeNull();
    expect(screen.queryByTestId('sync-health-emergency-slot')).toBeNull();

    // 对象日先回来也不先画半页
    await act(async () => { day.resolve({ data: health }); });
    expect(skeleton()).toBeTruthy();
    expect(screen.queryByTestId('sync-health-emergency-slot')).toBeNull();

    await act(async () => { range.resolve({ data: [] }); });
    expect(skeleton()).toBeNull();
    expect(slot()).toBeTruthy();
  });

  it('开页没问题时不留「問題なし」这一行，位置仍然留着', async () => {
    open();
    await waitFor(() => expect(skeleton()).toBeNull());
    expect(okRow()).toBeNull();
    expect(checking()).toBeNull();
    expect(slot().querySelector('.h-20')).toBeTruthy();
    expect(within(slot()).queryByRole('alert')).toBeNull();
  });

  it('开页有紧急 Excel 写入时，骨架之后直接是警告', async () => {
    vi.mocked(syncHealthApi.getByDate).mockResolvedValue({
      data: { ...health, emergencyExcelWriteCount: 3 },
    } as never);
    open();
    await waitFor(() => expect(skeleton()).toBeNull());
    expect(within(slot()).getByRole('alert')).toBeTruthy();
    expect(checking()).toBeNull();
    expect(okRow()).toBeNull();
  });

  it('开页失败时在同一位置显示再读入口；再读属于表示后，走确认中→没问题', async () => {
    vi.mocked(syncHealthApi.getByDate).mockRejectedValueOnce(new Error('boom'));
    open();
    await waitFor(() => expect(skeleton()).toBeNull());
    const failed = within(slot()).getByRole('alert');
    expect(okRow()).toBeNull();

    const again = deferred<{ data: SyncHealth }>();
    vi.mocked(syncHealthApi.getByDate).mockReturnValue(again.promise as never);
    fireEvent.click(within(failed).getByRole('button'));
    await waitFor(() => expect(checking()).toBeTruthy());
    expect(skeleton()).toBeNull(); // 画过之后不回骨架

    await act(async () => { again.resolve({ data: health }); });
    expect(checking()).toBeNull();
    expect(okRow()).toBeTruthy();
    expect(slot().querySelector('.h-20')).toBeTruthy();
  });
});
