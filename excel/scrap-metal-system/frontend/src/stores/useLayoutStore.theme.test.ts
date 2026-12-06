// @vitest-environment jsdom
//
// テーマの「端末に合わせる」（大王裁定 2026-08-22:「要跟手机系统设置」）。
// jsdom は matchMedia を実装していないので、必要な部分だけ自前で立てる。

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

let prefersDark = false;
const listeners = new Set<() => void>();

function installMatchMedia() {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      media: query,
      get matches() { return query.includes('dark') && prefersDark; },
      addEventListener: (_: string, cb: () => void) => { listeners.add(cb); },
      removeEventListener: (_: string, cb: () => void) => { listeners.delete(cb); },
      addListener: (cb: () => void) => { listeners.add(cb); },
      removeListener: (cb: () => void) => { listeners.delete(cb); },
      dispatchEvent: () => true,
      onchange: null,
    }),
  });
}
installMatchMedia();

// ⚠️ この環境の jsdom には localStorage が生えていない（PinGate.render.test.tsx と同じ）。
// zustand の persist が setItem を呼ぶので、無いと store の生成時点で落ちる。
// `length`/`key(i)` まで実装しておく — 素朴な実装だと `Object.keys` が
// メソッド名を返して断言が恒真化する事故が起きたことがある。
if (typeof globalThis.localStorage === 'undefined' || globalThis.localStorage === null) {
  const store = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
      setItem: (k: string, v: string) => { store.set(k, String(v)); },
      removeItem: (k: string) => { store.delete(k); },
      clear: () => store.clear(),
      key: (i: number) => [...store.keys()][i] ?? null,
      get length() { return store.size; },
    },
  });
}

const { useLayoutStore, resolveTheme } = await import('./useLayoutStore');

const isDarkClassOn = () => document.documentElement.classList.contains('dark');
const isThemeSwitchProtected = () => document.documentElement.classList.contains('theme-switching');
const themeColor = () => document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content;
/** 端末側の設定が変わったことにする */
const setSystemDark = (v: boolean) => { prefersDark = v; listeners.forEach(cb => cb()); };

beforeEach(() => {
  prefersDark = false;
  document.documentElement.classList.remove('dark');
  document.querySelector('meta[name="theme-color"]')?.remove();
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  meta.content = '#ffffff';
  document.head.append(meta);
  useLayoutStore.setState({ theme: 'system', resolvedTheme: 'light' });
});
afterEach(() => { vi.restoreAllMocks(); });

describe('resolveTheme — 希望から実際の色を決める', () => {
  it('明示の指定はそのまま', () => {
    expect(resolveTheme('light')).toBe('light');
    expect(resolveTheme('dark')).toBe('dark');
  });

  it('🔴 system は端末の設定に従う', () => {
    setSystemDark(true);
    expect(resolveTheme('system')).toBe('dark');
    setSystemDark(false);
    expect(resolveTheme('system')).toBe('light');
  });

  it('system が「必ず light」に潰れていない（端末が暗色なら暗色）', () => {
    setSystemDark(true);
    expect(resolveTheme('system')).not.toBe('light');
  });
});

describe('setTheme — html の dark クラスまで反映する', () => {
  it('dark を選ぶとクラスが付き、light で外れる', () => {
    useLayoutStore.getState().setTheme('dark');
    expect(isDarkClassOn()).toBe(true);
    expect(useLayoutStore.getState().resolvedTheme).toBe('dark');
    expect(themeColor()).toBe('#111827');

    useLayoutStore.getState().setTheme('light');
    expect(isDarkClassOn()).toBe(false);
    expect(themeColor()).toBe('#ffffff');
  });

  it('配色を一斉に替える間は要素ごとの transition を止める', () => {
    useLayoutStore.getState().setTheme('dark');

    expect(isThemeSwitchProtected()).toBe(true);
  });

  it('🔴 system を選ぶと端末の設定どおりに描く', () => {
    setSystemDark(true);
    useLayoutStore.getState().setTheme('system');
    expect(isDarkClassOn()).toBe(true);
    expect(useLayoutStore.getState().resolvedTheme).toBe('dark');
  });
});

describe('toggleTheme — 反転の基準は「いま出ている色」', () => {
  it('🔴 system で暗色が出ているとき押すと明色になる（暗色のままにならない）', () => {
    setSystemDark(true);
    useLayoutStore.getState().setTheme('system');
    expect(useLayoutStore.getState().resolvedTheme).toBe('dark');

    useLayoutStore.getState().toggleTheme();

    // ⚠️ 希望(theme)を基準に反転すると 'system' → 'dark' となり、
    //    押しても暗色のままで「効かない」ように見える。
    expect(useLayoutStore.getState().resolvedTheme).toBe('light');
    expect(isDarkClassOn()).toBe(false);
  });

  it('🔴 system で明色が出ているとき押すと暗色になる', () => {
    // ⚠️ 変異テストで判明: 上の「暗色→明色」だけでは足りない。希望(theme)を基準に
    // 反転する誤実装は `'system' !== 'light'` → `'light'` と計算するので、
    // <b>暗色から押した場合はたまたま正解と一致する</b>。明色から押して初めて差が出る
    // （誤実装は `'light'` を返し、押しても何も変わらない）。
    setSystemDark(false);
    useLayoutStore.getState().setTheme('system');
    expect(useLayoutStore.getState().resolvedTheme).toBe('light');

    useLayoutStore.getState().toggleTheme();

    expect(useLayoutStore.getState().resolvedTheme).toBe('dark');
    expect(isDarkClassOn()).toBe(true);
    expect(themeColor()).toBe('#111827');
  });

  it('押した時点で明示の指定になる（system から抜ける）', () => {
    useLayoutStore.getState().setTheme('system');
    useLayoutStore.getState().toggleTheme();
    expect(useLayoutStore.getState().theme).not.toBe('system');
  });
});

describe('端末の設定が変わったとき', () => {
  it('🔴 system なら追随する', () => {
    useLayoutStore.getState().setTheme('system');
    expect(isDarkClassOn()).toBe(false);

    setSystemDark(true);

    expect(useLayoutStore.getState().resolvedTheme).toBe('dark');
    expect(isDarkClassOn()).toBe(true);
  });

  it('🔴 明示で選んでいる人の画面は勝手に変えない', () => {
    useLayoutStore.getState().setTheme('light');

    setSystemDark(true);   // 端末が夜間モードに入った

    expect(useLayoutStore.getState().resolvedTheme).toBe('light');
    expect(isDarkClassOn()).toBe(false);
  });
});
