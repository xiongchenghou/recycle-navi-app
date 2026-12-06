import { describe, expect, it } from 'vitest';

/**
 * 品目明細の帯の大きさ（大王 10-24 D 草稿 24j8BZnLy2A21gzReSSxi1 で認可・1920×1080 の実測が基準）。
 * 帯 48px・一般 15px・「品目明細」と伝票番号 18px／800・「＋ 行を追加」36px／16.5px／左右 18px。
 * （初期行数・濃淡・配色は 11-07 方案 A で ☰ へ移した。）英語＋札が全部出ても 1 段に収まる幅（実測 1640 可・1600 折れ）から効かせる（裁定 111）。
 */
const CSS = Object.values(import.meta.glob('./index.css', { query: '?raw', import: 'default', eager: true }))[0] as string | undefined;

function mediaBlock(min: number): string {
  const at = CSS!.indexOf(`@media (min-width: ${min}px) {\n  .entry-form__items-heading`);
  expect(at, `@media (min-width: ${min}px) の帯の塊が見つからない`).toBeGreaterThan(0);
  return CSS!.slice(at, CSS!.indexOf('\n}\n', at));
}
const rule = (block: string, sel: string) => {
  const at = block.indexOf(`  ${sel} {`);
  expect(at, `${sel} が無い`).toBeGreaterThan(0);
  return block.slice(at, block.indexOf('}', at));
};

describe('品目明細の帯（10-24 認可）', () => {
  it('源が読めている（母数）', () => {
    expect(CSS?.length ?? 0).toBeGreaterThan(10000);
    expect(CSS!.match(/\.entry-form__toolbar/g)?.length).toBeGreaterThan(10);
  });

  it('1680px 以上だけで効く（英語＋全部の札が 1 段に収まる幅・それ未満は今のまま）', () => {
    const block = mediaBlock(1680);
    expect(block.split('\n').length).toBeGreaterThan(10);
    const widths = [...CSS!.matchAll(/@media \(min-width: (\d+)px\) \{\n {2}\.entry-form__items-heading > \.slip-section-title/g)].map((m) => m[1]);
    expect(widths).toEqual(['1680']);
  });

  it.each([
    ['.entry-form__toolbar', /min-height: 48px/],
    ['.entry-form__items-heading > .slip-section-title', /font-size: 18px; font-weight: 800/],
    ['.entry-form__toolbar > div:first-child > div:first-child > div:last-child', /font-size: 18px; font-weight: 800/],
    ['.entry-form__toolbar button', /font-size: 15px/],
    ["[data-testid='slip-add-item-row']", /height: 36px; padding: 0 18px; font-size: 16\.5px !important/],
  ])('%s', (sel, want) => {
    const s = sel.startsWith('[') ? `.entry-form__toolbar ${sel}` : sel;
    expect(rule(mediaBlock(1680), s)).toMatch(want);
  });

  // 方案 A（大王 11-07）: 明暗・背景色は ☰ へ移した。最後の組は今は ✂・行を追加の組なので、
  // 「最後の組の button を 30/36px 角にする」規則が残ると 264px の iPad の釦や ✂ を潰す
  it('見出しの最後の組の釦を角に潰す規則が無い（明暗・背景色を ☰ へ移した後）', () => {
    expect(CSS!).not.toMatch(/\.entry-form__toolbar > div:last-child button/);
    expect(CSS!).not.toMatch(/\.entry-form__items-heading > label/);
  });
});
