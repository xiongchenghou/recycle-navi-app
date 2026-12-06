// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CashWorkspace } from '../types/cashControl';

const getWorkspaceMock = vi.fn();

vi.mock('../api/cashControl', () => ({
  cashControlApi: {
    getWorkspace: () => getWorkspaceMock(),
  },
}));

import { useCashWorkspace } from './useCashWorkspace';

const workspace = (serverBusinessDate: string): CashWorkspace => ({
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
  canManageFunds: false,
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
  getWorkspaceMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('useCashWorkspace', () => {
  it('loads the server-owned workspace and exposes a manual refresh', async () => {
    getWorkspaceMock
      .mockResolvedValueOnce({ data: workspace('2026-08-31') })
      .mockResolvedValueOnce({ data: workspace('2026-09-01') });

    const { result } = renderHook(() => useCashWorkspace());

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.workspace?.serverBusinessDate).toBe('2026-08-31'));

    await act(async () => {
      await result.current.refetch();
    });
    expect(result.current.workspace?.serverBusinessDate).toBe('2026-09-01');
    expect(getWorkspaceMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the newest response when an older request completes later', async () => {
    const first = deferred<{ data: CashWorkspace }>();
    const second = deferred<{ data: CashWorkspace }>();
    getWorkspaceMock
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const { result } = renderHook(() => useCashWorkspace());
    let refreshPromise!: Promise<boolean>;
    act(() => {
      refreshPromise = result.current.refetch();
    });

    await act(async () => {
      second.resolve({ data: workspace('2026-09-01') });
      await refreshPromise;
    });
    expect(result.current.workspace?.serverBusinessDate).toBe('2026-09-01');

    await act(async () => {
      first.resolve({ data: workspace('2026-08-31') });
      await first.promise;
    });
    expect(result.current.workspace?.serverBusinessDate).toBe('2026-09-01');
  });

  it('refreshes on window focus and only on a visible visibilitychange', async () => {
    getWorkspaceMock.mockResolvedValue({ data: workspace('2026-08-31') });
    renderHook(() => useCashWorkspace());
    await waitFor(() => expect(getWorkspaceMock).toHaveBeenCalledTimes(1));

    act(() => window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(getWorkspaceMock).toHaveBeenCalledTimes(2));

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(getWorkspaceMock).toHaveBeenCalledTimes(2);

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(getWorkspaceMock).toHaveBeenCalledTimes(3));
  });

  it('reports an error without inventing fallback cash data', async () => {
    const failure = new Error('workspace unavailable');
    getWorkspaceMock.mockRejectedValue(failure);

    const { result } = renderHook(() => useCashWorkspace());

    await waitFor(() => expect(result.current.error).toBe(failure));
    expect(result.current.workspace).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  it('returns false when a command-triggered refresh fails so callers cannot treat stale data as current', async () => {
    getWorkspaceMock
      .mockResolvedValueOnce({ data: workspace('2026-08-31') })
      .mockRejectedValueOnce(new Error('refresh unavailable'));

    const { result } = renderHook(() => useCashWorkspace());
    await waitFor(() => expect(result.current.workspace?.serverBusinessDate).toBe('2026-08-31'));

    let refreshed = true;
    await act(async () => {
      refreshed = await result.current.refetch();
    });

    expect(refreshed).toBe(false);
    expect(result.current.workspace?.serverBusinessDate).toBe('2026-08-31');
    expect(result.current.error).toBeInstanceOf(Error);
  });
});
