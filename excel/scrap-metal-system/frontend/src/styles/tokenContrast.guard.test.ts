import { describe, it, expect } from 'vitest';

/**
 * 🔴 <b>文字色トークンが読める明るさかを、機械で測る。</b>
 *
 * <p>2026-09-02、実ブラウザ 375px で全画面のコントラストを測ったら
 * <b>浅色 65 箇所・深色 108 箇所</b>が WCAG AA(4.5:1)を割っていた。
 * 個々の画面の書き方ではなく<b>全局トークン 2 本</b>が原因で、
 * `--text-tertiary` は白地で 2.54:1（ほぼ薄墨）だった。</p>
 *
 * <p>⚠️ 画面ごとの目視では見つからない。「薄いのは意図的な階層表現」と
 * 「薄すぎて読めない」は目では区別がつかず、<b>数えて初めて分かる</b>。</p>
 *
 * <p>⚠️ <b>階層も一緒に固定する。</b> AA を満たすだけなら暗くすればよいが、
 * tertiary が secondary を追い越すと「補足」が「本文」より目立つ逆転になる。
 * 「見える」と「正しい重みで見える」は別の条件なので両方断言する。</p>
 *
 * <p>⚠️ 走査に `node:fs` を使わない。ローカルの `npm run build` は通るのに
 * <b>Vercel の本番ビルドが落ちる</b>（手本: stores/themeConsumers.test.ts）。</p>
 */

// 色の token は 2026-11-18 から tokens.css（index.css が先頭で @import）。?raw は @import を展開しないので本番と同じ順で繋ぐ
const CSS = ['/src/styles/tokens.css', '/src/styles/index.css'].map((p) => (
  import.meta.glob(['/src/styles/tokens.css', '/src/styles/index.css'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>
)[p]).join('\n');

/** `:root { ... }` / `.dark { ... }` のブロックから変数を読む */
function tokens(selector: string): Record<string, [number, number, number]> {
  const block = CSS.split(selector)[1]?.split('}')[0] ?? '';
  const out: Record<string, [number, number, number]> = {};
  for (const [, name, v] of block.matchAll(/--([\w-]+):\s*(\d+\s+\d+\s+\d+)\s*;/g)) {
    const [r, g, b] = v.split(/\s+/).map(Number);
    out[name] = [r, g, b];
  }
  return out;
}

/** 相対輝度（WCAG 2.x） */
function luminance([r, g, b]: [number, number, number]): number {
  const [lr, lg, lb] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function contrast(a: [number, number, number], b: [number, number, number]): number {
  const [x, y] = [luminance(a), luminance(b)];
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

const WCAG_AA = 4.5;

/**
 * 主表面 = 文字が実際に大半の時間乗っている地。
 *
 * ⚠️ `--layout-bg`（本文の外側の地）と `--card-alt`（縞・入れ子カード）は
 * <b>意図的に外している</b>。あそこで tertiary を AA に載せるには
 * secondary より暗くするしかなく、階層の逆転と両立しない
 * （light の layout-bg 上では secondary 自身が 4.39 で既に未達）。
 * 実測値: light/layout-bg 4.21・dark/card-alt 3.25。
 * <b>直すなら地の側の明度</b>であって、文字トークンではない。
 */
const SURFACES = ['card-bg', 'content-bg'] as const;

describe('文字色トークン — 主表面で AA を満たす', () => {
  const light = tokens(':root');
  const dark = tokens('.dark');

  it('走査が実際に値を読めている（恒真対策）', () => {
    expect(light['text-tertiary']).toBeDefined();
    expect(dark['text-tertiary']).toBeDefined();
    expect(light['card-bg']).toBeDefined();
  });

  it.each(SURFACES)('浅色: text-tertiary が %s の上で 4.5:1 以上', (bg) => {
    expect(contrast(light['text-tertiary'], light[bg])).toBeGreaterThanOrEqual(WCAG_AA);
  });

  it.each(SURFACES)('深色: text-tertiary が %s の上で 4.5:1 以上', (bg) => {
    expect(contrast(dark['text-tertiary'], dark[bg])).toBeGreaterThanOrEqual(WCAG_AA);
  });

  it.each(SURFACES)('浅色: text-secondary が %s の上で 4.5:1 以上', (bg) => {
    expect(contrast(light['text-secondary'], light[bg])).toBeGreaterThanOrEqual(WCAG_AA);
  });

  it('階層が逆転していない（tertiary は secondary より控えめ）', () => {
    // 浅色は「明るいほど控えめ」、深色は「暗いほど控えめ」
    expect(luminance(light['text-tertiary'])).toBeGreaterThan(luminance(light['text-secondary']));
    expect(luminance(dark['text-tertiary'])).toBeLessThan(luminance(dark['text-secondary']));
  });
});
