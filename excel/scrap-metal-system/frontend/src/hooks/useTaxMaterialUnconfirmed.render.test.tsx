// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CHECK_TIMEOUT_MS } from './useDashboardChecks';
import { useTaxMaterialUnconfirmed } from './useTaxMaterialUnconfirmed';

const api = vi.hoisted(() => ({ unconfirmed: vi.fn() }));
vi.mock('../api/products', () => ({ productApi: { getTaxMaterialUnconfirmed: api.unconfirmed } }));

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); });

const flush = () => act(async () => { await Promise.resolve(); });

describe('useTaxMaterialUnconfirmed', () => {
  it('🔴 応答が来なくても首頁を止めない（時間切れは読めなかった扱い）', async () => {
    api.unconfirmed.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useTaxMaterialUnconfirmed());
    await flush();
    await act(async () => { await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS - 1); });
    expect(result.current.settled).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(result.current.settled).toBe(true);
    expect(result.current.state).toBe('failed');
    expect(result.current.count).toBeNull();
  });

  it('時間切れのあと遅れて返っても行を出し入れしない（裁定 111）', async () => {
    let release: (v: unknown) => void = () => {};
    api.unconfirmed.mockReturnValue(new Promise(r => { release = r; }));
    const { result } = renderHook(() => useTaxMaterialUnconfirmed());
    await act(async () => { await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS); });
    await act(async () => { release({ data: [{ id: 1 }, { id: 2 }] }); await Promise.resolve(); });
    expect(result.current.state).toBe('failed');
    expect(result.current.count).toBeNull();
  });

  it('時間内に返れば件数を出し、時計を残さない', async () => {
    api.unconfirmed.mockResolvedValue({ data: [{ id: 1 }] });
    const { result } = renderHook(() => useTaxMaterialUnconfirmed());
    await flush();
    expect(result.current.settled).toBe(true);
    expect(result.current.count).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('時間切れの後の読み直しが成功すれば直る', async () => {
    api.unconfirmed.mockReturnValueOnce(new Promise(() => {}));
    const { result } = renderHook(() => useTaxMaterialUnconfirmed());
    await act(async () => { await vi.advanceTimersByTimeAsync(CHECK_TIMEOUT_MS); });
    expect(result.current.state).toBe('failed');
    api.unconfirmed.mockResolvedValue({ data: [{ id: 1 }] });
    await act(async () => { await result.current.reload(); });
    expect(result.current.count).toBe(1);
    expect(result.current.state).not.toBe('failed');
  });
});
