// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DeductionTendencyQuery, DeductionTendencyResult } from '../api/saleDeductionTendency';

const api = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../api/saleDeductionTendency', () => ({ saleDeductionTendencyApi: api }));
import { useDeductionTendency } from './useDeductionTendency';

const data = (name: string, count: number): DeductionTendencyResult => ({ buyerKnown: true, excelRows: count, systemRows: 0, products: [{ name, count, median: 1, max: 2, excluded: 0 }] });
const q = (o: Partial<DeductionTendencyQuery> = {}): DeductionTendencyQuery => ({ customerId: 7, buyer: '架空メタル商会', before: '2026-11-14', products: ['架空鉄くず'], ...o });
function deferred<T>() { let resolve!: (v: T) => void; const p = new Promise<T>(r => { resolve = r; }); return { p, resolve }; }

beforeEach(() => vi.resetAllMocks());

describe('useDeductionTendency（売鉄 G・裁定 282〔仮番〕）', () => {
  it('品名を足しただけなら、読み直しの間も前の数字を見せる（空に戻して席をちらつかせない）', async () => {
    api.get.mockResolvedValueOnce({ data: data('架空鉄くず', 5) });
    const { result, rerender } = renderHook(({ qq }) => useDeductionTendency(qq), { initialProps: { qq: q() } });
    await waitFor(() => expect(result.current.load?.status).toBe('ok'));
    const second = deferred<{ data: DeductionTendencyResult }>();
    api.get.mockReturnValueOnce(second.p);
    rerender({ qq: q({ products: ['架空アルミ缶', '架空鉄くず'] }) });
    expect(result.current.load).toMatchObject({ status: 'ok', data: { excelRows: 5 } });
    await act(async () => second.resolve({ data: data('架空鉄くず', 9) }));
    expect(result.current.load).toMatchObject({ status: 'ok', data: { excelRows: 9 } });
  });

  it('買主か日が変われば、返るまで読み込み中（前の買主の数字を出さない）', async () => {
    api.get.mockResolvedValueOnce({ data: data('架空鉄くず', 5) });
    const { result, rerender } = renderHook(({ qq }) => useDeductionTendency(qq), { initialProps: { qq: q() } });
    await waitFor(() => expect(result.current.load?.status).toBe('ok'));
    api.get.mockReturnValueOnce(new Promise(() => {}));
    rerender({ qq: q({ customerId: 8 }) });
    expect(result.current.load).toEqual({ status: 'loading' });
  });

  it('遅れて返った古い応答は捨てる', async () => {
    const first = deferred<{ data: DeductionTendencyResult }>();
    const second = deferred<{ data: DeductionTendencyResult }>();
    api.get.mockReturnValueOnce(first.p).mockReturnValueOnce(second.p);
    const { result, rerender } = renderHook(({ qq }) => useDeductionTendency(qq), { initialProps: { qq: q() } });
    rerender({ qq: q({ before: '2026-11-15' }) });
    await act(async () => second.resolve({ data: data('架空鉄くず', 9) }));
    await act(async () => first.resolve({ data: data('架空鉄くず', 1) }));
    expect(result.current.load).toMatchObject({ status: 'ok', data: { excelRows: 9 } });
  });

  it('読めなければ error・retry で読み直す', async () => {
    api.get.mockRejectedValueOnce(new Error('x')).mockResolvedValueOnce({ data: data('架空鉄くず', 5) });
    const { result } = renderHook(() => useDeductionTendency(q()));
    await waitFor(() => expect(result.current.load).toEqual({ status: 'error' }));
    act(() => result.current.retry());
    await waitFor(() => expect(result.current.load?.status).toBe('ok'));
    expect(api.get).toHaveBeenCalledTimes(2);
  });

  it('引き出しが閉じていれば（q＝null）読まない', () => {
    const { result } = renderHook(() => useDeductionTendency(null));
    expect(result.current.load).toBeNull();
    expect(api.get).not.toHaveBeenCalled();
  });
});
