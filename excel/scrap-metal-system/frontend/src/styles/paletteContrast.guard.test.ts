import { describe, expect, it } from 'vitest';
import tokensCss from './tokens.css?raw';
import indexCss from './index.css?raw';
// 色の token は 2026-11-18 から tokens.css（index.css が先頭で @import）。?raw は @import を展開しないので本番と同じ順で繋ぐ
const css = `${tokensCss}\n${indexCss}`;
import tw from '../../tailwind.config.js?raw';

/**
 * 配色の対比度守衛（2026-10-08・Apple 配色の A 審 #664 指摘）。
 * index.css の `:root` / `.dark` の token と `.accent-*` を読み、主要な 前景×背景 の組が WCAG 4.5:1 以上であることを
 * 毎回計算する（色を変えるたびに人が測らなくて済むように）。
 */
type RGB = [number, number, number];
const lin = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const lum = (c: RGB) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a: RGB, b: RGB) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const over = (fg: RGB, a: number, bg: RGB): RGB => fg.map((f, i) => a * f + (1 - a) * bg[i]) as RGB;
const hex = (h: string): RGB => [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];

const darkAt = css.indexOf('\n.dark {');
const lightBlock = css.slice(0, darkAt);
const darkBlock = css.slice(darkAt, css.indexOf('\n}', darkAt));
function token(name: string, dark: boolean): RGB {
  const m = (dark ? darkBlock : lightBlock).match(new RegExp(`--${name}:\\s*(\\d+)\\s+(\\d+)\\s+(\\d+)`));
  expect(m, `--${name}（${dark ? 'dark' : 'light'}）`).toBeTruthy();
  return [Number(m![1]), Number(m![2]), Number(m![3])];
}
function accent(name: string, dark: boolean): { text: RGB; bg: RGB; a: number } {
  const pre = dark ? '\\.dark ' : '(?<!\\.dark )';
  const t = css.match(new RegExp(`${pre}\\.accent-${name}\\s*\\{\\s*color:\\s*#([0-9a-f]{6})`, 'i'));
  const b = css.match(new RegExp(`${pre}\\.accent-${name}-bg\\s*\\{\\s*background-color:\\s*rgba\\((\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([\\d.]+)`));
  expect(t && b, `accent-${name}（${dark ? 'dark' : 'light'}）`).toBeTruthy();
  return { text: hex(t![1]), bg: [Number(b![1]), Number(b![2]), Number(b![3])], a: Number(b![4]) };
}

const SURFACES = ['layout-bg', 'card-bg', 'card-alt', 'hover-bg', 'badge-bg', 'input-bg'];
const TEXTS = ['text-primary', 'text-secondary', 'text-tertiary'];

describe.each([['明色', false], ['暗色', true]] as const)('配色の対比度 %s', (_n, dark) => {
  it('母数: token が読めている', () => {
    expect(token('card-bg', dark)).toHaveLength(3);
    expect(css.length).toBeGreaterThan(10_000);
  });

  it.each(TEXTS)('%s は主な地（版面・カード・札・hover・徽章・入力）の上で 4.5:1 以上', (t) => {
    // tertiary は版面の上では使わない設計（明色 4.6 は通る）。全地を対象にする
    for (const s of SURFACES) expect(ratio(token(t, dark), token(s, dark)), `${t} × ${s}`).toBeGreaterThanOrEqual(4.5);
  });

  it.each(['blue', 'green', 'red', 'amber', 'purple', 'orange'])('accent-%s の文字は 通常地・自分の淡色地・版面上の淡色地 で 4.5:1 以上', (name) => {
    const { text, bg, a } = accent(name, dark);
    for (const base of [token('card-bg', dark), token('layout-bg', dark)]) {
      expect(ratio(text, base), `${name} on base`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(text, over(bg, a, base)), `${name} on tint`).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe('Tailwind blue の白字', () => {
  it.each(['500', '600'])('bg-blue-%s は白字で 4.5:1 以上（tailwind.config.js の値を読む）', (k) => {
    const m = tw.match(new RegExp(`blue:\\s*\\{[^}]*\\b${k}:\\s*'#([0-9a-fA-F]{6})'`));
    expect(m, `blue-${k}`).toBeTruthy();
    expect(ratio([255, 255, 255], hex(m![1]))).toBeGreaterThanOrEqual(4.5);
  });
});
