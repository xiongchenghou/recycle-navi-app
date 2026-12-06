import { describe, expect, it } from 'vitest';

/**
 * 死んでいる `t-*` テーマ工具類が戻ってこないようにする番人。
 *
 * <h2>何が起きていたか</h2>
 *
 * <p>`t-bg-hover` / `t-text` / `t-border` … は**どの CSS にも定義が無い**。
 * 付けても何も起きない（hover が効かない・色が変わらない）。それでも
 * <b>使う場所は増え続けていた</b> —— 2026-09-13 の PR #93 では 2 か所だったのが、
 * 2026-09-19 に数え直したら <b>4 ファイル 17 か所</b>。新しい画面が既存の画面を
 * 見て書き写すので、放っておくと単調に増える。</p>
 *
 * <p>だから 17 か所を現行トークンへ直したうえで、この番人を置く。
 * **直すだけでは同じことがまた起きる**（[[fix-the-shape-not-the-callsite]]）。</p>
 *
 * <h2>なぜ CSS を調べるのではなく禁止するのか</h2>
 *
 * <p>「定義が在るかどうか」を実行時に調べる手もあるが、Tailwind は使われた
 * class しか生成しないので、**定義が無いことと使われていないことを区別できない**。
 * 名前の一覧を持って禁じるほうが確実で、読む人にも何が正かが判る。</p>
 */

const DEAD_TO_CURRENT: Record<string, string> = {
  't-bg-hover': 'hover:bg-surface-hover',
  't-bg-card': 'bg-surface-card',
  't-bg-alt': 'bg-surface-alt',
  't-text-secondary': 'text-content-secondary',
  't-text': 'text-content',
  't-border': 'border-line',
};

const sources = import.meta.glob('../**/*.{ts,tsx}', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;

describe('死んだテーマ工具類を使わない', () => {
  // 母数を示す —— 走査対象が 0 本なら「全部きれい」は無意味
  it('走査対象のファイルが実際に読めている（陽性対照）', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(300);
    // 現行トークンは実際に大量に使われている＝探し方が効いている証拠
    const inUse = Object.values(sources).filter(s => s.includes('bg-surface-card')).length;
    expect(inUse).toBeGreaterThan(20);
  });

  it.each(Object.entries(DEAD_TO_CURRENT))('%s は使わない（%s を使う）', (dead, current) => {
    const re = new RegExp(`(?<![\\w-])${dead}(?![\\w-])`);
    const hits = Object.entries(sources)
      .filter(([p]) => !p.includes('deadThemeClasses.guard'))
      .filter(([, body]) => re.test(body))
      .map(([p]) => p.replace('../', ''));
    expect(hits, `${dead} はどの CSS にも定義が無い（付けても何も起きない）。${current} へ`).toEqual([]);
  });
});
