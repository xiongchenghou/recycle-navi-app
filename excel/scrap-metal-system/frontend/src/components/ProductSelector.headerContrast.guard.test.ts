import { describe, expect, it } from 'vitest';

/**
 * 商品選択の分類見出し（淡色地＋青文字）の対比度の守衛。
 * 大王 2026-10-06（D の対照草稿で B を選択・Codex FIXED1b3967 の方針）で、灰の実心帯＋白字（#395）から
 * 白・淡色地＋青文字へ置き換わった。地色・文字色は index.css の実際の値から計算する
 * （「見出し帯の上の白字」の前提が消えたので、白字を戻すとここで落ちる）。
 */
// 色の token は 2026-11-18 から tokens.css（index.css が先頭で @import）。?raw は @import を展開しないので本番と同じ順で繋ぐ
const CSS_FILES = import.meta.glob(['../styles/tokens.css', '../styles/index.css'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const CSS = CSS_FILES['../styles/tokens.css'] && CSS_FILES['../styles/index.css'] ? `${CSS_FILES['../styles/tokens.css']}\n${CSS_FILES['../styles/index.css']}` : undefined;
const SRC = Object.values(import.meta.glob('./ProductSelector.tsx', { query: '?raw', import: 'default', eager: true }))[0] as string | undefined;

type RGB = [number, number, number];
const lin = (v: number) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; };
const lum = (c: RGB) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
const ratio = (a: RGB, b: RGB) => (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
const over = (fg: RGB, alpha: number, bg: RGB): RGB => fg.map((f, i) => alpha * f + (1 - alpha) * bg[i]) as RGB;

/** index.css の `:root` / `.dark` ブロックから `--name: r g b` を読む */
function cssVar(name: string, dark: boolean): RGB {
  const block = dark ? CSS!.slice(CSS!.indexOf('\n.dark {')) : CSS!.slice(0, CSS!.indexOf('\n.dark {'));
  const m = block.match(new RegExp(`--${name}:\\s*(\\d+)\\s+(\\d+)\\s+(\\d+)`));
  expect(m, `--${name}（${dark ? 'dark' : 'light'}）が見つからない`).toBeTruthy();
  return [Number(m![1]), Number(m![2]), Number(m![3])];
}
/** index.css の `.accent-blue`（文字）と `.accent-blue-bg`（地・半透明） */
function accent(dark: boolean): { text: RGB; bg: { rgb: RGB; a: number } } {
  const t = CSS!.match(new RegExp(`${dark ? '\\.dark ' : '(?<!\\.dark )'}\\.accent-blue\\s*\\{\\s*color:\\s*#([0-9a-f]{6})`, 'i'));
  const b = CSS!.match(new RegExp(`${dark ? '\\.dark ' : '(?<!\\.dark )'}\\.accent-blue-bg\\s*\\{\\s*background-color:\\s*rgba\\((\\d+),\\s*(\\d+),\\s*(\\d+),\\s*([\\d.]+)`));
  expect(t && b, 'accent-blue の定義が見つからない').toBeTruthy();
  const h = t![1];
  return { text: [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)], bg: { rgb: [Number(b![1]), Number(b![2]), Number(b![3])], a: Number(b![4]) } };
}

describe('商品選択の分類見出し（淡色地＋青）の対比度', () => {
  it('材料が空でない（検出器が空振りしていない）', () => {
    expect(CSS && SRC).toBeTruthy();
    expect(cssVar('card-bg', false)).toEqual([255, 255, 255]);
    expect(accent(false).text).toEqual([0, 102, 204]);
  });

  it.each([['明色', false], ['暗色', true]] as const)('%s: 見出しの青文字は通常地・選択（淡青）地の両方で 4.5:1 以上', (_n, dark) => {
    const card = cssVar('card-bg', dark);
    const { text, bg } = accent(dark);
    const focused = over(bg.rgb, bg.a, card);
    expect(ratio(text, card)).toBeGreaterThanOrEqual(4.5);
    expect(ratio(text, focused)).toBeGreaterThanOrEqual(4.5);
  });

  it.each([['明色', false], ['暗色', true]] as const)('%s: 件数・「1/2」札（text-content）は通常・選択（淡青）・札の底の全部で 4.5:1 以上', (_n, dark) => {
    const card = cssVar('card-bg', dark);
    const alt = cssVar('card-alt', dark);
    const pri = cssVar('text-primary', dark);
    const sec = cssVar('text-secondary', dark);
    const { bg } = accent(dark);
    const focused = over(bg.rgb, bg.a, card);
    for (const ground of [card, focused, alt]) expect(ratio(pri, ground)).toBeGreaterThanOrEqual(4.5);
    // text-content-secondary は選択地・札の底では足りない（明 4.41・暗 4.45）ので、見出しの中では使わない
    // 2026-10-08 Apple 配色で secondary は選択地でも 4.5:1 を満たすようになった（旧: 明 4.41・暗 4.45 で足りず見出しでは使わなかった）。
    // 見出し内で secondary を使わない規則は下の行検査で据え置く。
    expect(ratio(sec, focused)).toBeGreaterThanOrEqual(4.5);
    const headerLines = SRC!.split('\n').filter((l) => l.includes('text-[11px] font-medium') || l.includes('<span className="text-xs text-content'));
    for (const l of headerLines) if (l.includes('tabular-nums') || l.includes('cat.items.length')) expect(l).not.toContain('text-content-secondary');
  });

  it.each([['明色', false], ['暗色', true]] as const)('%s: つまみ（text-content-tertiary）は 3:1 以上', (_n, dark) => {
    const card = cssVar('card-bg', dark);
    const { bg } = accent(dark);
    const tert = cssVar('text-tertiary', dark);
    expect(ratio(tert, card)).toBeGreaterThanOrEqual(3);
    expect(ratio(tert, over(bg.rgb, bg.a, card))).toBeGreaterThanOrEqual(3);
  });

  it('見出しは白字・灰の実心帯へ戻っていない（淡色地に白字は読めない）', () => {
    expect(SRC).not.toContain('--ps-head-bg');
    expect(CSS).not.toContain('--ps-head-bg:');
    const chip = SRC!.split('\n').find((l) => l.includes('text-[10px] font-bold leading-normal'));
    expect(chip, '割れ段の札が見つからない').toContain('bg-surface-alt');
    expect(chip).toContain('text-content ');
    const band = SRC!.slice(SRC!.indexOf('function headerBand'), SRC!.indexOf('interface CategoryEntry'));
    expect(band).not.toMatch(/background\s*:/);
    // 見出し 4 か所（PC・ドラッグ中・手機・割れ段の札）に text-white / bg-white/NN を使わない
    expect(SRC!.match(/text-white\/\d+|text-\[15px\] font-bold tracking-wide text-white|text-sm font-semibold text-white/g)).toBeNull();
  });
});
