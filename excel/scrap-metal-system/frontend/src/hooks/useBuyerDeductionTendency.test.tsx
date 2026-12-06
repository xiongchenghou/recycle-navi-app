// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { BuyerDeductionTendency } from '../api/saleDeductionTendency';

const api = vi.hoisted(() => ({ buyers: vi.fn() }));
vi.mock('../api/saleDeductionTendency', () => ({ saleDeductionTendencyApi: api, MAX_TENDENCY_BUYERS: 3 }));
import { useBuyerDeductionTendency } from './useBuyerDeductionTendency';

const row = (customerId: number, count = 5): BuyerDeductionTendency => ({ customerId, buyerKnown: true, products: [{ name: '架空鉄くず', count, median: 1, max: 2, excluded: 0 }] });
function deferred<T>() { let resolve!: (v: T) => void; const p = new Promise<T>(r => { resolve = r; }); return { p, resolve }; }

beforeEach(() => vi.resetAllMocks());

describe('useBuyerDeductionTendency（買主の札・草稿 G）', () => {
  it('買主の一覧を 1 回で読む（並びは id 順・重複は落とす）', async () => {
    api.buyers.mockResolvedValueOnce({ data: [row(7), row(8)] });
    const { result } = renderHook(() => useBuyerDeductionTendency([8, 7, 8], '2026-11-20'));
    await waitFor(() => expect(result.current.load?.status).toBe('ok'));
    expect(api.buyers).toHaveBeenCalledTimes(1);
    expect(api.buyers).toHaveBeenCalledWith([7, 8], '2026-11-20');
  });

  it('顔ぶれが変わっても、読み直しの間は前の札を見せたまま（空に戻して札をちらつかせない）', async () => {
    api.buyers.mockResolvedValueOnce({ data: [row(7)] });
    const { result, rerender } = renderHook(({ ids }) => useBuyerDeductionTendency(ids, '2026-11-20'), { initialProps: { ids: [7] } });
    await waitFor(() => expect(result.current.load?.status).toBe('ok'));
    const second = deferred<{ data: BuyerDeductionTendency[] }>();
    api.buyers.mockReturnValueOnce(second.p);
    rerender({ ids: [7, 9] });
    expect(result.current.load).toEqual({ status: 'ok', data: [row(7)] });
    await act(async () => second.resolve({ data: [row(7, 6), row(9)] }));
    expect(result.current.load).toEqual({ status: 'ok', data: [row(7, 6), row(9)] });
  });

  it('遅れて返った古い応答は捨てる', async () => {
    const first = deferred<{ data: BuyerDeductionTendency[] }>();
    const second = deferred<{ data: BuyerDeductionTendency[] }>();
    api.buyers.mockReturnValueOnce(first.p).mockReturnValueOnce(second.p);
    const { result, rerender } = renderHook(({ ids }) => useBuyerDeductionTendency(ids, '2026-11-20'), { initialProps: { ids: [7] } });
    rerender({ ids: [8] });
    await act(async () => second.resolve({ data: [row(8)] }));
    await act(async () => first.resolve({ data: [row(7)] }));
    expect(result.current.load).toEqual({ status: 'ok', data: [row(8)] });
  });

  it('読めなければ error・retry で読み直す', async () => {
    api.buyers.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce({ data: [row(7)] });
    const { result } = renderHook(() => useBuyerDeductionTendency([7], '2026-11-20'));
    await waitFor(() => expect(result.current.load).toEqual({ status: 'error' }));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.load?.status).toBe('ok'));
    expect(api.buyers).toHaveBeenCalledTimes(2);
  });

  it('札を出していなければ（null）読まない・買主が 0 なら読まずに空', () => {
    expect(renderHook(() => useBuyerDeductionTendency(null, '2026-11-20')).result.current.load).toBeNull();
    expect(renderHook(() => useBuyerDeductionTendency([], '2026-11-20')).result.current.load).toEqual({ status: 'ok', data: [] });
    expect(api.buyers).not.toHaveBeenCalled();
  });

  it('後端の上限を超える買主は分けて読み、1 つにまとめる（黙って切り捨てない）', async () => {
    api.buyers.mockImplementation((ids: number[]) => Promise.resolve({ data: ids.map(id => row(id)) }));
    const { result } = renderHook(() => useBuyerDeductionTendency([1, 2, 3, 4, 5], '2026-11-20'));
    await waitFor(() => expect(result.current.load?.status).toBe('ok'));
    expect(api.buyers.mock.calls.map(c => c[0])).toEqual([[1, 2, 3], [4, 5]]);
    expect(result.current.load).toEqual({ status: 'ok', data: [1, 2, 3, 4, 5].map(id => row(id)) });
  });
});
