// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';

const api = vi.hoisted(() => ({ forSlip: vi.fn() }));
vi.mock('../api/offSlipCharges', () => ({ offSlipChargeApi: api }));
const toastFn = vi.hoisted(() => Object.assign(vi.fn(), { warning: vi.fn() }));
vi.mock('sonner', () => ({ toast: toastFn }));
import { useOffSlipChargesFor, WAIT_MS } from './useOffSlipChargesFor';
import { useLayoutStore } from '../stores/useLayoutStore';

beforeEach(() => { api.forSlip.mockReset(); toastFn.warning.mockReset(); useLayoutStore.setState({ locale: 'ja-JP' }); vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('useOffSlipChargesFor — 弹窗を開く前に別収費用を読む（裁定 138〔仮番〕）', () => {
  it('読めたら ready・中身を返す（警告なし）', async () => {
    api.forSlip.mockResolvedValue({ data: [{ chargeTypeId: 1 }] });
    const { result } = renderHook(() => useOffSlipChargesFor(5));
    expect(result.current.ready).toBe(false);
    await act(async () => { await Promise.resolve(); });
    expect(result.current).toEqual({ ready: true, charges: [{ chargeTypeId: 1 }] });
    expect(toastFn.warning).not.toHaveBeenCalled();
  });

  it('🔴 返らないまま待ち続けない: 時間切れで別収費用なしで開き、一度だけ言う（営業を止めない・黙って降ろさない）', async () => {
    api.forSlip.mockReturnValue(new Promise(() => {}));
    const { result } = renderHook(() => useOffSlipChargesFor(5));
    await act(async () => { vi.advanceTimersByTime(WAIT_MS - 1); });
    expect(result.current.ready).toBe(false);
    await act(async () => { vi.advanceTimersByTime(1); });
    expect(result.current).toEqual({ ready: true, charges: null });
    expect(toastFn.warning).toHaveBeenCalledTimes(1);
    expect(toastFn.warning.mock.calls[0][0]).toContain('別収費用を読めませんでした');
  });

  it('失敗しても開く（一度だけ言う）。販売（enabled=false）は読まずに ready', async () => {
    api.forSlip.mockRejectedValue(new Error('500'));
    const { result } = renderHook(() => useOffSlipChargesFor(5));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(result.current).toEqual({ ready: true, charges: null });
    expect(toastFn.warning).toHaveBeenCalledTimes(1);
    const sale = renderHook(() => useOffSlipChargesFor(6, false));
    expect(sale.result.current).toEqual({ ready: true, charges: null });
  });
});
