import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchReleaseNotes, RELEASE_NOTES_FETCH_MS } from './releaseNotesRuntime';

/**
 * 配られている一覧を取りに行く部分。札は中身が決まるまで出ないので、ここが返らないと札が永久に出ない。
 * 2026-11-19 A の変異 K6（5 秒の打ち切りを外す）がどの試験にも捕まらなかったので足した。
 * 一覧の中身は作り物。真の時間は使わない（偽の時計で進める）。
 */
const fetchMock = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** 返事をしない配布。打ち切られたときだけ（本物の fetch と同じく）AbortError で落ちる */
function hangUntilAborted(_url: string, init?: RequestInit): Promise<Response> {
  return new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
  });
}

describe('fetchReleaseNotes', () => {
  it('🔴 返事が無ければ 5 秒で打ち切って null（「読めなかった」へ進み、札を待たせ続けない）', async () => {
    fetchMock.mockImplementation(hangUntilAborted);
    let settled: unknown = 'pending';
    void fetchReleaseNotes().then(v => { settled = v; });
    await vi.advanceTimersByTimeAsync(RELEASE_NOTES_FETCH_MS - 1);
    expect(settled).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toBeNull();
    expect(RELEASE_NOTES_FETCH_MS).toBe(5000);
  });

  it('毎回取り直す（キャッシュしない）', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ notes: [] }) });
    await fetchReleaseNotes();
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toMatch(/^\/release-notes\.json\?t=\d+$/);
    expect(init.cache).toBe('no-store');
  });

  it('この機能より前の配布（JSON の代わりに index.html が返る）は null', async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => { throw new SyntaxError('Unexpected token <'); } });
    expect(await fetchReleaseNotes()).toBeNull();
  });

  it('200 以外は null', async () => {
    fetchMock.mockResolvedValue({ ok: false, json: async () => ({ notes: [] }) });
    expect(await fetchReleaseNotes()).toBeNull();
  });

  it('形が合えば一覧を返す（新しい順）', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ notes: [
        { id: '20261118-demo-a', date: '2026-11-18', area: 'slip', visible: true, ja: '作り物の変更 a', zh: '虚构的变化 a' },
        { id: '20261119-demo-b', date: '2026-11-19', area: 'cash', visible: true, ja: '作り物の変更 b', zh: '虚构的变化 b' },
      ] }),
    });
    const list = await fetchReleaseNotes();
    expect(list?.map(n => n.id)).toEqual(['20261119-demo-b', '20261118-demo-a']);
  });
});
