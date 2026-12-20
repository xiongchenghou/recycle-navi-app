// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  STALE_CHUNK_RELOAD_KEY,
  STALE_CHUNK_RETRY_WINDOW_MS,
  __resetStaleChunkForTest,
  isStaleChunkError,
  recoverFromStaleChunk,
  reloadOnceForStaleChunk,
  staleChunkErrorView,
} from './staleChunk';

const vercelJson = Object.values(import.meta.glob('../../vercel.json', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>);

const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
};

beforeEach(() => { __resetStaleChunkForTest(); });
afterEach(() => { __resetStaleChunkForTest(); vi.restoreAllMocks(); });

describe('🔴 発布で消えた塊は 404 で返す（index.html に化けさせない）', () => {
  // Vercel は実在するファイルを先に返し、無いときだけ rewrites を当てる。source は path-to-regexp で、
  // ( ) の中は正規表現そのもの —— 前後を ^ $ で挟めば同じ判定になる
  const rewrites = () => {
    expect(vercelJson.length).toBe(1);
    const cfg = JSON.parse(vercelJson[0]) as { rewrites: { source: string; destination: string }[] };
    expect(cfg.rewrites.length).toBeGreaterThan(0);
    return cfg.rewrites;
  };
  const rewrittenToIndex = (path: string) =>
    rewrites().some(r => r.destination === '/index.html' && new RegExp(`^${r.source}$`).test(path));

  it('画面の URL は今までどおり index.html へ（直接開く・再読み込みしても白くならない）', () => {
    for (const p of ['/', '/new-slip', '/legal-ledger', '/customers/123', '/trend', '/assets-report']) {
      expect(rewrittenToIndex(p), p).toBe(true);
    }
  });

  it('無い /assets/*.js・*.css は index.html にしない（200 の HTML を JS として読むと理由の分からない失敗になる）', () => {
    for (const p of ['/assets/LegalLedgerPage-OLDOLD00.js', '/assets/index-OLDOLD00.css', '/assets', '/assets/']) {
      expect(rewrittenToIndex(p), p).toBe(false);
    }
  });
});

describe('塊を読めなかった失敗の見分け', () => {
  it.each([
    'Failed to fetch dynamically imported module: https://app.example/assets/X-abc.js', // Chrome
    'Importing a module script failed.', // Safari
    'error loading dynamically imported module: https://app.example/assets/X.js', // Firefox
    'Unable to preload CSS for /assets/X.css', // Vite
    "Failed to load module script: Expected a JavaScript module script but the server responded with a MIME type of \"text/html\". Strict MIME type checking is enforced for module scripts per HTML spec. is not a valid JavaScript MIME type",
  ])('%s', msg => {
    expect(isStaleChunkError(new TypeError(msg))).toBe(true);
  });

  it('関係ない失敗は塊の失敗にしない', () => {
    expect(isStaleChunkError(new Error('Cannot read properties of undefined'))).toBe(false);
    expect(isStaleChunkError(null)).toBe(false);
    expect(isStaleChunkError(undefined)).toBe(false);
  });
});

describe('🔴 一度だけ自動で読み直す（輪にしない）', () => {
  it('初めては読み直す。2 分以内にまた落ちたら読み直さない。2 分過ぎたらまた一度だけ', () => {
    const storage = memory();
    const reload = vi.fn();
    let now = 1_000_000;
    expect(reloadOnceForStaleChunk({ storage, reload, now: () => now })).toBe('reloading');
    expect(reload).toHaveBeenCalledTimes(1);
    expect(storage.getItem(STALE_CHUNK_RELOAD_KEY)).toBe(String(now));

    __resetStaleChunkForTest(); // 読み直した後の新しい画面
    now += STALE_CHUNK_RETRY_WINDOW_MS - 1;
    expect(reloadOnceForStaleChunk({ storage, reload, now: () => now })).toBe('gave-up');
    expect(reload).toHaveBeenCalledTimes(1);

    now += 1;
    expect(reloadOnceForStaleChunk({ storage, reload, now: () => now })).toBe('reloading');
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('同じ画面で塊が何個落ちても、読み直しは 1 回', () => {
    const storage = memory();
    const reload = vi.fn();
    expect(reloadOnceForStaleChunk({ storage, reload })).toBe('reloading');
    expect(reloadOnceForStaleChunk({ storage, reload })).toBe('reloading');
    expect(recoverFromStaleChunk(new Error('巻き添えの失敗'), { storage, reload })).toBe('reloading');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('記録できない（private mode・storage が投げる）なら自動では読み直さない —— 輪を止められないので', () => {
    const reload = vi.fn();
    expect(reloadOnceForStaleChunk({ storage: null, reload })).toBe('gave-up');
    const throwing = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('denied'); } };
    expect(reloadOnceForStaleChunk({ storage: throwing, reload })).toBe('gave-up');
    expect(reload).not.toHaveBeenCalled();
  });

  it('塊と関係ない失敗では読み直さない', () => {
    const reload = vi.fn();
    expect(recoverFromStaleChunk(new Error('x is not a function'), { storage: memory(), reload })).toBe('not-chunk');
    expect(reload).not.toHaveBeenCalled();
  });
});

const mainSrc = Object.values(import.meta.glob('../main.tsx', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>);
const staleSrc = Object.values(import.meta.glob('./staleChunk.ts', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>);

describe('🔴 後ろで動く塊（録画など）の失敗では画面ごと読み直さない', () => {
  // vite:preloadError を全体で受けて読み直すと、受付端末の接客中でも rrweb の失敗 1 回で客の入力が消える。
  // 失敗は呼んだ所へ返し、読み直すのは「画面が出ない」所（起動・ErrorBoundary）だけ
  it('main.tsx と staleChunk.ts に vite:preloadError の受け手が無い', () => {
    expect(mainSrc.length).toBe(1);
    expect(staleSrc.length).toBe(1);
    expect(mainSrc[0]).toContain('startApp(');
    expect(staleSrc[0]).toContain('export function recoverFromStaleChunk');
    const code = (src: string) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    expect(code(mainSrc[0])).not.toMatch(/preloadError|installStaleChunkRecovery/);
    expect(code(staleSrc[0])).not.toMatch(/addEventListener\(\s*['"]vite:preloadError/);
  });
});

describe('画面の ErrorBoundary が描くもの', () => {
  const chunk = new TypeError('Failed to fetch dynamically imported module');
  it('🔴 読み直し中も白くしない —— 「このページを離れますか」で留まられたら読み直しは起きないので、説明と「再読み込み」を出しておく', () => {
    expect(staleChunkErrorView(chunk, 'reloading')).toBe('stale');
    expect(staleChunkErrorView(new Error('巻き添え（import が undefined）'), 'reloading')).toBe('stale');
  });

  it('読み直しても来ないなら新しい版の案内・関係ない失敗は従来どおり', () => {
    expect(staleChunkErrorView(chunk, 'gave-up')).toBe('stale');
    expect(staleChunkErrorView(new Error('x'), 'not-chunk')).toBe('generic');
  });
});
