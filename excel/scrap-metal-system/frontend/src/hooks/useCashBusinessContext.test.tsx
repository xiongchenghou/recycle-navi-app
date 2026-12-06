// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CashBusinessContext } from '../types/cashControl';

const getBusinessContextMock = vi.fn();

vi.mock('../api/cashControl', () => ({
  cashControlApi: {
    getBusinessContext: () => getBusinessContextMock(),
  },
}));

import { useCashBusinessContext } from './useCashBusinessContext';

const context = (serverBusinessDate: string): CashBusinessContext => ({
  mode: 'TWO_WALLET', serverBusinessDate, allowedActions: ['RECORD_PETTY_EXPENSE'], pinRequired: true,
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
  getBusinessContextMock.mockReset();
});

afterEach(() => {
  cleanup();
});

describe('useCashBusinessContext', () => {
  it('loads the server-owned context and exposes a manual refresh', async () => {
    getBusinessContextMock
      .mockResolvedValueOnce({ data: context('2026-08-31') })
      .mockResolvedValueOnce({ data: context('2026-09-01') });

    const { result } = renderHook(() => useCashBusinessContext());

    expect(result.current.loading).toBe(true);
    await waitFor(() => expect(result.current.context?.serverBusinessDate).toBe('2026-08-31'));

    await act(async () => {
      await result.current.refetch();
    });
    expect(result.current.context?.serverBusinessDate).toBe('2026-09-01');
    expect(getBusinessContextMock).toHaveBeenCalledTimes(2);
  });

  it('keeps the newest response when an older request completes later', async () => {
    const first = deferred<{ data: CashBusinessContext }>();
    const second = deferred<{ data: CashBusinessContext }>();
    getBusinessContextMock
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const { result } = renderHook(() => useCashBusinessContext());
    let refreshPromise!: Promise<boolean>;
    act(() => {
      refreshPromise = result.current.refetch();
    });

    await act(async () => {
      second.resolve({ data: context('2026-09-01') });
      await refreshPromise;
    });
    expect(result.current.context?.serverBusinessDate).toBe('2026-09-01');

    await act(async () => {
      first.resolve({ data: context('2026-08-31') });
      await first.promise;
    });
    expect(result.current.context?.serverBusinessDate).toBe('2026-09-01');
  });

  it('refreshes on window focus and only on a visible visibilitychange', async () => {
    getBusinessContextMock.mockResolvedValue({ data: context('2026-08-31') });
    renderHook(() => useCashBusinessContext());
    await waitFor(() => expect(getBusinessContextMock).toHaveBeenCalledTimes(1));

    act(() => window.dispatchEvent(new Event('focus')));
    await waitFor(() => expect(getBusinessContextMock).toHaveBeenCalledTimes(2));

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(getBusinessContextMock).toHaveBeenCalledTimes(2);

    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    await waitFor(() => expect(getBusinessContextMock).toHaveBeenCalledTimes(3));
  });

  it('reports an error without inventing fallback cash data', async () => {
    const failure = new Error('context unavailable');
    getBusinessContextMock.mockRejectedValue(failure);

    const { result } = renderHook(() => useCashBusinessContext());

    await waitFor(() => expect(result.current.error).toBe(failure));
    expect(result.current.context).toBeNull();
    expect(result.current.loading).toBe(false);
  });

  it('returns false when a command-triggered refresh fails so callers cannot treat stale data as current', async () => {
    getBusinessContextMock
      .mockResolvedValueOnce({ data: context('2026-08-31') })
      .mockRejectedValueOnce(new Error('refresh unavailable'));

    const { result } = renderHook(() => useCashBusinessContext());
    await waitFor(() => expect(result.current.context?.serverBusinessDate).toBe('2026-08-31'));

    let refreshed = true;
    await act(async () => {
      refreshed = await result.current.refetch();
    });

    expect(refreshed).toBe(false);
    expect(result.current.context?.serverBusinessDate).toBe('2026-08-31');
    expect(result.current.error).toBeInstanceOf(Error);
  });
});
