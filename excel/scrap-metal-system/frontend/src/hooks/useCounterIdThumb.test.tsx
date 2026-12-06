// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

const image = vi.fn();
vi.mock('../api/idDocuments', () => ({ idDocumentIntakeApi: { image: (id: number) => image(id) } }));

const { useCounterIdThumb, invalidateCounterIdThumbCache, __clearCounterIdThumbCacheForTest } = await import('./useCounterIdThumb');

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

/**
 * 🔴 受付条の証件小図は<b>受付 1 件につき 1 回だけ</b>取る（受付条は 1.5 秒ごとに回り、画像は閲覧監査つき）。
 * そして<b>前の受付の画像が遅れて届いても、次の受付の帯に出さない</b>（#304 と同じ形の串図）。
 */
describe('useCounterIdThumb', () => {
  beforeEach(() => { image.mockReset(); __clearCounterIdThumbCacheForTest(); });

  it('同じ預かり id なら何度描き直しても 1 回しか取らない', async () => {
    image.mockResolvedValue({ data: { mime: 'image/jpeg', imageBase64: 'AAA' } });
    const { result, rerender } = renderHook(({ id }) => useCounterIdThumb(id), { initialProps: { id: 7 as number | null } });
    await waitFor(() => expect(result.current).toBe('data:image/jpeg;base64,AAA'));
    rerender({ id: 7 });
    rerender({ id: 7 });
    expect(image).toHaveBeenCalledTimes(1);
  });

  it('🔴 受付が替わったら前の画像を消し、遅れて届いた前の画像を出さない', async () => {
    const first = deferred<{ data: { mime: string; imageBase64: string } }>();
    image.mockImplementation((id: number) => (id === 1
      ? first.promise
      : Promise.resolve({ data: { mime: 'image/jpeg', imageBase64: 'BBB' } })));
    const { result, rerender } = renderHook(({ id }) => useCounterIdThumb(id), { initialProps: { id: 1 as number | null } });
    rerender({ id: 2 });
    await waitFor(() => expect(result.current).toBe('data:image/jpeg;base64,BBB'));
    await act(async () => { first.resolve({ data: { mime: 'image/jpeg', imageBase64: 'AAA' } }); });
    expect(result.current).toBe('data:image/jpeg;base64,BBB');
  });

  it('🔴 受付が替わった直後（次の画像がまだ届かない間）も、前の客の画像を出さない', async () => {
    const second = deferred<{ data: { mime: string; imageBase64: string } }>();
    image.mockImplementation((id: number) => (id === 1
      ? Promise.resolve({ data: { mime: 'image/jpeg', imageBase64: 'AAA' } })
      : second.promise));
    const { result, rerender } = renderHook(({ id }) => useCounterIdThumb(id), { initialProps: { id: 1 as number | null } });
    await waitFor(() => expect(result.current).toBe('data:image/jpeg;base64,AAA'));
    rerender({ id: 2 });
    expect(result.current).toBeNull();
    await act(async () => { second.resolve({ data: { mime: 'image/jpeg', imageBase64: 'BBB' } }); });
    expect(result.current).toBe('data:image/jpeg;base64,BBB');
  });

  it('🔴 前の受付へ戻っても取り直さない（1 枚につき閲覧監査 1 回）', async () => {
    image.mockImplementation((id: number) => Promise.resolve({ data: { mime: 'image/jpeg', imageBase64: id === 1 ? 'AAA' : 'BBB' } }));
    const { result, rerender } = renderHook(({ id }) => useCounterIdThumb(id), { initialProps: { id: 1 as number | null } });
    await waitFor(() => expect(result.current).toBe('data:image/jpeg;base64,AAA'));
    rerender({ id: 2 });
    await waitFor(() => expect(result.current).toBe('data:image/jpeg;base64,BBB'));
    rerender({ id: 1 });
    expect(result.current).toBe('data:image/jpeg;base64,AAA');
    expect(image).toHaveBeenCalledTimes(2);
  });

  it('id が無ければ取らない・取れなければ null（帯は壊さない）', async () => {
    const { result } = renderHook(() => useCounterIdThumb(null));
    expect(result.current).toBeNull();
    expect(image).not.toHaveBeenCalled();

    image.mockRejectedValue(new Error('403'));
    const failed = renderHook(() => useCounterIdThumb(9));
    await waitFor(() => expect(image).toHaveBeenCalledWith(9));
    expect(failed.result.current).toBeNull();
  });
  it('a source invalidation discards an older image response before it can replace the upright cache', async () => {
    const old = deferred<{data:{mime:string;imageBase64:string}}>();
    image.mockReturnValueOnce(old.promise).mockResolvedValue({data:{mime:'image/png',imageBase64:'UPRIGHT'}});
    const view=renderHook(({refresh})=>useCounterIdThumb(7,refresh),{initialProps:{refresh:0}});
    await waitFor(()=>expect(image).toHaveBeenCalledTimes(1));
    invalidateCounterIdThumbCache(7);view.rerender({refresh:1});
    await waitFor(()=>expect(view.result.current).toBe('data:image/png;base64,UPRIGHT'));
    await act(async()=>{old.resolve({data:{mime:'image/png',imageBase64:'OLD'}});});
    expect(view.result.current).toBe('data:image/png;base64,UPRIGHT');
    view.unmount();const reopened=renderHook(()=>useCounterIdThumb(7));
    expect(reopened.result.current).toBe('data:image/png;base64,UPRIGHT');expect(image).toHaveBeenCalledTimes(2);
  });

});
