import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 開単頁の配置（元⇄新）の保存（大王 2026-11-18 問答卡「跟着操作员走」）。
 * ① 保存先は後端 `/ui-prefs/orderPage.layout`（後端の白名单 UiPrefsService.ALLOWED_KEYS と同じ鍵）
 * ② 端末の写しは人ごと `order-layout:<operatorId>`（最初の描画を同期で決める・裁定 111）
 * ③ 後端の古い答えが、取りに行っている間に押した利用者の選択を上書きしない
 */
const api = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock('../api/uiPrefs', () => ({ uiPrefsApi: api }));

const saved = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => saved.get(k) ?? null,
  setItem: (k: string, v: string) => { saved.set(k, v); },
  removeItem: (k: string) => { saved.delete(k); },
});

const { useOrderLayoutStore, syncOrderLayoutOperator } = await import('./useOrderLayoutStore');

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
const flush = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

beforeEach(() => {
  vi.useFakeTimers();
  saved.clear();
  api.get.mockReset().mockResolvedValue(null);
  api.put.mockReset().mockResolvedValue({ data: { updatedAt: '' } });
  syncOrderLayoutOperator(null);
});
afterEach(() => { vi.useRealTimers(); });

describe('useOrderLayoutStore', () => {
  it('切り替えは後端の orderPage.layout へ、少し待って 1 回だけ保存する', async () => {
    syncOrderLayoutOperator(7);
    await flush();
    useOrderLayoutStore.getState().toggle();
    useOrderLayoutStore.getState().toggle();
    useOrderLayoutStore.getState().toggle();
    expect(api.put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);
    expect(api.put).toHaveBeenCalledTimes(1);
    // 既定は新しい配置（11-29）。3 回で rail→classic→rail→classic
    expect(api.put).toHaveBeenCalledWith('orderPage.layout', { layout: 'classic' });
    expect(api.get).toHaveBeenCalledWith('orderPage.layout');
  });

  it('一度も選んでいない人（後端に無い・写しも無い）は新しい配置（大王 2026-11-29：柜台で別の人がログインしたら元の配置に戻っていた）', async () => {
    api.get.mockResolvedValue(null);
    syncOrderLayoutOperator(9);
    expect(useOrderLayoutStore.getState().layout).toBe('rail');
    await flush();
    expect(useOrderLayoutStore.getState().layout).toBe('rail');
    expect(api.put).not.toHaveBeenCalled();
  });

  it('本人が元の配置を選んでいれば、その人は元の配置のまま', async () => {
    api.get.mockResolvedValue({ layout: 'classic' });
    syncOrderLayoutOperator(9);
    await flush();
    expect(useOrderLayoutStore.getState().layout).toBe('classic');
  });

  it('端末の写しは人ごとの鍵 order-layout:<id> に置き、人が替わった瞬間に同期で読む', async () => {
    syncOrderLayoutOperator(7);
    await flush();
    useOrderLayoutStore.getState().setLayout('classic');
    expect(saved.get('order-layout:7')).toBe(JSON.stringify({ layout: 'classic' }));
    api.get.mockReturnValue(new Promise(() => {})); // 後端は返ってこない
    syncOrderLayoutOperator(8);
    expect(useOrderLayoutStore.getState().layout).toBe('rail');
    syncOrderLayoutOperator(7);
    expect(useOrderLayoutStore.getState().layout).toBe('classic');
  });

  it('後端の答えは写しを上書きして使う（別の PC で選んだ配置が来る）', async () => {
    api.get.mockResolvedValue({ layout: 'classic' });
    syncOrderLayoutOperator(7);
    expect(useOrderLayoutStore.getState().layout).toBe('rail');
    await flush();
    expect(useOrderLayoutStore.getState().layout).toBe('classic');
    expect(saved.get('order-layout:7')).toBe(JSON.stringify({ layout: 'classic' }));
  });

  it('取りに行っている間に利用者が切り替えたら、後から来た古い答えで戻さない', async () => {
    const d = deferred<unknown>();
    api.get.mockReturnValue(d.promise);
    syncOrderLayoutOperator(7);
    useOrderLayoutStore.getState().setLayout('classic');
    d.resolve({ layout: 'rail' });
    await flush();
    expect(useOrderLayoutStore.getState().layout).toBe('classic');
  });
});
