// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { emptySlipFormItem } from '../types';
import type { SlipTabState } from '../types';

const api = { pending: vi.fn(), state: vi.fn(), create: vi.fn(), update: vi.fn(), take: vi.fn(), remove: vi.fn() };
vi.mock('../api/slipDrafts', () => ({ slipDraftApi: new Proxy({}, { get: (_t, k: string) => (api as Record<string, unknown>)[k] }) }));

import { useSlipTabStore } from '../stores/useSlipTabStore';
import { usePendingWeighStore } from '../stores/usePendingWeighStore';
import { useSecondWeighSync } from './useSecondWeighSync';

/**
 * A 審査 #1088 ②: PC B が続けて入れて伝票にした後、PC A の古い待ちのタブは全員の一覧から行が消えるだけ。
 * 一覧に行が無い待ちのタブはサーバーへ問い合わせ、無ければ読み取り専用にする（1 回目を二度刷らせない）。
 */
const items = Array.from({ length: 7 }, () => emptySlipFormItem());
items[0] = { ...items[0], productName: '鉄', amount: '4200', weighRound: 1 };
const waitTab = { id: 't1', plateNo: '1234', customerName: '', remarks: '', items, savedSlipId: null, serverDraftId: 50,
  serverDraftVersion: 1, holderToken: 'me', weighRound: 2, pendingWait: { round: 2, at: 'x' }, isDirty: false,
  pendingPlateRegion: '', pendingPlateClass: '', pendingPlateKana: '', totalAmount: 4200 } as unknown as SlipTabState;

beforeEach(() => {
  Object.values(api).forEach(f => f.mockReset());
  api.pending.mockResolvedValue({ data: [] });
  useSlipTabStore.setState({ tabs: [waitTab], tabOrder: ['t1'], activeTabId: 't1' });
  usePendingWeighStore.setState({ rows: [], loaded: false });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('一覧から消えた待ちのタブ', () => {
  it('行が無ければ読み取り専用（別の PC で伝票になった）', async () => {
    api.state.mockResolvedValue({ data: { state: 'GONE' } });
    renderHook(() => useSecondWeighSync());
    await waitFor(() => expect(useSlipTabStore.getState().tabs[0].draftMoved).toEqual({ gone: true }));
    expect(api.state).toHaveBeenCalledWith(50);
  });

  it('一覧を取る前・一覧に行があるときは問い合わせない', async () => {
    api.pending.mockResolvedValue({ data: [{ id: 50, pendingRound: 2, holderToken: 'me' }] });
    renderHook(() => useSecondWeighSync());
    await waitFor(() => expect(usePendingWeighStore.getState().loaded).toBe(true));
    expect(api.state).not.toHaveBeenCalled();
    expect(useSlipTabStore.getState().tabs[0].draftMoved).toBeUndefined();
  });

  it('🔴 問い合わせが落ちても、30 秒ごとの取り直しで同じ一覧なら問い合わせ直す（一覧の参照を保つようにした後も）', async () => {
    // 30 秒の輪詢の callback だけを捕まえて手で回す（偽の時計は waitFor の輪詢まで止めるので使わない）
    const realSetInterval = globalThis.setInterval;
    let poll: (() => void) | null = null;
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === 30_000) { poll = fn; return 0 as unknown as ReturnType<typeof setInterval>; }
      return realSetInterval(fn, ms);
    }) as typeof setInterval);
    api.state.mockRejectedValueOnce(new Error('network'));
    renderHook(() => useSecondWeighSync());
    await waitFor(() => expect(api.state).toHaveBeenCalledTimes(1));
    expect(poll, '30 秒の輪詢が張られている').not.toBeNull();
    api.state.mockResolvedValue({ data: { state: 'GONE' } });
    await act(async () => { poll!(); });
    await waitFor(() => expect(api.state).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(useSlipTabStore.getState().tabs[0].draftMoved).toEqual({ gone: true }));
  });
});

describe('🔴 取り直しが答え待ちの間は次を積まない（UX-029）', () => {
  it('一覧の取り直しが返らないまま 30 秒が何度来ても、返った後の問い合わせ直しは 1 回だけ', async () => {
    const realSetInterval = globalThis.setInterval;
    let poll: (() => void) | null = null;
    vi.spyOn(globalThis, 'setInterval').mockImplementation(((fn: () => void, ms?: number) => {
      if (ms === 30_000) { poll = fn; return 0 as unknown as ReturnType<typeof setInterval>; }
      return realSetInterval(fn, ms);
    }) as typeof setInterval);
    api.state.mockRejectedValueOnce(new Error('network'));   // 一覧から消えた待ち・最初の問い合わせは落ちた
    renderHook(() => useSecondWeighSync());
    await waitFor(() => expect(api.state).toHaveBeenCalledTimes(1));
    let release: (v: unknown) => void = () => {};
    api.pending.mockImplementation(() => new Promise(r => { release = r; }));   // 夜中：入り直し待ちで止まる
    api.state.mockResolvedValue({ data: { state: 'GONE' } });
    await act(async () => { for (let i = 0; i < 20; i++) poll!(); });
    await act(async () => { release({ data: [] }); });
    await waitFor(() => expect(useSlipTabStore.getState().tabs[0].draftMoved).toEqual({ gone: true }));
    expect(api.state).toHaveBeenCalledTimes(2);
  });
});
