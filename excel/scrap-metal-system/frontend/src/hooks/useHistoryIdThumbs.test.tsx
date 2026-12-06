// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Slip, SlipIdEvidence, SlipIdThumb } from '../types';

const idThumbs = vi.hoisted(() => vi.fn());
vi.mock('../api/slips', () => ({ slipApi: { idThumbs } }));

import { useAuthStore } from '../stores/useAuthStore';
import { __clearHistoryIdThumbCacheForTest, fetchHistoryIdThumbRecord, useHistoryIdThumbs } from './useHistoryIdThumbs';

/**
 * 「証件」列の小図の取り方（規格 §4.10）。
 * 後端は 1 回の取得ごとに閲覧監査を 1 行書くので、<b>余計な往復＝監査の水増し</b>。
 */

function slip(id: number, idEvidence?: SlipIdEvidence): Slip {
  return {
    id, slipNo: 90000 + id, transactionDate: '2026-10-10T09:00:00', customerName: 'x', plateNo: '1',
    region: '', operatorName: '', remarks: '', printedAt: null, ledgerConfirmedAt: null,
    totalNetWeight: 0, totalAmount: 0, taxAmount: 0, status: 'PRINTED', items: [],
    ...(idEvidence ? { idEvidence } : {}),
  };
}

function thumb(slipId: number, extra: Partial<SlipIdThumb> = {}): SlipIdThumb {
  return { slipId, source: 'INTAKE', intakeId: slipId * 10, thumbMime: 'image/jpeg', thumbBase64: `B${slipId}`, sha256: `s${slipId}`, ...extra };
}

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

beforeEach(() => {
  idThumbs.mockReset();
  __clearHistoryIdThumbCacheForTest();
  useAuthStore.setState({ operatorId: 17 });
});
// 前の試験の hook を外す —— 残すと操作員を替えた試験で、前の試験の hook まで引き直して数が狂う
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('頁ごとに 1 回、小図の 3 態だけ', () => {
  it('THIS_SLIP / REUSED / ON_FILE の伝票だけを 1 回で引く（なし・販売・材料なしは引かない）', async () => {
    idThumbs.mockResolvedValue({ data: [thumb(1), thumb(3)] });
    const slips = [slip(1, 'THIS_SLIP'), slip(2, 'NONE'), slip(3, 'ON_FILE'), slip(4), slip(5, 'SALE'), slip(6, 'REUSED')];
    const { result } = renderHook(() => useHistoryIdThumbs(slips));

    // 取得前は骨組み
    expect(result.current.viewFor(slips[0])).toEqual({ status: 'loading' });
    await waitFor(() => expect(result.current.viewFor(slips[0])?.status).toBe('ready'));

    expect(idThumbs).toHaveBeenCalledTimes(1);
    expect(idThumbs.mock.calls[0][0]).toEqual([1, 3, 6]);
    expect(idThumbs.mock.calls[0][1]).toBeInstanceOf(AbortSignal);

    expect(result.current.viewFor(slips[0])).toMatchObject({ status: 'ready', src: 'data:image/jpeg;base64,B1' });
    // 応答に現れなかった（出せる小図が無い）→ 空の枠
    expect(result.current.viewFor(slips[5])).toEqual({ status: 'empty' });
    // 小図を出さない態・材料なしは null（格は小図の枠を持たない）
    expect(result.current.viewFor(slips[1])).toBeNull();
    expect(result.current.viewFor(slips[3])).toBeNull();
    // 拡大用の出どころ
    expect(result.current.recordFor(slips[0])?.intakeId).toBe(10);
  });

  it('小図の態が 1 枚も無い頁は引かない', async () => {
    renderHook(() => useHistoryIdThumbs([slip(1, 'NONE'), slip(2)]));
    await act(async () => {});
    expect(idThumbs).not.toHaveBeenCalled();
  });

  it('🔴 描き直し（新しい配列・同じ中身）では引き直さない', async () => {
    idThumbs.mockResolvedValue({ data: [thumb(1)] });
    const { result, rerender } = renderHook(({ list }) => useHistoryIdThumbs(list), {
      initialProps: { list: [slip(1, 'THIS_SLIP')] },
    });
    await waitFor(() => expect(result.current.viewFor(slip(1, 'THIS_SLIP'))?.status).toBe('ready'));
    rerender({ list: [slip(1, 'THIS_SLIP')] });
    rerender({ list: [slip(1, 'THIS_SLIP')] });
    await act(async () => {});
    expect(idThumbs).toHaveBeenCalledTimes(1);
  });

  it('🔴 同じ頁へ戻っても控えから出す（監査を水増ししない）', async () => {
    idThumbs.mockResolvedValueOnce({ data: [thumb(1)] }).mockResolvedValueOnce({ data: [thumb(2)] });
    const { result, rerender } = renderHook(({ list }) => useHistoryIdThumbs(list), {
      initialProps: { list: [slip(1, 'THIS_SLIP')] },
    });
    await waitFor(() => expect(result.current.viewFor(slip(1, 'THIS_SLIP'))?.status).toBe('ready'));
    rerender({ list: [slip(2, 'THIS_SLIP')] });
    await waitFor(() => expect(result.current.viewFor(slip(2, 'THIS_SLIP'))?.status).toBe('ready'));
    rerender({ list: [slip(1, 'THIS_SLIP')] });
    await act(async () => {});
    expect(idThumbs).toHaveBeenCalledTimes(2);
    expect(result.current.viewFor(slip(1, 'THIS_SLIP'))).toMatchObject({ status: 'ready', src: 'data:image/jpeg;base64,B1' });
  });

  it('同じ伝票でも態が変わったら引き直す（控えの絵を「この取引で読んだ」に出さない）', async () => {
    idThumbs
      .mockResolvedValueOnce({ data: [thumb(1, { source: 'DOCUMENT', thumbBase64: 'OLD' })] })
      .mockResolvedValueOnce({ data: [thumb(1, { thumbBase64: 'NEW' })] });
    const { result, rerender } = renderHook(({ list }) => useHistoryIdThumbs(list), {
      initialProps: { list: [slip(1, 'ON_FILE')] },
    });
    await waitFor(() => expect(result.current.viewFor(slip(1, 'ON_FILE'))?.status).toBe('ready'));
    rerender({ list: [slip(1, 'THIS_SLIP')] });
    expect(result.current.viewFor(slip(1, 'THIS_SLIP'))).toEqual({ status: 'loading' });
    await waitFor(() => expect(result.current.viewFor(slip(1, 'THIS_SLIP'))).toMatchObject({ src: 'data:image/jpeg;base64,NEW' }));
    expect(idThumbs).toHaveBeenCalledTimes(2);
  });
});

describe('頁が変わったら前の取得は捨てる', () => {
  it('🔴 前の頁の取得は取りやめ（abort）、遅れて届いた応答は控えに入れない', async () => {
    const first = deferred<{ data: SlipIdThumb[] }>();
    idThumbs.mockReturnValueOnce(first.promise).mockResolvedValueOnce({ data: [thumb(2)] });
    const { result, rerender } = renderHook(({ list }) => useHistoryIdThumbs(list), {
      initialProps: { list: [slip(1, 'THIS_SLIP')] },
    });
    await act(async () => {});
    const firstSignal = idThumbs.mock.calls[0][1] as AbortSignal;
    expect(firstSignal.aborted).toBe(false);

    rerender({ list: [slip(2, 'THIS_SLIP')] });
    expect(firstSignal.aborted).toBe(true);
    await waitFor(() => expect(result.current.viewFor(slip(2, 'THIS_SLIP'))?.status).toBe('ready'));

    // 前の頁の応答が遅れて届く —— 捨てる
    await act(async () => { first.resolve({ data: [thumb(1)] }); });
    // 1 頁目へ戻ると控えに無いので取り直す（遅れた応答を使っていない証拠）
    idThumbs.mockResolvedValueOnce({ data: [thumb(1, { thumbBase64: 'FRESH' })] });
    rerender({ list: [slip(1, 'THIS_SLIP')] });
    expect(result.current.viewFor(slip(1, 'THIS_SLIP'))).toEqual({ status: 'loading' });
    await waitFor(() => expect(result.current.viewFor(slip(1, 'THIS_SLIP'))).toMatchObject({ src: 'data:image/jpeg;base64,FRESH' }));
    expect(idThumbs).toHaveBeenCalledTimes(3);
  });
});

describe('失敗は黙って空の枠', () => {
  it('取得が失敗したら空の枠。描き直しで自動の再試行はしない', async () => {
    idThumbs.mockRejectedValue(new Error('503'));
    const list = [slip(1, 'THIS_SLIP')];
    const { result, rerender } = renderHook(({ l }) => useHistoryIdThumbs(l), { initialProps: { l: list } });
    await waitFor(() => expect(result.current.viewFor(list[0])).toEqual({ status: 'empty' }));
    rerender({ l: [slip(1, 'THIS_SLIP')] });
    await act(async () => {});
    expect(idThumbs).toHaveBeenCalledTimes(1);
  });

  it('画像でない MIME・base64 の無い行は出さない（空の枠）', async () => {
    idThumbs.mockResolvedValue({ data: [thumb(1, { thumbMime: 'text/html' }), thumb(2, { thumbBase64: undefined })] });
    const list = [slip(1, 'THIS_SLIP'), slip(2, 'THIS_SLIP')];
    const { result } = renderHook(() => useHistoryIdThumbs(list));
    await waitFor(() => expect(result.current.viewFor(list[0])).toEqual({ status: 'empty' }));
    expect(result.current.viewFor(list[1])).toEqual({ status: 'empty' });
  });
});

describe('🔴 控えの持ち主は操作員 —— 人が替わったら控えから出さない', () => {
  it('退出して別の人が同じ頁を開いたら引き直す（THUMB_VIEW にその人が載る）', async () => {
    idThumbs.mockResolvedValue({ data: [thumb(1)] });
    const list = [slip(1, 'THIS_SLIP')];
    const first = renderHook(() => useHistoryIdThumbs(list));
    await waitFor(() => expect(first.result.current.viewFor(list[0])?.status).toBe('ready'));
    first.unmount();

    // 退出は頁を読み直さない（SPA の中の遷移）—— 控えは module に残ったまま、別の人が入る
    act(() => { useAuthStore.setState({ operatorId: 18 }); });
    const second = renderHook(() => useHistoryIdThumbs(list));
    // 前の人の控えから即座に出さない
    expect(second.result.current.viewFor(list[0])).toEqual({ status: 'loading' });
    await waitFor(() => expect(second.result.current.viewFor(list[0])?.status).toBe('ready'));
    expect(idThumbs).toHaveBeenCalledTimes(2);
  });

  it('陽性対照: 同じ人が開き直すなら控えから出す（引き直さない）', async () => {
    idThumbs.mockResolvedValue({ data: [thumb(1)] });
    const list = [slip(1, 'THIS_SLIP')];
    const first = renderHook(() => useHistoryIdThumbs(list));
    await waitFor(() => expect(first.result.current.viewFor(list[0])?.status).toBe('ready'));
    first.unmount();
    const second = renderHook(() => useHistoryIdThumbs(list));
    expect(second.result.current.viewFor(list[0])?.status).toBe('ready');
    await act(async () => {});
    expect(idThumbs).toHaveBeenCalledTimes(1);
  });
});

describe('拡大用の 1 枚取り（fetchHistoryIdThumbRecord）', () => {
  it('その 1 枚だけを引いて控えに入れ、2 回目は引かない。応答に居なければ null', async () => {
    idThumbs.mockResolvedValueOnce({ data: [thumb(1)] }).mockResolvedValueOnce({ data: [] });
    expect((await fetchHistoryIdThumbRecord(slip(1, 'THIS_SLIP')))?.intakeId).toBe(10);
    expect(idThumbs.mock.calls[0][0]).toEqual([1]);
    expect((await fetchHistoryIdThumbRecord(slip(1, 'THIS_SLIP')))?.intakeId).toBe(10);
    expect(idThumbs).toHaveBeenCalledTimes(1);
    expect(await fetchHistoryIdThumbRecord(slip(2, 'ON_FILE'))).toBeNull();
    // 小図の態でない伝票は引かない
    expect(await fetchHistoryIdThumbRecord(slip(3, 'NONE'))).toBeNull();
    expect(idThumbs).toHaveBeenCalledTimes(2);
  });
});
