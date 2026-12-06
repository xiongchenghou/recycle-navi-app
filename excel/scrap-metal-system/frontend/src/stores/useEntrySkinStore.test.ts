import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * 開単頁左側の見た目（皮肤）の保存（大王 2026-11-19 問答卡「按账号记住」）。
 * ① 保存先は後端 `/ui-prefs/orderPage.skin`（後端の白名单 UiPrefsService.ALLOWED_KEYS と同じ鍵）
 * ② 端末の写しは人ごと `order-skin:<operatorId>`（最初の描画を同期で決める・裁定 111）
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

const { useEntrySkinStore, syncEntrySkinOperator } = await import('./useEntrySkinStore');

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
  syncEntrySkinOperator(null);
});
afterEach(() => { vi.useRealTimers(); });

describe('useEntrySkinStore', () => {
  it('切り替えは後端の orderPage.skin へ、少し待って 1 回だけ保存する（順に 3 回＝表計算）', async () => {
    syncEntrySkinOperator(7);
    await flush();
    useEntrySkinStore.getState().cycle();
    useEntrySkinStore.getState().cycle();
    useEntrySkinStore.getState().cycle();
    expect(api.put).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);
    expect(api.put).toHaveBeenCalledTimes(1);
    expect(api.put).toHaveBeenCalledWith('orderPage.skin', { skin: 'v7' });
    expect(api.get).toHaveBeenCalledWith('orderPage.skin');
  });

  it('端末の写しは人ごとの鍵 order-skin:<id> に置き、人が替わった瞬間に同期で読む', async () => {
    syncEntrySkinOperator(7);
    await flush();
    useEntrySkinStore.getState().setSkin('v6');
    expect(saved.get('order-skin:7')).toBe(JSON.stringify({ skin: 'v6' }));
    api.get.mockReturnValue(new Promise(() => {})); // 後端は返ってこない
    syncEntrySkinOperator(8);
    expect(useEntrySkinStore.getState().skin).toBe('classic');
    syncEntrySkinOperator(7);
    expect(useEntrySkinStore.getState().skin).toBe('v6');
  });

  it('後端の答えは写しを上書きして使う（別の PC で選んだ見た目が来る）', async () => {
    api.get.mockResolvedValue({ skin: 'v6' });
    syncEntrySkinOperator(7);
    expect(useEntrySkinStore.getState().skin).toBe('classic');
    await flush();
    expect(useEntrySkinStore.getState().skin).toBe('v6');
    expect(saved.get('order-skin:7')).toBe(JSON.stringify({ skin: 'v6' }));
  });

  it('取りに行っている間に利用者が切り替えたら、後から来た古い答えで戻さない', async () => {
    const d = deferred<unknown>();
    api.get.mockReturnValue(d.promise);
    syncEntrySkinOperator(7);
    useEntrySkinStore.getState().setSkin('v6');
    d.resolve({ skin: 'classic' });
    await flush();
    expect(useEntrySkinStore.getState().skin).toBe('v6');
  });

  it('後端が知らない値・壊れた値を返したら元のままで描く（開単は止めない）', async () => {
    api.get.mockResolvedValue({ skin: 'v99' });
    syncEntrySkinOperator(7);
    await flush();
    expect(useEntrySkinStore.getState().skin).toBe('classic');
  });

  it('後端の読み込みが落ちても写しのまま・保存が落ちても黙る', async () => {
    saved.set('order-skin:7', JSON.stringify({ skin: 'v9' }));
    api.get.mockRejectedValue(new Error('500'));
    api.put.mockRejectedValue(new Error('400 unknown key'));
    syncEntrySkinOperator(7);
    await flush();
    expect(useEntrySkinStore.getState().skin).toBe('v9');
    useEntrySkinStore.getState().setSkin('v1');
    await vi.advanceTimersByTimeAsync(400);
    await flush();
    expect(useEntrySkinStore.getState().skin).toBe('v1');
    expect(saved.get('order-skin:7')).toBe(JSON.stringify({ skin: 'v1' }));
  });
});
