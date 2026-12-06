// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCustomerSearch } from './useCustomerSearch';
const plate = vi.hoisted(() => vi.fn());
const prefix = vi.hoisted(() => vi.fn());
const name = vi.hoisted(() => vi.fn());
vi.mock('../api/customers', () => ({ customerApi: { searchByPlateExact: plate, searchByPlatePrefix: prefix, search: name } }));
function deferred() {
  let resolve!: (value: unknown) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
beforeEach(() => { vi.useFakeTimers(); vi.resetAllMocks(); });
afterEach(() => { cleanup(); vi.clearAllTimers(); vi.useRealTimers(); });
const flush = async () => { await act(async () => { await vi.advanceTimersByTimeAsync(300); }); };
/**
 * `debounced` = 呼んだ瞬間には投げず、猶予のあとで投げるか。
 * 車号は待たない（後端 0.115ms・最大4桁）／顧客名だけ 150ms 待つ（IME の組字中に投げない）。
 * 2026-09-15 の大王裁定。
 */
const searchModes = [
  { label: 'short exact plate', exactOnly: true, method: 'search', query: '88', api: plate, debounced: false, response: { data: [{ id: 1 }] }, empty: { data: [] } },
  { label: 'plate prefix', exactOnly: false, method: 'search', query: '88', api: prefix, debounced: false, response: { data: [{ id: 1 }] }, empty: { data: [] } },
  { label: 'name', exactOnly: false, method: 'searchByName', query: '田中', api: name, debounced: true, response: { data: { data: [{ id: 1 }], totalCount: 1 } }, empty: { data: { data: [], totalCount: 0 } } },
] as const;

describe('customer search status', () => {
  it.each(searchModes)('distinguishes $label failure from no match and supports retry', async ({ exactOnly, method, query, api, debounced, response }) => {
    api.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(response);
    const { result } = renderHook(() => useCustomerSearch(exactOnly));

    act(() => result.current[method](query));
    expect(result.current).toMatchObject({ loading: true, noMatch: false, error: false });
    // 車号は待たずに投げる／顧客名は猶予のあいだ投げない
    expect(api).toHaveBeenCalledTimes(debounced ? 0 : 1);
    await flush();
    expect(result.current).toMatchObject({ results: [], loading: false, noMatch: false, error: true });

    // 直前が失敗なら同じ語でも投げ直す（人の「もう一度」が効かないと出口が無い）
    act(() => result.current[method](query));
    expect(result.current).toMatchObject({ loading: true, noMatch: false, error: false });
    expect(api).toHaveBeenCalledTimes(debounced ? 1 : 2);
    await flush();
    expect(result.current).toMatchObject({ results: [{ id: 1 }], loading: false, noMatch: false, error: false });
    expect(api).toHaveBeenCalledTimes(2);
    // 開単（exactOnly）だけが後端に「証件画像の無い個人を外す」を頼む（裁定 107）。前方一致には旗が無い
    if (method === 'search') {
      if (exactOnly) expect(api).toHaveBeenLastCalledWith('88', expect.any(AbortSignal), true);
      else expect(api).toHaveBeenLastCalledWith('88', expect.any(AbortSignal));
    }
  });

  it('asks for slip candidates only from the slip form (名寄せの 4 桁完全一致は全員を引く)', async () => {
    plate.mockResolvedValue({ data: [] });
    const wizard = renderHook(() => useCustomerSearch(false));
    act(() => wizard.result.current.search('7801'));
    await flush();
    expect(plate).toHaveBeenLastCalledWith('7801', expect.any(AbortSignal), false);
    const slipForm = renderHook(() => useCustomerSearch(true));
    act(() => slipForm.result.current.search('7801'));
    await flush();
    expect(plate).toHaveBeenLastCalledWith('7801', expect.any(AbortSignal), true);
  });

  it('名前検索も開単だけ候補の旗を付ける（裁定 107・頁送りも同じ）', async () => {
    name.mockResolvedValue({ data: { data: [{ id: 1 }], totalCount: 51 } });
    const wizard = renderHook(() => useCustomerSearch(false));
    act(() => wizard.result.current.searchByName('田中'));
    await flush();
    expect(name).toHaveBeenLastCalledWith('田中', 0, 50, expect.any(AbortSignal), false);
    const slipForm = renderHook(() => useCustomerSearch(true));
    act(() => slipForm.result.current.searchByName('田中'));
    await flush();
    expect(name).toHaveBeenLastCalledWith('田中', 0, 50, expect.any(AbortSignal), true);
    await act(async () => { await slipForm.result.current.loadMore(); });
    expect(name).toHaveBeenLastCalledWith('田中', 1, 50, undefined, true);
  });

  it.each(searchModes)('reports a successful empty $label response as no match', async ({ exactOnly, method, query, api, empty }) => {
    api.mockResolvedValue(empty);
    const { result } = renderHook(() => useCustomerSearch(exactOnly));
    act(() => result.current[method](query));
    await flush();
    expect(result.current).toMatchObject({ results: [], loading: false, noMatch: true, error: false });
  });

  it.each(['clear', 'empty plate', 'empty name'] as const)('clears an existing error on %s', async (action) => {
    plate.mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => useCustomerSearch(true));
    act(() => result.current.search('88'));
    await flush();
    expect(result.current.error).toBe(true);
    act(() => {
      if (action === 'clear') result.current.clear();
      else if (action === 'empty plate') result.current.search('');
      else result.current.searchByName('   ');
    });
    expect(result.current).toMatchObject({ results: [], loading: false, noMatch: false, error: false, activeField: null });
  });

  it('retains a loaded name page after a pagination failure and retries that same page', async () => {
    name.mockResolvedValueOnce({ data: { data: [{ id: 1 }], totalCount: 51 } })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ data: { data: [{ id: 2 }], totalCount: 51 } });
    const { result } = renderHook(() => useCustomerSearch());
    act(() => result.current.searchByName('田中'));
    await flush();
    await act(async () => { await result.current.loadMore(); });
    expect(result.current).toMatchObject({ results: [{ id: 1 }], hasMore: true, loading: false, noMatch: false, error: false });
    await act(async () => { await result.current.loadMore(); });
    expect(name).toHaveBeenNthCalledWith(2, '田中', 1, 50, undefined, false);
    expect(name).toHaveBeenNthCalledWith(3, '田中', 1, 50, undefined, false);
    expect(result.current).toMatchObject({ results: [{ id: 1 }, { id: 2 }], hasMore: false, loading: false, error: false });
  });
});

describe('customer search result ownership', () => {
  it('ignores a stale plate failure while a new name query is still debouncing', async () => {
    const old = deferred();
    plate.mockReturnValue(old.promise);
    name.mockResolvedValue({ data: { data: [{ id: 2 }], totalCount: 1 } });
    const { result } = renderHook(() => useCustomerSearch(true));
    act(() => result.current.search('88'));
    await flush();
    act(() => result.current.searchByName('田中'));
    await act(async () => old.reject(new Error('old request failed')));
    expect(name).not.toHaveBeenCalled();
    expect(result.current).toMatchObject({ results: [], loading: true, noMatch: false, error: false, activeField: 'name' });
    await flush();
    expect(result.current).toMatchObject({ results: [{ id: 2 }], loading: false, noMatch: false, error: false });
  });

  it('ignores a stale name failure after a newer exact plate query succeeds', async () => {
    const old = deferred();
    name.mockReturnValue(old.promise);
    plate.mockResolvedValue({ data: [{ id: 2 }] });
    const { result } = renderHook(() => useCustomerSearch(true));
    act(() => result.current.searchByName('田中'));
    await flush();
    act(() => result.current.search('88'));
    await flush();
    await act(async () => old.reject(new Error('old request failed')));
    expect(result.current).toMatchObject({ results: [{ id: 2 }], loading: false, noMatch: false, error: false, activeField: 'plate' });
  });

  it('uses the current exact-only mode after rerender instead of a stale callback', async () => {
    prefix.mockResolvedValue({ data: [{ id: 1 }] }); plate.mockResolvedValue({ data: [{ id: 2 }] });
    const { result, rerender } = renderHook(({ exact }) => useCustomerSearch(exact), { initialProps: { exact: false } });
    act(() => result.current.search('8')); await flush();
    expect(prefix).toHaveBeenCalledWith('8', expect.any(AbortSignal)); expect(plate).not.toHaveBeenCalled();
    expect(result.current.results.map(customer => customer.id)).toEqual([1]);
    rerender({ exact: true });
    act(() => result.current.search('8')); await flush();
    expect(plate).toHaveBeenCalledWith('8', expect.any(AbortSignal), true); expect(prefix).toHaveBeenCalledOnce();
    expect(result.current.results.map(customer => customer.id)).toEqual([2]);
  });
  it('ignores old plate results after a later name search and keeps the new loading state', async () => {
    const old = deferred(); const next = deferred(); plate.mockReturnValue(old.promise); name.mockReturnValue(next.promise);
    const { result } = renderHook(() => useCustomerSearch(true));
    act(() => result.current.search('1234')); await flush();
    act(() => result.current.searchByName('B')); await flush();
    await act(async () => old.resolve({ data: [{ id: 1, name: 'A' }] }));
    expect(result.current.results).toEqual([]); expect(result.current.loading).toBe(true);
    await act(async () => next.resolve({ data: { data: [{ id: 2, name: 'B' }], totalCount: 1 } }));
    expect(result.current.results.map(c => c.id)).toEqual([2]);
  });
  it('🔴 次の字を打ったら前の車号検索は中止する（結果を捨てるだけでは回線を占めたまま・大王 2026-10-15「点候选慢」）', async () => {
    const first = deferred(); const second = deferred();
    prefix.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    const { result } = renderHook(() => useCustomerSearch(false));
    act(() => result.current.search('3')); await flush();
    const firstSignal = prefix.mock.calls[0][1] as AbortSignal;
    expect(firstSignal.aborted).toBe(false);
    act(() => result.current.search('32')); await flush();
    expect(firstSignal.aborted).toBe(true);
    expect((prefix.mock.calls[1][1] as AbortSignal).aborted).toBe(false);
    // 中止された前の検索が失敗で返っても、今の検索に「失敗」を出さない
    await act(async () => first.reject(Object.assign(new Error('canceled'), { code: 'ERR_CANCELED' })));
    expect(result.current).toMatchObject({ loading: true, error: false });
    await act(async () => second.resolve({ data: [{ id: 7 }] }));
    expect(result.current).toMatchObject({ results: [{ id: 7 }], loading: false, error: false });
  });
  it('clear と名前検索への切り替えでも、走っている検索を中止する', async () => {
    const pending = deferred(); plate.mockReturnValue(pending.promise);
    const { result } = renderHook(() => useCustomerSearch(true));
    act(() => result.current.search('1234')); await flush();
    const signal = plate.mock.calls[0][1] as AbortSignal;
    act(() => result.current.clear());
    expect(signal.aborted).toBe(true);
  });
  it('clear cancels a name search that has not been sent yet', async () => {
    const { result } = renderHook(() => useCustomerSearch());
    act(() => result.current.searchByName('田中'));
    act(() => result.current.clear()); await flush();
    expect(name).not.toHaveBeenCalled();   // 猶予の中で消したので一度も飛ばない
  });
  it('clear discards a late 436 name response that was already sent', async () => {
    const pending = deferred();
    name.mockReturnValue(pending.promise);
    const { result } = renderHook(() => useCustomerSearch());
    act(() => result.current.searchByName('436'));
    await flush();
    expect(name).toHaveBeenCalledWith('436', 0, 50, expect.any(AbortSignal), false);
    act(() => result.current.clear());
    await act(async () => pending.resolve({
      data: { data: [{ id: 1, name: '436' }], totalCount: 1 },
    }));
    expect(result.current).toMatchObject({
      results: [], loading: false, noMatch: false, error: false, activeField: null,
    });
  });
  it('clear discards the answer to a plate request that is already in flight', async () => {
    // 車号は待たずに投げるので、消した時点で既に飛んでいる。通信は止められないが
    // **その答えを採らない**ことは epoch が保証する（画面に古い候補を出さない）。
    const pending = deferred(); plate.mockReturnValue(pending.promise);
    const { result } = renderHook(() => useCustomerSearch());
    act(() => result.current.search('1234'));
    expect(plate).toHaveBeenCalledOnce();
    act(() => result.current.clear());
    await act(async () => pending.resolve({ data: [{ id: 1 }] }));
    expect(result.current).toMatchObject({ results: [], loading: false, noMatch: false, activeField: null });
  });
  it('does not re-send the same query, but force does', async () => {
    plate.mockResolvedValue({ data: [{ id: 1 }] });
    const { result } = renderHook(() => useCustomerSearch(true));
    act(() => result.current.search('7878')); await flush();
    expect(plate).toHaveBeenCalledOnce();
    act(() => result.current.search('7878')); await flush();
    expect(plate).toHaveBeenCalledOnce();   // 欄を押すたびに同じ答えを運ばない
    act(() => result.current.search('7878', { force: true })); await flush();
    expect(plate).toHaveBeenCalledTimes(2); // 人が明示的に求めたときは必ず投げる
  });
  it('keeps the previous candidates visible while the next keystroke is searching', async () => {
    const next = deferred();
    plate.mockResolvedValueOnce({ data: [{ id: 1 }] }).mockReturnValueOnce(next.promise);
    const { result } = renderHook(() => useCustomerSearch(true));
    act(() => result.current.search('787')); await flush();
    expect(result.current.results.map(c => c.id)).toEqual([1]);
    act(() => result.current.search('7878'));
    // 同じ欄の続きなので、返るまでは前の候補を出したまま（1文字ごとに白く点滅させない）
    expect(result.current).toMatchObject({ loading: true, results: [{ id: 1 }] });
    await act(async () => next.resolve({ data: [{ id: 2 }] }));
    expect(result.current.results.map(c => c.id)).toEqual([2]);
  });
  it('does not append an old name page to a new query', async () => {
    const page = deferred();
    name.mockResolvedValueOnce({ data: { data: [{ id: 1 }], totalCount: 51 } }).mockReturnValueOnce(page.promise)
      .mockResolvedValueOnce({ data: { data: [{ id: 3 }], totalCount: 1 } });
    const { result } = renderHook(() => useCustomerSearch());
    act(() => result.current.searchByName('A')); await flush();
    act(() => { void result.current.loadMore(); });
    act(() => result.current.searchByName('B')); await flush();
    await act(async () => page.resolve({ data: { data: [{ id: 2 }], totalCount: 51 } }));
    expect(result.current.results.map(c => c.id)).toEqual([3]);
    expect(result.current.hasMore).toBe(false);
  });
  it('empty input invalidates the pending request without showing a false no-match state', async () => {
    const pending = deferred(); plate.mockReturnValue(pending.promise);
    const { result } = renderHook(() => useCustomerSearch());
    act(() => result.current.search('1234')); await flush();
    act(() => result.current.search(''));
    await act(async () => pending.resolve({ data: [] }));
    expect(result.current).toMatchObject({ results: [], loading: false, noMatch: false, activeField: null });
  });
});
