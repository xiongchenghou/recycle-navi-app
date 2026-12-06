// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  fetchPerkTray: vi.fn(),
  sendPerkChoice: vi.fn(),
}));
vi.mock('../api/counterPerks', () => api);

import { useCounterPerk } from './useCounterPerk';

/** 特典の下限は後台の値で、盆と一緒に来る（V185・大王 2026-10-28「做成后台可调」・10 万円） */
const purchase = (total: string) =>
  JSON.stringify({ items: [{ name: '銅', amount: total }], total, summary: { slipType: 'PURCHASE', taxRate: '10' } });
const TRAY = { items: [{ id: 7, nameJa: '緑茶', drink: true }], allDrink: true, openVideo: 'B' as const };

async function render(total: string) {
  const hook = renderHook(() => useCounterPerk('s1', purchase(total), false, true));
  await act(async () => { await Promise.resolve(); });
  return hook;
}

beforeEach(() => { api.sendPerkChoice.mockResolvedValue(undefined); });
afterEach(() => { vi.clearAllMocks(); });

describe('🔴 特典の下限（後台の値）', () => {
  it('下限 10 万: ¥99,999 は特典を出さず、帯も持たない（ふだんの飲み物の帯へ）', async () => {
    api.fetchPerkTray.mockResolvedValue({ ...TRAY, specialMinYen: 100_000 });
    const hook = await render('¥99,999');
    expect(api.fetchPerkTray).toHaveBeenCalledTimes(1);
    expect(hook.result.current.view).toBeNull();
    expect(hook.result.current.holdsBand).toBe(false);
    // 飲み物の大枠へ同じ下限を渡す（間の客に何も出ない空きを作らない）
    expect(hook.result.current.specialMinYen).toBe(100_000);
  });

  it('下限 10 万: ¥100,000 ちょうどは特典を出す', async () => {
    api.fetchPerkTray.mockResolvedValue({ ...TRAY, specialMinYen: 100_000 });
    const hook = await render('¥100,000');
    expect(hook.result.current.view?.flow.phase).toBe('open');
    expect(hook.result.current.holdsBand).toBe(true);
  });

  it('下限を 3 万へ下げれば ¥40,000 も特典（盆は飲み物の段から先に取っている）', async () => {
    api.fetchPerkTray.mockResolvedValue({ ...TRAY, specialMinYen: 30_000 });
    const hook = await render('¥40,000');
    expect(hook.result.current.view?.flow.phase).toBe('open');
  });

  it('🔴 盆が取れない → 10 万円で判断し、¥120,000 でも飲み物の帯へ退く（何も出さない、にはしない）', async () => {
    api.fetchPerkTray.mockRejectedValue(new Error('offline'));
    const hook = await render('¥120,000');
    expect(hook.result.current.view).toBeNull();
    expect(hook.result.current.holdsBand).toBe(false);
    expect(hook.result.current.specialMinYen).toBe(100_000);
  });

  it('古い後端（specialMinYen が無い）→ 10 万円: ¥60,000 はふだん・¥100,000 は特典（大王 10-28 晚）', async () => {
    api.fetchPerkTray.mockResolvedValue(TRAY);
    const mid = await render('¥60,000');
    expect(mid.result.current.view).toBeNull();
    expect(mid.result.current.specialMinYen).toBe(100_000);
    const big = await render('¥100,000');
    expect(big.result.current.view?.flow.phase).toBe('open');
  });

  it('盆を取り終えるまでは帯を持って待つ（飲み物の帯を先に出して差し替えない）・5,000 円未満は盆を取らない', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    api.fetchPerkTray.mockReturnValue(new Promise((r) => { resolve = r; }));
    const hook = renderHook(() => useCounterPerk('s1', purchase('¥8,000'), false, true));
    expect(hook.result.current.holdsBand).toBe(true);
    await act(async () => { resolve({ ...TRAY, specialMinYen: 100_000 }); await Promise.resolve(); });
    expect(hook.result.current.holdsBand).toBe(false);

    api.fetchPerkTray.mockClear();
    const small = renderHook(() => useCounterPerk('s2', purchase('¥4,999'), false, true));
    await act(async () => { await Promise.resolve(); });
    expect(api.fetchPerkTray).not.toHaveBeenCalled();
    expect(small.result.current.holdsBand).toBe(false);
  });
});
