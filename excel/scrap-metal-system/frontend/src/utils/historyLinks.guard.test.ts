import { describe, it, expect } from 'vitest';

/**
 * 取引履歴へのリンクを<b>手書きさせない</b>守衛。
 *
 * <p>取引履歴が実際に読むのは `q` と `queue` だけ。それ以外の名前で渡したリンクは
 * エラーも出さずに今日の一覧へ落ちる —— <b>押した人には「何も起きない」としか見えず、
 * ログにも残らない</b>。注意書きは 2 か所に在ったのに `?slipId=` は数週間死んでいた。</p>
 */
const sources = import.meta.glob('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** コメントを外す。このリポジトリは注意書きに禁じ手そのものを書くので、外さないと誤検出する */
function codeOnly(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
}

describe('取引履歴へのリンクは historyLinks だけが作る', () => {
  const targets = Object.entries(sources).filter(([path]) =>
    !path.includes('.test.') && !path.includes('/historyLinks.ts'));

  it('走査対象が空でない（材料が無いのに緑になるのを防ぐ）', () => {
    expect(targets.length).toBeGreaterThan(200);
  });

  it('🔴 どこにも手書きの /history?… が無い', () => {
    const offenders = targets
      .filter(([, src]) => /['"`]\/history\?/.test(codeOnly(src)))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  it('🔴 死んだクエリ名 slipId / slipNo を履歴へ渡していない', () => {
    const offenders = targets
      .filter(([, src]) => /\/history\?(slipId|slipNo)=/.test(codeOnly(src)))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });

  it('陽性対照 — 守衛が実際に文字列を見ていること', () => {
    expect(/['"`]\/history\?/.test(codeOnly("const x = `/history?q=1`;"))).toBe(true);
    // コメントの中は見逃す（このリポジトリの注意書きを誤検出しないため）
    expect(/['"`]\/history\?/.test(codeOnly("// 以前は `/history?slipId=` を渡していた"))).toBe(false);
  });
});
