// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startApp } from './startApp';
import { STALE_CHUNK_RELOAD_KEY, __resetStaleChunkForTest } from '../utils/staleChunk';

const root = () => {
  const el = document.createElement('div');
  document.body.appendChild(el);
  return el;
};
afterEach(() => { document.body.innerHTML = ''; sessionStorage.clear(); __resetStaleChunkForTest(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('起動（B6）: App の塊が落ちてこなくても白画面にしない', () => {
  it('🔴 発布で App の塊が消えていたら、まず一度だけ自動で読み直す（出口は出さない）', async () => {
    const el = root();
    const reload = vi.fn();
    const render = vi.fn();
    await startApp({ importApp: () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')), loadFirstLocale: () => Promise.resolve(), render, root: el, reload });
    expect(reload).toHaveBeenCalledTimes(1);
    expect(render).not.toHaveBeenCalled();
    expect(el.querySelector('[data-testid="boot-failed"]')).toBeNull();
  });

  it('読み直しても 2 分以内にまた落ちたら、#root に一行と「再読み込み」が出て、押すと読み直す', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    sessionStorage.setItem(STALE_CHUNK_RELOAD_KEY, String(Date.now())); // さっき一度読み直した
    const el = root();
    const reload = vi.fn();
    const render = vi.fn();
    await startApp({ importApp: () => Promise.reject(new Error('Failed to fetch dynamically imported module')), loadFirstLocale: () => Promise.resolve(), render, root: el, reload });
    expect(render).not.toHaveBeenCalled();
    const box = el.querySelector('[data-testid="boot-failed"]');
    expect(box?.textContent).toContain('画面を読み込めませんでした');
    const btn = el.querySelector('button')!;
    expect(btn.textContent).toContain('再読み込み');
    expect(reload).not.toHaveBeenCalled();
    expect(el.querySelector('[data-testid="boot-failed-hint"]')?.textContent).toContain('Ctrl＋Shift＋R');
    btn.click();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('言語表が reject しても止めずに描く（日本語へ倒れる）', async () => {
    const el = root();
    const render = vi.fn();
    await startApp({ importApp: () => Promise.resolve('APP'), loadFirstLocale: () => Promise.reject(new Error('x')), render, root: el });
    expect(render).toHaveBeenCalledWith('APP');
    expect(el.querySelector('[data-testid="boot-failed"]')).toBeNull();
  });

  it('言語表が来なくても 3 秒で見切って描く', async () => {
    vi.useFakeTimers();
    const el = root();
    const render = vi.fn();
    const p = startApp({ importApp: () => Promise.resolve('APP'), loadFirstLocale: () => new Promise(() => {}), render, root: el });
    await vi.advanceTimersByTimeAsync(2999);
    expect(render).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await p;
    expect(render).toHaveBeenCalledWith('APP');
  });

  it('両方そろえば描く（失敗の窓は出ない）', async () => {
    const el = root();
    const render = vi.fn();
    await startApp({ importApp: () => Promise.resolve('APP'), loadFirstLocale: () => Promise.resolve(), render, root: el });
    expect(render).toHaveBeenCalledWith('APP');
    expect(el.children.length).toBe(0);
  });
});
