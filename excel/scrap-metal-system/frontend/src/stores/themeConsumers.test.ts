import { describe, it, expect } from 'vitest';

/**
 * 🔴 <b>色を「希望」で判定していないか、機械で見る。</b>
 *
 * <p>`ThemeMode` に `'system'`（端末に従う）を足したとき、色を読む側が
 * `theme === 'dark'` のままだと <b>'system' を false と判定して明色に倒す</b>。
 * 実際に `Layout.tsx` の 3 つ目の消費者と `SlipForm.tsx` を取りこぼし、
 * store が付けたばかりの dark クラスを Layout の effect が剥がしていた。</p>
 *
 * <p>grep で数箇所直して満足したのが原因。<b>消費者を数え漏らす</b>のは人の目では防げない。</p>
 *
 * <p>⚠️ 走査に `node:fs` を使わない。ローカルの `npm run build` は通るのに
 * <b>Vercel の本番ビルドが `Cannot find module 'node:fs'` で落ちた</b>（実際に踏んだ）。
 * `import.meta.glob` は Vite が解決するので、ブラウザ向けビルドでも安全。</p>
 */

const FILES = import.meta.glob('/src/**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/**
 * store から<b>希望</b>(theme)を取り出している書き方。色を決める側は resolvedTheme を取る。
 *
 * ⚠️ <b>比較式ではなく「取り出し」を見る。</b> 比較式を禁じる版は
 * `const { resolvedTheme: theme } = ...` と<b>改名して</b>使うと素通りした
 * （自分がその書き方をして、守衛が本物と偽物を区別できなかった）。
 * 取り出し口は改名できないので、そこを見るほうが確実。
 */
const FORBIDDEN = [
  /useLayoutStore\s*\(\s*\(?\s*s\w*\s*\)?\s*=>\s*s\w*\.theme\b/,        // useLayoutStore(s => s.theme)
  /\{[^}]*(?<![\w:]\s{0,4})\btheme\b\s*[,}][^=]*=\s*useLayoutStore/,    // const { theme } = useLayoutStore()
  /resolvedTheme\s*:\s*theme/,                                          // 改名して偽装する書き方
];

/** 例外: 定義そのものと、テストと、希望の3択を扱う画面 */
const ALLOW = [
  '/src/stores/useLayoutStore.ts',           // resolveTheme / applyTheme の実装（唯一の変換点）
  '/src/stores/themeConsumers.test.ts',
  '/src/stores/useLayoutStore.theme.test.ts',
  '/src/pages/AppearanceSettingsPage.tsx',   // 希望そのものを選ばせる画面
];

describe('テーマ — 色を「希望」で判定しない', () => {
  it('⚠️ 走査対象が見つかっている（恒真テストにしない）', () => {
    expect(Object.keys(FILES).length).toBeGreaterThan(100);
  });

  it('⚠️ 走査が中身を読めている（空文字ばかりなら何も検査していない）', () => {
    const store = FILES['/src/stores/useLayoutStore.ts'];
    expect(store).toBeTypeOf('string');
    expect(store).toContain('resolveTheme');
  });

  it('🔴 色を決める側が store から theme（希望）を取り出さない', () => {
    const hits: string[] = [];
    for (const [path, src] of Object.entries(FILES)) {
      if (ALLOW.includes(path)) continue;
      src.split('\n').forEach((line, i) => {
        if (FORBIDDEN.some(re => re.test(line))) hits.push(`${path}:${i + 1}  ${line.trim()}`);
      });
    }
    expect(hits, "store から希望(theme)を取り出している箇所。'system' を明色と誤判定するので "
      + 's.resolvedTheme を取ること（改名して誤魔化さない）').toEqual([]);
  });
});
