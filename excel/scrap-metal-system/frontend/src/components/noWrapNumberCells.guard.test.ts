import { describe, expect, it } from 'vitest';

/**
 * 🔴 最高指示 111（画面は一度出たら他の物を 1px も動かさない）の「数字が伸びて折り返す」側の守衛。
 * 2026-10-24 D 実測: 開単の重量計が 8,632.5 kg（4 桁）で見出しと値が 2 段に折れ、底部条が 32→60px に伸びて
 * 明細 7 行が各 2px 縮んだ。根は重量格の inline `flexWrap: 'wrap'` と 135px の列幅（中文・英語は 3 桁でも折れていた）。
 * 打っている最中に桁が変わる数字の格は `data-no-wrap-cell` を付け、ここで「折り返す書き方」を拒む。
 */
const read = (m: Record<string, unknown>) => Object.values(m)[0] as string | undefined;
const SLIP = read(import.meta.glob('./SlipForm.tsx', { query: '?raw', import: 'default', eager: true }));
const COMPACT = read(import.meta.glob('../styles/entry-compact.css', { query: '?raw', import: 'default', eager: true }));
const ORDER = read(import.meta.glob('../styles/order-entry.css', { query: '?raw', import: 'default', eager: true }));
const INDEX = read(import.meta.glob('../styles/index.css', { query: '?raw', import: 'default', eager: true }));

/** `data-no-wrap-cell="name"` を持つ要素の開始タグから、閉じるまでの JSX（同じ深さの </div> まで） */
function cellBlock(src: string, name: string): string {
  const at = src.indexOf(`data-no-wrap-cell="${name}"`);
  expect(at, `data-no-wrap-cell="${name}" が見つからない`).toBeGreaterThan(0);
  const start = src.lastIndexOf('<', at);
  const tag = src.slice(start + 1).match(/^[a-z]+/)![0];
  let depth = 0;
  const re = new RegExp(`<${tag}[\\s>]|</${tag}>`, 'g');
  re.lastIndex = start;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    depth += m[0].startsWith('</') ? -1 : 1;
    if (depth === 0) return src.slice(start, m.index + m[0].length);
  }
  throw new Error(`${name} の閉じタグが見つからない`);
}
const WRAPPING = /flexWrap|(?<![-\w])flex-wrap(?![-\w])|break-words|break-all|overflow-wrap|whitespace-normal/;

describe('数字が伸びても折り返さない格（最高指示 111）', () => {
  it('源が読めている（母数）', () => {
    for (const s of [SLIP, COMPACT, ORDER, INDEX]) expect(s?.length ?? 0).toBeGreaterThan(1000);
    expect(SLIP!.match(/data-no-wrap-cell="/g)?.length).toBe(1);  // iPad 販売の合計は 10-28 に外した（計量票だけ）
  });

  it.each([['SlipForm 重量計', () => cellBlock(SLIP!, 'weight-total')]])(
    '%s は折り返す書き方を持たず、数字は whitespace-nowrap',
    (_label, block) => {
      const b = block();
      expect(b.length).toBeGreaterThan(200);
      expect(b.match(WRAPPING)?.[0] ?? null).toBeNull();
      expect(b).toMatch(/whitespace-nowrap|flex-nowrap/);
    },
  );

  it('開単の重量計は 1 行の flex（nowrap）で、見出しのほうから縮む', () => {
    const rule = COMPACT!.match(/\.entry-form--compact \.entry-form__weight \{([^}]*)\}/)?.[1] ?? '';
    expect(rule).toMatch(/flex-direction:\s*row/);
    expect(rule).toMatch(/flex-wrap:\s*nowrap/);
    const label = COMPACT!.match(/\.entry-form__weight > div:first-child \{([^}]*)\}/)?.[1] ?? '';
    const value = COMPACT!.match(/\.entry-form__weight > div:last-child \{([^}]*)\}/)?.[1] ?? '';
    const shrink = (s: string) => Number(s.match(/flex:\s*\d+\s+(\d+)/)?.[1] ?? NaN);
    expect(shrink(label)).toBeGreaterThan(shrink(value));
    for (const r of [label, value]) expect(r).toMatch(/white-space:\s*nowrap/);
  });

  it('単位が 2 つ以上なら字号を単位の数だけで 1 段ずつ下げる（桁数では変えない・10-24 A RETURN: 「12,345.6 kg · 120 本」の件数が … に食われた）', () => {
    expect(cellBlock(SLIP!, 'weight-total')).toMatch(/data-unit-count=\{Math\.min\(quantityDisplay\.length, 3\)\}/);
    const size = (n: number) => Number(COMPACT!.match(new RegExp(`div:last-child\\[data-unit-count='${n}'\\] \\{ font-size: (\\d+)px`))?.[1] ?? NaN);
    expect(size(2)).toBeLessThanOrEqual(15);
    expect(size(3)).toBeLessThan(size(2));
    // 単位名と「·」が text-sm の固定 14px のままだと、数字だけ縮んでも 2 単位は 175px 要って収まらない（10-24 実測）
    expect(COMPACT!).toMatch(/div:last-child:not\(\[data-unit-count='1'\]\) span span \{ font-size: 0\.\d+em;/);
    expect(COMPACT!).toMatch(/div:last-child:not\(\[data-unit-count='1'\]\) span\[aria-hidden\] \{ margin: 0 0\.\d+em;/);
    // 上限超過の赤い一行も同じ列に収める（英語「Over the limit (99t)」は 14px で 144px）
    expect(cellBlock(SLIP!, 'weight-total')).toMatch(/data-weight-overflow=""/);
    const overflowSize = Number(COMPACT!.match(/div:last-child\[data-weight-overflow\] \{ font-size: (\d+)px/)?.[1] ?? NaN);
    expect(overflowSize).toBeLessThanOrEqual(14);
    // 桁数（値の長さ）で字号を切り替える書き方を持ち込まない
    expect(SLIP!).not.toMatch(/quantity\.toLocaleString\([^)]*\)\.length/);
  });

  it('重量の列幅は 1 か所（--entry-weight-col・180px 以上）から取る — 135px／150px を書き戻さない', () => {
    const col = Number(COMPACT!.match(/--entry-weight-col:\s*(\d+)px/)?.[1] ?? 0);
    expect(col).toBeGreaterThanOrEqual(180);
    const prefGrids = [...(ORDER! + INDEX!).matchAll(/\.entry-form__preferences[^{]*\{[^}]*grid-template-columns:([^;]+);/g)].map(m => m[1]);
    expect(prefGrids.length).toBeGreaterThanOrEqual(4);
    for (const g of prefGrids) {
      expect(g).toMatch(/var\(--entry-weight-col, 180px\)/);
      expect(g).not.toMatch(/\b1[35]0px|135px/);
    }
  });
});
