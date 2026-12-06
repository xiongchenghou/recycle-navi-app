// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERK_SPECIAL_OPEN_MS, PERK_SPECIAL_PICK_TIMEOUT_MS } from '../utils/counterPerk';

const api = vi.hoisted(() => ({
  fetchPerkTray: vi.fn(),
  sendPerkChoice: vi.fn(),
}));
vi.mock('../api/counterPerks', () => api);

import { useCounterPerk } from './useCounterPerk';

/** 盆で 10 秒選ばれなければ、時間切れを自分の受付へ 1 回だけ写す（PC の札が「時間切れ」になる・#1110 A 審査 NO-TIMEOUT-SEND） */
const SPECIAL = JSON.stringify({ items: [{ name: '銅', amount: '¥160,000' }], total: '¥160,000', summary: { slipType: 'PURCHASE', taxRate: '10' } });
const TRAY = { items: [{ id: 7, nameJa: '緑茶', drink: true }], allDrink: true, openVideo: 'B' };

beforeEach(() => {
  vi.useFakeTimers();
  api.fetchPerkTray.mockResolvedValue(TRAY);
  api.sendPerkChoice.mockResolvedValue(undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

async function openToPick() {
  const hook = renderHook(() => useCounterPerk('s1', SPECIAL, false, true));
  await act(async () => { await Promise.resolve(); });
  expect(hook.result.current.view?.flow.phase).toBe('open');
  await act(async () => { vi.advanceTimersByTime(PERK_SPECIAL_OPEN_MS + 50); });
  expect(hook.result.current.view?.flow.phase).toBe('pick');
  return hook;
}

describe('盆の 10 秒', () => {
  it('🔴 10 秒たって選ばれなければ、時間切れ（null）を 1 回だけ送り、帯へ', async () => {
    const hook = await openToPick();
    await act(async () => { vi.advanceTimersByTime(PERK_SPECIAL_PICK_TIMEOUT_MS - 1_000); });
    expect(api.sendPerkChoice).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1_100); });
    expect(hook.result.current.view?.flow.phase).toBe('band');
    expect(hook.result.current.view?.flow.timedOut).toBe(true);
    expect(api.sendPerkChoice).toHaveBeenCalledTimes(1);
    expect(api.sendPerkChoice).toHaveBeenCalledWith('s1', null);
    // 帯のまま時間が過ぎても送り直さない
    await act(async () => { vi.advanceTimersByTime(PERK_SPECIAL_PICK_TIMEOUT_MS * 2); });
    expect(api.sendPerkChoice).toHaveBeenCalledTimes(1);
    // 時間切れの帯を押して盆へ戻り、また 10 秒過ぎても、同じ受付では 2 度目を送らない
    act(() => { hook.result.current.view?.onReopen(); });
    expect(hook.result.current.view?.flow.phase).toBe('pick');
    await act(async () => { vi.advanceTimersByTime(PERK_SPECIAL_PICK_TIMEOUT_MS + 100); });
    expect(hook.result.current.view?.flow.phase).toBe('band');
    expect(api.sendPerkChoice).toHaveBeenCalledTimes(1);
  });

  it('🔴 大きくの頁で「明細に戻る」: すぐ帯へ・選びは 1 回だけ送る・声は出し直さない', async () => {
    const hook = await openToPick();
    act(() => { hook.result.current.view?.onChoose(7); });
    expect(hook.result.current.view?.flow.phase).toBe('confirm');
    expect(hook.result.current.cue).not.toBeNull();
    act(() => { hook.result.current.view?.onBack(); });
    expect(hook.result.current.view?.flow.phase).toBe('band');
    expect(hook.result.current.view?.flow.choice).toBe(7);
    expect(hook.result.current.cue).toBeNull();
    await act(async () => { vi.advanceTimersByTime(PERK_SPECIAL_PICK_TIMEOUT_MS * 2); });
    expect(hook.result.current.view?.flow.phase).toBe('band');
    expect(api.sendPerkChoice).toHaveBeenCalledTimes(1);
    expect(api.sendPerkChoice).toHaveBeenCalledWith('s1', 7);
  });

  it('陽性対照: 時間切れの前に選べば、その選びだけを送り、時間切れは送らない', async () => {
    const hook = await openToPick();
    act(() => { hook.result.current.view?.onChoose('OMAKASE'); });
    await act(async () => { vi.advanceTimersByTime(PERK_SPECIAL_PICK_TIMEOUT_MS * 2); });
    expect(api.sendPerkChoice).toHaveBeenCalledTimes(1);
    expect(api.sendPerkChoice).toHaveBeenCalledWith('s1', 'OMAKASE');
  });
});

/** V226・大王 11-23「要让我能自己设置跳转时间」: 盆の長さは後台の秒数（盆と一緒に届く） */
describe('盆の秒数は後台で決める', () => {
  it('🔴 30 秒にしてあれば、10 秒では帯へ行かず、30 秒で時間切れ', async () => {
    api.fetchPerkTray.mockResolvedValue({ ...TRAY, pickTimeoutSec: 30 });
    const hook = await openToPick();
    await act(async () => { vi.advanceTimersByTime(29_000); });
    expect(hook.result.current.view?.flow.phase).toBe('pick');
    expect(api.sendPerkChoice).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(1_100); });
    expect(hook.result.current.view?.flow.phase).toBe('band');
    expect(api.sendPerkChoice).toHaveBeenCalledWith('s1', null);
  });

  it('🔴 看板娘でも後台の秒数（開場の見せ方で盆の長さは変わらない）', async () => {
    api.fetchPerkTray.mockResolvedValue({ ...TRAY, openVideo: 'K', pickTimeoutSec: 20 });
    const hook = renderHook(() => useCounterPerk('s1', SPECIAL, false, true));
    await act(async () => { await Promise.resolve(); });
    expect(hook.result.current.view?.kanban).toBe(true);
    act(() => { hook.result.current.view?.onOpenDone?.(); });
    expect(hook.result.current.view?.flow.phase).toBe('pick');
    await act(async () => { vi.advanceTimersByTime(19_000); });
    expect(hook.result.current.view?.flow.phase).toBe('pick');
    await act(async () => { vi.advanceTimersByTime(1_100); });
    expect(hook.result.current.view?.flow.phase).toBe('band');
  });

  it('古い後端（秒数が無い）・変な値は 10 秒', async () => {
    api.fetchPerkTray.mockResolvedValue({ ...TRAY, pickTimeoutSec: 0 });
    const hook = await openToPick();
    await act(async () => { vi.advanceTimersByTime(PERK_SPECIAL_PICK_TIMEOUT_MS + 100); });
    expect(hook.result.current.view?.flow.phase).toBe('band');
  });
});
