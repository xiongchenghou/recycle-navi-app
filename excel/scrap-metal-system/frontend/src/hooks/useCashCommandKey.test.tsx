// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const newClientRequestKeyMock = vi.fn();

vi.mock('../utils/requestKey', () => ({
  newClientRequestKey: () => newClientRequestKeyMock(),
}));

import { useCashCommandKey } from './useCashCommandKey';

beforeEach(() => {
  newClientRequestKeyMock.mockReset();
  newClientRequestKeyMock
    .mockReturnValueOnce('cash-key-1')
    .mockReturnValueOnce('cash-key-2')
    .mockReturnValueOnce('cash-key-3');
});

describe('useCashCommandKey', () => {
  it('reuses one key for retries of the same draft', () => {
    const { result, rerender } = renderHook(() => useCashCommandKey());

    expect(result.current.getKey()).toBe('cash-key-1');
    expect(result.current.getKey()).toBe('cash-key-1');
    rerender();
    expect(result.current.getKey()).toBe('cash-key-1');
    expect(newClientRequestKeyMock).toHaveBeenCalledTimes(1);
  });

  it('rotates only after success or an explicit draft discard', () => {
    const { result } = renderHook(() => useCashCommandKey());

    expect(result.current.getKey()).toBe('cash-key-1');
    act(() => result.current.markSucceeded());
    expect(result.current.getKey()).toBe('cash-key-2');
    act(() => result.current.discardDraft());
    expect(result.current.getKey()).toBe('cash-key-3');
  });

  it('does not store a key before a command is attempted', () => {
    renderHook(() => useCashCommandKey());
    expect(newClientRequestKeyMock).not.toHaveBeenCalled();
  });
});
