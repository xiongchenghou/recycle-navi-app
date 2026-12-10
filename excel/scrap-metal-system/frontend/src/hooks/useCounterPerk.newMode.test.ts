// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  fetchPerkTray: vi.fn(),
  sendPerkChoice: vi.fn(),
}));
vi.mock('../api/counterPerks', () => api);

import { useCounterPerk } from './useCounterPerk';
import { resetPerkNewVideoForTest } from '../utils/counterPerkNewVideo';

/** 新版の配線（A 審査 #57 N1・N2）: 後台の表示が新版・関のとき、旧版の盆と帯が動かないこと */
const purchase = (total: string) =>
  JSON.stringify({ items: [{ name: '銅', amount: total }], total, summary: { slipType: 'PURCHASE', taxRate: '10' } });
const TRAY = { items: [{ id: 7, nameJa: '緑茶', drink: true }, { id: 8, nameJa: '麦茶', drink: true }], allDrink: true,
  openVideo: 'B' as const, specialMinYen: 100_000 };

async function render(displayMode: 'NEW' | 'CLASSIC' | 'OFF', total = '¥120,000') {
  api.fetchPerkTray.mockResolvedValue({ ...TRAY, displayMode });
  const hook = renderHook(() => useCounterPerk('s1', purchase(total), false, true));
  await act(async () => { await Promise.resolve(); });
  return hook;
}

beforeEach(() => { api.sendPerkChoice.mockResolvedValue(undefined); vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(1_000_000); });
afterEach(() => { vi.useRealTimers(); vi.clearAllMocks(); });

describe('🔴 新版・関では旧版の盆が開かない（N1）', () => {
  it('旧版（既定）: 10 万円以上は旧版の盆が開く・新版は出ない', async () => {
    const hook = await render('CLASSIC');
    expect(hook.result.current.view?.flow.phase).toBe('open');
    expect(hook.result.current.newView).toBeNull();
    expect(hook.result.current.holdsBand).toBe(true);
  });

  it('新版: 旧版の盆は開かず、新版の全面だけ・帯の場所は持つ', async () => {
    const hook = await render('NEW');
    expect(hook.result.current.view).toBeNull();
    expect(hook.result.current.newView).not.toBeNull();
    expect(hook.result.current.holdsBand).toBe(true);
  });

  it('関: 盆も新版も出さず、飲み物の帯の場所も持たない（ふだんの飲み物の帯へ）', async () => {
    const hook = await render('OFF');
    expect(hook.result.current.view).toBeNull();
    expect(hook.result.current.newView).toBeNull();
    expect(hook.result.current.holdsBand).toBe(false);
  });
});

describe('🔴 関（OFF）は金額に関わらず飲み物の帯の場所を持たない（降段が唯一の守り・A 審査 #60）', () => {
  it.each(['¥100,000', '¥120,000', '¥1,000,000', '¥50,000'])('関・%s: 盆も札も出さず、帯の場所も持たない', async (total) => {
    const hook = await render('OFF', total);
    expect(hook.result.current.view).toBeNull();
    expect(hook.result.current.cue).toBeNull();
    expect(hook.result.current.holdsBand).toBe(false);
  });
  it('対照: 同じ金額でも旧版は持つ（試験が金額で空振りしていない）', async () => {
    expect((await render('CLASSIC', '¥100,000')).result.current.holdsBand).toBe(true);
  });
});

describe('🔴 新版は 2 分だれも触らなければ閉じる（N2・大王 2026-12-10）', () => {
  it('出た時から 2 分・触ると数え直す・選ぶ前に閉じれば「未選択」、選んだ後は何も送らない', async () => {
    const hook = await render('NEW');
    expect(api.sendPerkChoice).toHaveBeenCalledWith('s1', null);
    expect(hook.result.current.newView?.idleDeadline).toBe(1_000_000 + 120_000);
    expect(hook.result.current.newView?.idleChoice).toBe('UNCHOSEN');
    vi.setSystemTime(1_050_000);
    act(() => { hook.result.current.newView?.onTouch(); });
    expect(hook.result.current.newView?.idleDeadline).toBe(1_050_000 + 120_000);
    act(() => { hook.result.current.newView?.onChoose('DECLINED'); });
    expect(hook.result.current.newView?.idleChoice).toBeNull();
  });

  it('🔴 確認し直して同じ受付の画面が出直したら、2 分はその時から（「まだ」は 1 回だけ）', async () => {
    api.fetchPerkTray.mockResolvedValue({ ...TRAY, displayMode: 'NEW' });
    const hook = renderHook(({ awaiting }) => useCounterPerk('s1', purchase('¥120,000'), false, awaiting), { initialProps: { awaiting: true } });
    await act(async () => { await Promise.resolve(); });
    expect(hook.result.current.newView?.idleDeadline).toBe(1_000_000 + 120_000);
    hook.rerender({ awaiting: false });
    vi.setSystemTime(1_300_000);
    hook.rerender({ awaiting: true });
    expect(hook.result.current.newView?.idleDeadline).toBe(1_300_000 + 120_000);
    expect(api.sendPerkChoice.mock.calls.filter((c) => c[1] === null)).toHaveLength(1);
  });
});

describe('🔴 案内の声の許し（iOS）は「確定する」を押したその場で取る', () => {
  async function pressBeforeConfirm(displayMode: 'NEW' | 'CLASSIC' | 'OFF', total = '¥120,000') {
    resetPerkNewVideoForTest();
    const play = vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined);
    api.fetchPerkTray.mockResolvedValue({ ...TRAY, displayMode });
    const hook = renderHook(() => useCounterPerk('s1', purchase(total), false, false));
    await act(async () => { await Promise.resolve(); });
    expect(play, '押す前は動かさない').not.toHaveBeenCalled();
    const button = document.body.appendChild(document.createElement('button'));
    button.addEventListener('click', (e) => e.stopPropagation());
    button.click();
    const inGesture = play.mock.calls.length;   // click() は同期: ここまでに呼ばれていれば手勢の中
    await act(async () => { await Promise.resolve(); });
    button.click();
    const total2 = play.mock.calls.length;
    button.remove();
    hook.unmount();
    vi.restoreAllMocks();
    return [inGesture, total2];
  }
  it('新版が出る客: 最初の一押しで 1 回だけ', async () => {
    expect(await pressBeforeConfirm('NEW')).toEqual([1, 1]);
  });
  it.each([['CLASSIC', '¥120,000'], ['OFF', '¥120,000'], ['NEW', '¥20,000']] as const)('%s・%s（新版が出ない客）: 動画に触らない', async (mode, total) => {
    expect(await pressBeforeConfirm(mode, total)).toEqual([0, 0]);
  });
});
