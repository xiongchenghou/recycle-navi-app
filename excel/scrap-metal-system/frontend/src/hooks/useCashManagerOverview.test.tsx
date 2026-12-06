// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CashManagerOverview } from '../types/cashControl';

const getManagerOverviewMock = vi.fn();

vi.mock('../api/cashControl', () => ({
  cashControlApi: {
    getManagerOverview: () => getManagerOverviewMock(),
  },
}));

import { useCashManagerOverview } from './useCashManagerOverview';

const overview = (serverBusinessDate: string): CashManagerOverview => ({
  workspace: {
    serverBusinessDate,
    operationalHorizon: '2026-08-31',
    primaryTask: {
      type: 'NO_CLOSE_REQUIRED',
      label: '本日の締めは不要です',
      explanation: '本日の現金取引はありません。',
      target: { kind: 'WORKSPACE' },
      urgency: 'INFORMATIONAL',
    },
    globalAllowedActions: [],
    accounts: [],
    outstandingCashOrders: [],
    outstandingCashOrderCount: 0,
    outstandingCashOrdersTruncated: false,
    companyControlledCashTotal: 0,
    controlledTotalRedacted: false,
    canManageFunds: true,
  },
  anomalies: [],
  envelopes: [],
  recentEvents: [],
  varianceQueue: [],
  varianceQueueTruncated: false,
});

const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
};

beforeEach(() => {
  getManagerOverviewMock.mockReset();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});

afterEach(() => {
  cleanup();
});

describe('useCashManagerOverview', () => {
  it('loads the server overview and exposes a manual refresh', async () => {
    const refreshed = deferred<{ data: CashManagerOverview }>();
    getManagerOverviewMock
      .mockResolvedValueOnce({ data: overview('2026-08-31') })
      .mockReturnValueOnce(refreshed.promise);

    const { result } = renderHook(() => useCashManagerOverview());

    expect(result.current.loading).toBe(true);
    expect(result.current.overview).toBeNull();
    await waitFor(() => {
      expect(result.current.overview?.workspace.serverBusinessDate).toBe('2026-08-31');
    });

    let refreshPromise!: Promise<void>;
    act(() => {
      refreshPromise = result.current.refetch();
    });
    expect(result.current.loading).toBe(false);
    expect(result.current.refreshing).toBe(true);

    await act(async () => {
      refreshed.resolve({ data: overview('2026-09-01') });
      await refreshPromise;
    });

    expect(result.current.overview?.workspace.serverBusinessDate).toBe('2026-09-01');
    expect(result.current.refreshing).toBe(false);
    expect(getManagerOverviewMock).toHaveBeenCalledTimes(2);
  });

  it('reports an initial error without inventing manager data', async () => {
    const failure = new Error('manager overview unavailable');
    getManagerOverviewMock.mockRejectedValue(failure);

    const { result } = renderHook(() => useCashManagerOverview());

    expect(result.current.loading).toBe(true);
    expect(result.current.error).toBeNull();
    await waitFor(() => expect(result.current.error).toBe(failure));
    expect(result.current.overview).toBeNull();
    expect(result.current.loading).toBe(false);
    expect(result.current.refreshing).toBe(false);
  });

  it('keeps the newest response when an older request completes later', async () => {
    const first = deferred<{ data: CashManagerOverview }>();
    const second = deferred<{ data: CashManagerOverview }>();
    getManagerOverviewMock
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const { result } = renderHook(() => useCashManagerOverview());
    let refreshPromise!: Promise<void>;
    act(() => {
      refreshPromise = result.current.refetch();
    });

    await act(async () => {
      second.resolve({ data: overview('2026-09-01') });
      await refreshPromise;
    });
    expect(result.current.overview?.workspace.serverBusinessDate).toBe('2026-09-01');

    await act(async () => {
      first.resolve({ data: overview('2026-08-31') });
      await first.promise;
    });
    expect(result.current.overview?.workspace.serverBusinessDate).toBe('2026-09-01');
  });

  it('refreshes on window focus and only on a visible visibilitychange', async () => {
    getManagerOverviewMock.mockResolvedValue({ data: overview('2026-08-31') });
    renderHook(() => useCashManagerOverview());
    await waitFor(() => expect(getManagerOverviewMock).toHaveBeenCalledTimes(1));

    act(() => window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(getManagerOverviewMock).toHaveBeenCalledTimes(2));

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(getManagerOverviewMock).toHaveBeenCalledTimes(2);

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(getManagerOverviewMock).toHaveBeenCalledTimes(3));
  });

  it('keeps existing data when a refresh fails', async () => {
    const failure = new Error('refresh unavailable');
    const firstOverview = overview('2026-08-31');
    getManagerOverviewMock
      .mockResolvedValueOnce({ data: firstOverview })
      .mockRejectedValueOnce(failure);

    const { result } = renderHook(() => useCashManagerOverview());
    await waitFor(() => expect(result.current.overview).toBe(firstOverview));

    await act(async () => {
      await result.current.refetch();
    });

    expect(result.current.error).toBe(failure);
    expect(result.current.overview).toBe(firstOverview);
    expect(result.current.loading).toBe(false);
    expect(result.current.refreshing).toBe(false);
  });
});
