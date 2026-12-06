// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useFieldShiftControl, shiftErrorKind } from './useFieldShiftControl';
import { FieldShiftHttpError, type FieldShiftApi } from '../api/fieldShifts';
import type { FieldShift } from '../utils/fieldSharedWorkSnapshot';

const ID = '11111111-1111-4111-8111-111111111111';
const shift = (): FieldShift => ({ shiftId: ID, mode: 'LIVE', shiftState: 'OPEN', openedAt: '2026-10-06T09:00:00+09:00', closedAt: null });
function api(over: Partial<FieldShiftApi> = {}): FieldShiftApi {
  return {
    list: vi.fn(async () => []),
    open: vi.fn(async (mode) => ({ shiftId: ID, mode, code: '123456' })),
    close: vi.fn(async () => {}),
    ...over,
  };
}

describe('useFieldShiftControl', () => {
  it('同じ tick に open を 2 回呼んでも API は 1 回だけ（描画を待たない二重呼び出しを弾く）', async () => {
    const a = api();
    const { result } = renderHook(() => useFieldShiftControl(a));
    await waitFor(() => expect(result.current.busy).toBeNull());
    await act(async () => {
      void result.current.open('LIVE');
      void result.current.open('LIVE');
    });
    expect(a.open).toHaveBeenCalledTimes(1);
  });

  it('遅れて届いた古い一覧は、後から始めた読み込みの結果を上書きしない', async () => {
    let releaseOld!: (v: FieldShift[]) => void;
    const list = vi.fn<FieldShiftApi['list']>();
    list.mockImplementationOnce(() => new Promise((resolve) => { releaseOld = resolve; })); // 初回（遅い・空）
    list.mockResolvedValueOnce([shift()]); // 再読み込み（速い・1 件）
    const stable = api({ list }); // 参照が毎回変わると読み込みが無限に走るので固定する
    const { result } = renderHook(() => useFieldShiftControl(stable));
    await act(async () => { await result.current.refresh(); });
    expect(result.current.shifts).toHaveLength(1);
    await act(async () => { releaseOld([]); });
    expect(result.current.shifts).toHaveLength(1); // 古い「空」で巻き戻らない
  });

  it('画面を離れた後に届いた応答は捨てる（外へ通知する onChanged を呼ばない）', async () => {
    let release!: (v: { shiftId: string; mode: 'LIVE'; code: string }) => void;
    const open = vi.fn<FieldShiftApi['open']>(() => new Promise((resolve) => { release = resolve as never; }));
    const stable = api({ open });
    const onChanged = vi.fn();
    const { result, unmount } = renderHook(() => useFieldShiftControl(stable, onChanged));
    await waitFor(() => expect(result.current.busy).toBeNull());
    await act(async () => { void result.current.open('LIVE'); });
    unmount();
    await act(async () => { release({ shiftId: ID, mode: 'LIVE', code: '123456' }); });
    expect(onChanged).not.toHaveBeenCalled();
    expect(stable.list).toHaveBeenCalledTimes(1); // 離れた後に一覧を読み直しにも行かない
  });

  it('開く成功後の読み直しの最中に離れても、外へ通知しない（生存の確認）', async () => {
    let releaseList!: (v: FieldShift[]) => void;
    const list = vi.fn<FieldShiftApi['list']>();
    list.mockResolvedValueOnce([]); // 初回
    list.mockImplementationOnce(() => new Promise((resolve) => { releaseList = resolve; })); // 開く後の読み直し（遅い）
    const stable = api({ list });
    const onChanged = vi.fn();
    const { result, unmount } = renderHook(() => useFieldShiftControl(stable, onChanged));
    await waitFor(() => expect(result.current.busy).toBeNull());
    await act(async () => { void result.current.open('LIVE'); });
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    unmount();
    await act(async () => { releaseList([shift()]); });
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('開く／閉じるの成功で onChanged を 1 回だけ呼び、失敗では呼ばない', async () => {
    const onChanged = vi.fn();
    const a = api({ list: vi.fn(async () => [shift()]) });
    const { result } = renderHook(() => useFieldShiftControl(a, onChanged));
    await waitFor(() => expect(result.current.busy).toBeNull());
    await act(async () => { await result.current.open('LIVE'); });
    expect(onChanged).toHaveBeenCalledTimes(1);
    await act(async () => { await result.current.close(ID); });
    expect(onChanged).toHaveBeenCalledTimes(2);
    (a.open as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new FieldShiftHttpError(503));
    await act(async () => { await result.current.open('LIVE'); });
    (a.close as ReturnType<typeof vi.fn>).mockRejectedValueOnce(new FieldShiftHttpError(500));
    await act(async () => { await result.current.close(ID); });
    expect(onChanged).toHaveBeenCalledTimes(2);
    expect(result.current.error).toBe('generic');
  });

  it('処理中は別の操作を受け付けない（開く中の閉じる・閉じる中の開く・閉じる二重）', async () => {
    let releaseClose!: () => void;
    let releaseOpen!: (v: { shiftId: string; mode: 'LIVE'; code: string }) => void;
    const a = api({
      list: vi.fn(async () => [shift()]),
      close: vi.fn(() => new Promise<void>((resolve) => { releaseClose = resolve; })),
      open: vi.fn(() => new Promise<{ shiftId: string; mode: 'LIVE'; code: string }>((resolve) => { releaseOpen = resolve; })),
    });
    const { result } = renderHook(() => useFieldShiftControl(a));
    await waitFor(() => expect(result.current.busy).toBeNull());
    await act(async () => {
      void result.current.close(ID);
      void result.current.close(ID);
      void result.current.open('LIVE');
    });
    expect(a.close).toHaveBeenCalledTimes(1); // 二重を弾く
    expect(a.open).not.toHaveBeenCalled(); // 閉じる中の開くを弾く
    await act(async () => { releaseClose(); });
    await waitFor(() => expect(result.current.busy).toBeNull());
    await act(async () => { void result.current.open('LIVE'); });
    await act(async () => { void result.current.close(ID); });
    expect(a.close).toHaveBeenCalledTimes(1); // 開く中の閉じるを弾く
    await act(async () => { releaseOpen({ shiftId: ID, mode: 'LIVE', code: '123456' }); });
  });

  it('一覧の読み込みが失敗しても、既に持っている一覧は消さず、エラーの種類だけが付く', async () => {
    const list = vi.fn<FieldShiftApi['list']>();
    list.mockResolvedValueOnce([shift()]);
    list.mockRejectedValueOnce(new FieldShiftHttpError(503));
    const stable = api({ list });
    const { result } = renderHook(() => useFieldShiftControl(stable));
    await waitFor(() => expect(result.current.shifts).toHaveLength(1));
    await act(async () => { await result.current.refresh(); });
    expect(result.current.error).toBe('unavailable');
    expect(result.current.shifts).toHaveLength(1);
    expect(result.current.busy).toBeNull();
  });

  it('閉じる成功後の読み直しの最中に離れても、外へ通知しない（閉じる経路の生存確認）', async () => {
    let releaseList!: (v: FieldShift[]) => void;
    const list = vi.fn<FieldShiftApi['list']>();
    list.mockResolvedValueOnce([shift()]); // 初回
    list.mockImplementationOnce(() => new Promise((resolve) => { releaseList = resolve; })); // 閉じる後の読み直し（遅い）
    const stable = api({ list });
    const onChanged = vi.fn();
    const { result, unmount } = renderHook(() => useFieldShiftControl(stable, onChanged));
    await waitFor(() => expect(result.current.shifts).toHaveLength(1));
    await act(async () => { void result.current.close(ID); });
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
    unmount();
    await act(async () => { releaseList([]); });
    expect(onChanged).not.toHaveBeenCalled();
  });

  it('開く成功の後に一覧の読み直しだけ失敗したら、コードは残し、エラーは「発行できません」でなく refreshFailed', async () => {
    const list = vi.fn<FieldShiftApi['list']>();
    list.mockResolvedValueOnce([]);
    list.mockRejectedValueOnce(new FieldShiftHttpError(503));
    const stable = api({ list });
    const { result } = renderHook(() => useFieldShiftControl(stable));
    await waitFor(() => expect(result.current.busy).toBeNull());
    await act(async () => { await result.current.open('LIVE'); });
    expect(result.current.code).toMatchObject({ code: '123456' });
    expect(result.current.error).toBe('refreshFailed');
  });

  it('読み直しが 404（機能が閉じた）・403 のときは、開く直後でも従来の種類のまま', async () => {
    const list = vi.fn<FieldShiftApi['list']>();
    list.mockResolvedValueOnce([]);
    list.mockRejectedValueOnce(new FieldShiftHttpError(404));
    const stable = api({ list });
    const { result } = renderHook(() => useFieldShiftControl(stable));
    await waitFor(() => expect(result.current.busy).toBeNull());
    await act(async () => { await result.current.open('LIVE'); });
    expect(result.current.error).toBe('disabled');
  });

  it('HTTP 状態を表示用の種類へ分ける', () => {
    expect(shiftErrorKind(new FieldShiftHttpError(401))).toBe('forbidden');
    expect(shiftErrorKind(new FieldShiftHttpError(403))).toBe('forbidden');
    // 一覧・開くの 404 は外場機能が閉じている状態、閉じる操作の 404 だけが「既に閉じている／他人の」
    expect(shiftErrorKind(new FieldShiftHttpError(404))).toBe('disabled');
    expect(shiftErrorKind(new FieldShiftHttpError(404), true)).toBe('notFound');
    expect(shiftErrorKind(new FieldShiftHttpError(503))).toBe('unavailable');
    expect(shiftErrorKind(new FieldShiftHttpError(500))).toBe('generic');
    expect(shiftErrorKind(new Error('x'))).toBe('generic');
  });
});
