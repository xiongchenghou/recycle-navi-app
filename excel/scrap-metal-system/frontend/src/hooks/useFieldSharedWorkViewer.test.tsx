// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useFieldSharedWorkViewer } from './useFieldSharedWorkViewer';
import { useAuthStore } from '../stores/useAuthStore';
import { decodeFieldSnapshot, type FieldSnapshot } from '../utils/fieldSharedWorkSnapshot';
import { SHIFT, WORK, shiftsFixture, snapshotFixture } from '../utils/fieldSharedWorkSnapshot.fixtures';
import { fieldSharedWorkApi, type FieldSharedWorkApi } from '../api/fieldSharedWork';
import client from '../api/client';
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
function transport(): FieldSharedWorkApi {
  return {
    shifts: vi.fn(async () => shiftsFixture() as Awaited<ReturnType<FieldSharedWorkApi['shifts']>>),
    context: vi.fn<FieldSharedWorkApi['context']>(async (actor, shift, existing) => ({
      wireVersion: 'staff-work-context/1',
      principalKind: 'STAFF',
      principalId: actor,
      deviceKey: existing ?? 'pc_key',
      shiftId: shift.shiftId,
      mode: shift.mode,
    })),
    list: vi.fn(async () => ({
      items: [snapshotFixture().result.kernel.result.summary] as never,
      nextToken: null,
    })),
    snapshot: vi.fn(async () => decodeFieldSnapshot(snapshotFixture())),
  };
}
async function flush() {
  await act(async () => {
    for (let i = 0; i < 12; i++) await Promise.resolve();
  });
}
beforeEach(() => {
  vi.useFakeTimers();
  sessionStorage.clear();
  useAuthStore.setState({ token: 'synthetic-7', operatorId: 7, role: 'ADMIN' });
  Object.defineProperty(document, 'hidden', { configurable: true, value: false });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
async function connect(result: { current: ReturnType<typeof useFieldSharedWorkViewer> }) {
  await flush();
  act(() => result.current.selectShift(SHIFT));
  await flush();
  act(() => result.current.connect());
  await flush();
  act(() => result.current.selectWork(WORK));
  await flush();
}
function workRows(start: number, length: number, seq = 20) {
  return Array.from({ length }, (_, i) => ({
    ...snapshotFixture().result.kernel.result.summary,
    workId: `00000000-0000-4000-8000-${(start + i).toString(16).padStart(12, '0')}`,
    callNumber: start + i,
    seq,
  }));
}
async function connectList(result: { current: ReturnType<typeof useFieldSharedWorkViewer> }) {
  await flush();
  act(() => result.current.selectShift(SHIFT));
  await flush();
  act(() => result.current.connect());
  await flush();
}
describe('FIELD viewer lifecycle', () => {
  it('refreshes the loaded 100+1 range with new legal cursors after ten seconds, not just the first page', async () => {
    const api = transport();
    let refreshed = false;
    vi.mocked(api.list).mockImplementation(async (_device, _session, after) => {
      const cursor = refreshed ? 'refresh-tail' : 'initial-tail';
      if (after === null) return { items: workRows(1, 100, refreshed ? 25 : 20) as never, nextToken: cursor };
      if (after === cursor) return { items: workRows(101, 1, refreshed ? 25 : 20) as never, nextToken: null };
      throw new Error('must use the cursor returned by this traversal');
    });
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connectList(result);
    expect(result.current.works).toHaveLength(100);
    act(() => result.current.moreWorks());
    await flush();
    expect(result.current.works).toHaveLength(101);
    expect(result.current.nextWorkToken).toBeNull();
    refreshed = true;
    await act(async () => vi.advanceTimersByTimeAsync(11000));
    expect(result.current.works).toHaveLength(101);
    expect(result.current.works[result.current.works.length - 1]?.callNumber).toBe(101);
    expect(result.current.works.every((w) => w.seq === 25)).toBe(true);
    expect(vi.mocked(api.list).mock.calls.slice(-2).map((call) => call[2])).toEqual([null, 'refresh-tail']);
    expect(result.current.nextWorkToken).toBeNull();
    expect(result.current.status).toBe('fresh');
  });
  it('does not publish a refreshed head until the loaded tail has also completed', async () => {
    const api = transport();
    const slow = deferred<Awaited<ReturnType<FieldSharedWorkApi['list']>>>();
    let refreshed = false;
    vi.mocked(api.list).mockImplementation(async (_device, _session, after) => {
      if (after === null) return { items: workRows(1, 100, refreshed ? 25 : 20) as never, nextToken: 'tail' };
      if (after !== 'tail') throw new Error('unexpected cursor');
      return refreshed ? slow.promise : { items: workRows(101, 1) as never, nextToken: null };
    });
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connectList(result);
    act(() => result.current.moreWorks());
    await flush();
    refreshed = true;
    await act(async () => vi.advanceTimersByTimeAsync(11000));
    expect(result.current.works).toHaveLength(101);
    expect(result.current.works.every((w) => w.seq === 20)).toBe(true);
    await act(async () => slow.resolve({ items: workRows(101, 1, 25) as never, nextToken: null }));
    await flush();
    expect(result.current.works).toHaveLength(101);
    expect(result.current.works.every((w) => w.seq === 25)).toBe(true);
  });
  it('a later-page network failure keeps the entire old range marked stale and a retry replaces it atomically', async () => {
    const api = transport();
    let refreshed = false;
    let failTail = true;
    vi.mocked(api.list).mockImplementation(async (_device, _session, after) => {
      if (after === null) return { items: workRows(1, 100, refreshed ? 25 : 20) as never, nextToken: 'tail' };
      if (after !== 'tail') throw new Error('unexpected cursor');
      if (refreshed && failTail) throw new Error('tail offline');
      return { items: workRows(101, 1, refreshed ? 25 : 20) as never, nextToken: null };
    });
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connectList(result);
    act(() => result.current.moreWorks());
    await flush();
    const lastSuccess = result.current.lastSuccessAt;
    refreshed = true;
    await act(async () => vi.advanceTimersByTimeAsync(10000));
    expect(result.current.works).toHaveLength(101);
    expect(result.current.works.every((w) => w.seq === 20)).toBe(true);
    expect(result.current.nextWorkToken).toBeNull();
    expect(result.current.status).toBe('stale');
    expect(result.current.lastSuccessAt).toBe(lastSuccess);
    failTail = false;
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(result.current.works).toHaveLength(101);
    expect(result.current.works.every((w) => w.seq === 25)).toBe(true);
    expect(result.current.status).toBe('fresh');
  });
  it('a fresh range removes deleted entries and stops early when the server returns no next cursor', async () => {
    const api = transport();
    let deleted = false;
    vi.mocked(api.list).mockImplementation(async (_device, _session, after) => {
      if (after === null) return { items: workRows(1, 100, deleted ? 25 : 20) as never, nextToken: deleted ? null : 'tail' };
      if (after !== 'tail') throw new Error('unexpected cursor');
      return { items: workRows(101, 1) as never, nextToken: null };
    });
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connectList(result);
    act(() => result.current.moreWorks());
    await flush();
    expect(result.current.works).toHaveLength(101);
    const before = vi.mocked(api.list).mock.calls.length;
    deleted = true;
    await act(async () => vi.advanceTimersByTimeAsync(11000));
    expect(result.current.works).toHaveLength(100);
    expect(result.current.works.some((w) => w.callNumber === 101)).toBe(false);
    expect(result.current.works.every((w) => w.seq === 25)).toBe(true);
    expect(result.current.nextWorkToken).toBeNull();
    expect(api.list).toHaveBeenCalledTimes(before + 1);
  });
  it('a failed later page cannot request a new snapshot or advance the accepted work watermark', async () => {
    const api = transport();
    let refreshed = false;
    let failTail = true;
    vi.mocked(api.list).mockImplementation(async (_device, _session, after) => {
      if (after === null) return { items: workRows(1, 100, refreshed ? 25 : 20) as never, nextToken: 'tail' };
      if (after !== 'tail') throw new Error('unexpected cursor');
      if (refreshed && failTail) throw new Error('tail offline');
      return { items: workRows(101, 1, refreshed ? 25 : 20) as never, nextToken: null };
    });
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connect(result);
    act(() => result.current.moreWorks());
    await flush();
    await act(async () => vi.advanceTimersByTimeAsync(9000));
    const count = vi.mocked(api.snapshot).mock.calls.length;
    refreshed = true;
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(api.snapshot).toHaveBeenCalledTimes(count);
    expect(result.current.snapshot?.atCursor).toEqual({ epoch: 2, seq: 20 });
    expect(result.current.status).toBe('stale');
    const next = snapshotFixture();
    next.result.atCursor.seq = 25;
    next.result.kernel.result.cursor.seq = 25;
    next.result.kernel.result.state.seq = 25;
    next.result.kernel.result.summary.seq = 25;
    vi.mocked(api.snapshot).mockResolvedValue(decodeFieldSnapshot(next));
    failTail = false;
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(result.current.snapshot?.atCursor).toEqual({ epoch: 2, seq: 25 });
    expect(vi.mocked(api.snapshot).mock.calls[vi.mocked(api.snapshot).mock.calls.length - 1]?.[3]).toEqual({ epoch: 2, seq: 25 });
    expect(result.current.status).toBe('fresh');
  });
  it('403 on a later page clears the old range instead of publishing the authorized first page alone', async () => {
    const api = transport();
    let revoked = false;
    vi.mocked(api.list).mockImplementation(async (_device, _session, after) => {
      if (after === null) return { items: workRows(1, 100) as never, nextToken: 'tail' };
      if (after !== 'tail') throw new Error('unexpected cursor');
      if (revoked) throw { response: { status: 403 } };
      return { items: workRows(101, 1) as never, nextToken: null };
    });
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connectList(result);
    act(() => result.current.moreWorks());
    await flush();
    revoked = true;
    await act(async () => vi.advanceTimersByTimeAsync(11000));
    expect(result.current.status).toBe('denied');
    expect(result.current.works).toEqual([]);
    expect(result.current.nextWorkToken).toBeNull();
    expect(result.current.snapshot).toBeNull();
  });
  it('refreshes only the loaded page depth and fetches the next depth only after More', async () => {
    const api = transport();
    let refreshed = false;
    vi.mocked(api.list).mockImplementation(async (_device, _session, after) => {
      const start = after === null ? 1 : after === 'second' ? 101 : after === 'third' ? 201 : 0;
      if (!start) throw new Error('unrequested fourth page');
      return { items: workRows(start, 100, refreshed ? 25 : 20) as never, nextToken: start === 1 ? 'second' : start === 101 ? 'third' : 'fourth' };
    });
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connectList(result);
    act(() => result.current.moreWorks());
    await flush();
    expect(result.current.works).toHaveLength(200);
    refreshed = true;
    await act(async () => vi.advanceTimersByTimeAsync(11000));
    expect(result.current.works).toHaveLength(200);
    expect(result.current.works.every((w) => w.seq === 25)).toBe(true);
    expect(vi.mocked(api.list).mock.calls.some((call) => call[2] === 'third')).toBe(false);
    act(() => result.current.moreWorks());
    await flush();
    expect(result.current.works).toHaveLength(300);
    expect(result.current.nextWorkToken).toBe('fourth');
    expect(vi.mocked(api.list).mock.calls.some((call) => call[2] === 'fourth')).toBe(false);
  });
  it('an actor change rejects an old in-flight tail and starts the new actor at one-page depth', async () => {
    const api = transport();
    const slow = deferred<Awaited<ReturnType<FieldSharedWorkApi['list']>>>();
    let refreshed = false;
    vi.mocked(api.list).mockImplementation(async (_device, _session, after) => {
      if (after === null) return { items: workRows(1, 100, refreshed ? 25 : 20) as never, nextToken: 'tail' };
      if (after !== 'tail') throw new Error('unexpected cursor');
      return refreshed ? slow.promise : { items: workRows(101, 1) as never, nextToken: null };
    });
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connectList(result);
    act(() => result.current.moreWorks());
    await flush();
    refreshed = true;
    await act(async () => vi.advanceTimersByTimeAsync(10000));
    act(() => useAuthStore.setState({ operatorId: 8, token: 'synthetic-8' }));
    expect(result.current.works).toEqual([]);
    await act(async () => slow.resolve({ items: workRows(101, 1, 25) as never, nextToken: null }));
    await flush();
    expect(result.current.works).toEqual([]);
    await connectList(result);
    expect(result.current.works).toHaveLength(100);
    expect(vi.mocked(api.list).mock.calls[vi.mocked(api.list).mock.calls.length - 1]?.[2]).toBeNull();
  });
  it('repeated More shifts keeps its in-flight page valid and accepts its late response', async () => {
    const api = transport();
    const cursor = { beforeOpenedAt: '2026-10-04T10:00:00+09:00', beforeShiftId: SHIFT };
    vi.mocked(api.shifts).mockResolvedValueOnce({ ...shiftsFixture(), nextCursor: cursor } as never);
    const slow = deferred<Awaited<ReturnType<FieldSharedWorkApi['shifts']>>>();
    vi.mocked(api.shifts).mockImplementationOnce(() => slow.promise);
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await flush();
    act(() => result.current.moreShifts());
    await flush();
    act(() => result.current.moreShifts());
    await flush();
    await act(async () => slow.resolve({
      ...shiftsFixture(),
      items: [{ ...shiftsFixture().items[0], shiftId: WORK }],
      nextCursor: null,
    } as never));
    await flush();
    expect(result.current.shifts.map((s) => s.shiftId)).toEqual([SHIFT, WORK]);
    expect(result.current.status).toBe('idle');
    expect(api.shifts).toHaveBeenCalledTimes(2);
  });
  it('repeated More works accepts the late page and keeps snapshot polling alive', async () => {
    const api = transport();
    vi.mocked(api.list).mockResolvedValue({
      items: [snapshotFixture().result.kernel.result.summary] as never,
      nextToken: 'page-two',
    });
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connect(result);
    const slow = deferred<Awaited<ReturnType<FieldSharedWorkApi['list']>>>();
    vi.mocked(api.list).mockImplementation(async (_device, _session, after) => {
      if (after === null) return { items: [snapshotFixture().result.kernel.result.summary] as never, nextToken: 'page-two' };
      if (after === 'page-two') return slow.promise;
      throw new Error('unexpected cursor');
    });
    act(() => result.current.moreWorks());
    await flush();
    act(() => result.current.moreWorks());
    await flush();
    await act(async () => slow.resolve({
      items: [{ ...snapshotFixture().result.kernel.result.summary, workId: SHIFT }] as never,
      nextToken: null,
    }));
    await flush();
    expect(result.current.works.map((w) => w.workId)).toEqual([WORK, SHIFT]);
    expect(result.current.status).toBe('fresh');
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(api.snapshot).toHaveBeenCalledTimes(3);
  });
  it('batched work switches back to the original target still restart the generation', async () => {
    const api = transport();
    vi.mocked(api.list).mockResolvedValue({
      items: [
        snapshotFixture().result.kernel.result.summary,
        { ...snapshotFixture().result.kernel.result.summary, workId: SHIFT },
      ] as never,
      nextToken: null,
    });
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connect(result);
    act(() => {
      result.current.selectWork(SHIFT);
      result.current.selectWork(WORK);
    });
    await flush();
    expect(result.current.selectedWorkId).toBe(WORK);
    expect(result.current.snapshot?.workId).toBe(WORK);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(api.snapshot).toHaveBeenCalledTimes(3);
  });
  it('clicking the already selected work does not silently stop the poller', async () => {
    const api = transport();
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connect(result);
    act(() => result.current.selectWork(WORK));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(api.snapshot).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('fresh');
  });
  it('uses a newly returned list cursor immediately, without waiting for React state to commit', async () => {
    const api = transport();
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connect(result);
    vi.mocked(api.list).mockResolvedValue({
      items: [{ ...snapshotFixture().result.kernel.result.summary, seq: 25 }] as never,
      nextToken: null,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10000);
    });
    expect(vi.mocked(api.snapshot).mock.calls.slice(-1)[0]?.[3]).toEqual({ epoch: 2, seq: 25 });
    expect(result.current.status).toBe('unavailable');
    expect(result.current.snapshot).toBeNull();
  });
  it('does not register until explicit initialization; unknown null outcome never auto-registers again', async () => {
    const api = transport();
    api.context = vi.fn(async () => {
      throw new Error('network unknown');
    });
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await flush();
    act(() => result.current.selectShift(SHIFT));
    await flush();
    expect(api.context).not.toHaveBeenCalled();
    act(() => result.current.connect());
    await flush();
    expect(result.current.status).toBe('contextUnknown');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60000);
    });
    act(() => result.current.connect());
    await flush();
    expect(api.context).toHaveBeenCalledTimes(1);
    expect(result.current.snapshot).toBeNull();
  });
  it('serializes polling, preserves marked stale data on network failure, pauses hidden and resumes', async () => {
    const api = transport();
    const slow = deferred<FieldSnapshot>();
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connect(result);
    expect(result.current.snapshot?.workId).toBe(WORK);
    vi.mocked(api.snapshot).mockImplementationOnce(() => slow.promise);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(api.snapshot).toHaveBeenCalledTimes(2);
    await act(async () => {
      slow.resolve(decodeFieldSnapshot(snapshotFixture()));
    });
    await flush();
    vi.mocked(api.snapshot).mockRejectedValueOnce(new Error('offline'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.status).toBe('stale');
    expect(result.current.snapshot?.workId).toBe(WORK);
    Object.defineProperty(document, 'hidden', { configurable: true, value: true });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    await flush();
    const count = vi.mocked(api.snapshot).mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(api.snapshot).toHaveBeenCalledTimes(count);
    Object.defineProperty(document, 'hidden', { configurable: true, value: false });
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    await flush();
    expect(result.current.status).toBe('fresh');
  });
  it('clears old actor data synchronously and rejects an old actor late cut even if transport ignores abort', async () => {
    const api = transport();
    const slow = deferred<FieldSnapshot>();
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connect(result);
    vi.mocked(api.snapshot).mockImplementationOnce(() => slow.promise);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.snapshot?.workId).toBe(WORK);
    act(() => useAuthStore.setState({ token: 'synthetic-8', operatorId: 8 }));
    expect(result.current.snapshot).toBeNull();
    await act(async () => {
      slow.resolve(decodeFieldSnapshot(snapshotFixture()));
    });
    await flush();
    expect(result.current.snapshot).toBeNull();
    expect(result.current.works).toEqual([]);
  });
  it('403 revokes and removes the previously visible object, not stale-retaining unauthorized data', async () => {
    const api = transport();
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connect(result);
    vi.mocked(api.snapshot).mockRejectedValueOnce({ response: { status: 403 } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.status).toBe('denied');
    expect(result.current.snapshot).toBeNull();
    expect(result.current.works).toEqual([]);
  });
  it('never reuses a discovery pagination cursor after actor changes', async () => {
    const api = transport();
    vi.mocked(api.shifts).mockResolvedValueOnce({
      ...shiftsFixture(),
      nextCursor: { beforeOpenedAt: '2026-10-04T10:00:00+09:00', beforeShiftId: SHIFT },
    } as never);
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await flush();
    act(() => result.current.moreShifts());
    await flush();
    act(() => useAuthStore.setState({ operatorId: 8, token: 'synthetic-8' }));
    await flush();
    expect(vi.mocked(api.shifts).mock.calls.slice(-1)[0]?.[0]).toBeNull();
  });
  it('resetting an expired list token replaces the page rather than merging the old token scope', async () => {
    const api = transport();
    const other = { ...snapshotFixture().result.kernel.result.summary, workId: SHIFT };
    vi.mocked(api.list).mockResolvedValueOnce({ items: [other] as never, nextToken: 'expired' });
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await flush();
    act(() => result.current.selectShift(SHIFT));
    await flush();
    act(() => result.current.connect());
    await flush();
    vi.mocked(api.list).mockResolvedValueOnce({ items: [other] as never, nextToken: 'expired' });
    vi.mocked(api.list).mockRejectedValueOnce({ response: { status: 400 } });
    act(() => result.current.moreWorks());
    await flush();
    expect(result.current.works.map((w) => w.workId)).toEqual([WORK]);
    expect(vi.mocked(api.list).mock.calls.map((call) => call[2])).toEqual([null, null, 'expired', null]);
  });
  it('retains the accepted minCursor across work switching and does not downgrade a known work', async () => {
    const api = transport();
    const other = { ...snapshotFixture().result.kernel.result.summary, workId: SHIFT };
    vi.mocked(api.list).mockResolvedValue({
      items: [snapshotFixture().result.kernel.result.summary, other] as never,
      nextToken: null,
    });
    const newest = snapshotFixture();
    newest.result.atCursor.seq = 25;
    newest.result.kernel.result.cursor.seq = 25;
    newest.result.kernel.result.state.seq = 25;
    newest.result.kernel.result.summary.seq = 25;
    vi.mocked(api.snapshot).mockResolvedValueOnce(decodeFieldSnapshot(newest));
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connect(result);
    expect(result.current.snapshot?.atCursor.seq).toBe(25);
    const second = snapshotFixture();
    second.result.workId = SHIFT;
    second.result.kernel.result.workId = SHIFT;
    second.result.kernel.result.state.workId = SHIFT;
    second.result.kernel.result.summary.workId = SHIFT;
    vi.mocked(api.snapshot).mockResolvedValueOnce(decodeFieldSnapshot(second));
    act(() => result.current.selectWork(SHIFT));
    await flush();
    act(() => result.current.selectWork(WORK));
    await flush();
    expect(vi.mocked(api.snapshot).mock.calls.slice(-1)[0]?.[3]).toEqual({ epoch: 2, seq: 25 });
    expect(result.current.snapshot).toBeNull();
    expect(result.current.status).toBe('unavailable');
  });
  it('a same-work new epoch replaces all old lines/sources atomically', async () => {
    const api = transport();
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connect(result);
    const next = snapshotFixture();
    next.result.atCursor.epoch = 3;
    next.result.kernel.result.cursor.epoch = 3;
    next.result.kernel.result.state.epoch = 3;
    next.result.kernel.result.summary.epoch = 3;
    Object.assign(next.result.kernel.result.state, {
      lines: {},
      deletedLineIds: ['line A'],
      deletedReadingIds: ['reading A'],
    });
    next.result.kernel.result.leases = [];
    next.result.readingSources = [];
    vi.mocked(api.snapshot).mockResolvedValueOnce(decodeFieldSnapshot(next));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(result.current.snapshot?.atCursor.epoch).toBe(3);
    expect(result.current.snapshot?.readingSources).toEqual([]);
    expect(result.current.snapshot?.kernel.result.state.lines).toEqual({});
  });
  it('network retries stop after five failures and require a user/foreground refresh to restart', async () => {
    const api = transport();
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connect(result);
    vi.mocked(api.snapshot).mockRejectedValue(new Error('offline'));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120000);
    });
    expect(api.snapshot).toHaveBeenCalledTimes(6);
    expect(result.current.status).toBe('stale');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120000);
    });
    expect(api.snapshot).toHaveBeenCalledTimes(6);
  });
  it('rejects a response below the list-provided requested minimum, even on first selection', async () => {
    const api = transport();
    vi.mocked(api.list).mockResolvedValue({
      items: [{ ...snapshotFixture().result.kernel.result.summary, seq: 25 }] as never,
      nextToken: null,
    });
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connect(result);
    expect(result.current.status).toBe('unavailable');
    expect(result.current.snapshot).toBeNull();
  });
  it('switching work immediately clears the old cut and ignores its late response', async () => {
    const api = transport();
    vi.mocked(api.list).mockResolvedValue({
      items: [
        snapshotFixture().result.kernel.result.summary,
        { ...snapshotFixture().result.kernel.result.summary, workId: SHIFT },
      ] as never,
      nextToken: null,
    });
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connect(result);
    const slow = deferred<FieldSnapshot>();
    vi.mocked(api.snapshot).mockImplementationOnce(() => slow.promise);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    const next = snapshotFixture();
    next.result.workId = SHIFT;
    next.result.kernel.result.workId = SHIFT;
    next.result.kernel.result.state.workId = SHIFT;
    next.result.kernel.result.summary.workId = SHIFT;
    vi.mocked(api.snapshot).mockResolvedValueOnce(decodeFieldSnapshot(next));
    act(() => result.current.selectWork(SHIFT));
    expect(result.current.snapshot).toBeNull();
    await act(async () => {
      slow.resolve(decodeFieldSnapshot(snapshotFixture()));
    });
    await flush();
    expect(result.current.snapshot?.workId).toBe(SHIFT);
  });
  it('changing shift never transfers a device key or auto-registers the new shift', async () => {
    const api = transport();
    vi.mocked(api.shifts).mockResolvedValue({
      ...shiftsFixture(),
      items: [...shiftsFixture().items, { ...shiftsFixture().items[0], shiftId: WORK }],
    } as never);
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connect(result);
    act(() => result.current.selectShift(WORK));
    expect(result.current.snapshot).toBeNull();
    await flush();
    expect(result.current.status).toBe('contextRequired');
    expect(api.context).toHaveBeenCalledTimes(2);
    act(() => result.current.connect());
    await flush();
    expect(vi.mocked(api.context).mock.calls.slice(-1)[0]?.[2]).toBeNull();
    expect(result.current.selectedShift?.shiftId).toBe(WORK);
  });
  it('a remount does not turn an unknown initial registration into a second null request', async () => {
    const api = transport();
    api.context = vi.fn(async () => {
      throw new Error('unknown');
    });
    const first = renderHook(() => useFieldSharedWorkViewer(api));
    await flush();
    act(() => first.result.current.selectShift(SHIFT));
    await flush();
    act(() => first.result.current.connect());
    await flush();
    first.unmount();
    const second = renderHook(() => useFieldSharedWorkViewer(api));
    await flush();
    act(() => second.result.current.selectShift(SHIFT));
    await flush();
    act(() => second.result.current.connect());
    await flush();
    expect(second.result.current.status).toBe('contextUnknown');
    expect(api.context).toHaveBeenCalledTimes(1);
  });
});

it('the read-only workbench uses the paired STAFF list profile and still decodes sw-wire/1', async () => {
  const originalAdapter = client.defaults.adapter;
  const requests: unknown[] = [];
  client.defaults.adapter = async (config) => {
    const body = JSON.parse(config.data);
    requests.push(body);
    if (body.wireVersion !== 'field-pc-tab-list/1') throw new Error('400 UNSUPPORTED_PROTOCOL');
    return { data: JSON.stringify({ wireVersion: 'sw-wire/1', kind: 'list',
      result: { items: [snapshotFixture().result.kernel.result.summary], nextToken: null } }),
    status: 200, statusText: 'OK', headers: {}, config };
  };
  try {
    const api = transport();
    api.list = fieldSharedWorkApi.list;
    const { result } = renderHook(() => useFieldSharedWorkViewer(api));
    await connectList(result);
    expect(requests).toEqual([{ wireVersion: 'field-pc-tab-list/1', deviceKey: 'pc_key',
      clientSessionKey: expect.any(String), afterToken: null, limit: 100 }]);
    expect(result.current.works.map((w) => w.workId)).toEqual([WORK]);
  } finally {
    client.defaults.adapter = originalAdapter;
  }
});
