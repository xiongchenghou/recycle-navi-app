import { describe, it, expect } from 'vitest';
import { codeOnly, cssOnly } from './testing/sourceGuards';

/**
 * 押下寸法の書き方のガード。`md:min-h-0` / `md:min-w-0` を前端全体から締め出す。
 *
 * <p><b>なぜ機械で止めるのか。</b>禁止は前から CLAUDE.md に書いてあった。それでも
 * 2026-09-03 の時点で 130 行に生えていた。文書だけでは止まらないと実証されたので、
 * ここで落とす。</p>
 *
 * <p><b>なぜ危ないのか。</b>`md:xxx-0` は「手機用の下限を PC で元に戻す」ではない。
 * <b>PC 側へ `min-height:0` / `min-width:0` を出力する</b>ので、呼び出し側が渡した
 * 指定を後勝ちで打ち消す。実測で 2 件事故った:</p>
 * <ul>
 *   <li>`ui/Button` の `md:min-h-0` が呼び出し側の `min-h-[50px]` を消し、
 *       ログイン送信ボタンが PC で 50 → 44px（そのページは差分に含まれてすらいない巻き添え）</li>
 *   <li>`md:min-w-0` は flex item の既定 `min-width:auto`(min-content) を 0 にして
 *       <b>縮む余地を新しく与える</b> → `RemarkDropdown` の ▼ が PC で 38 → 36.7px</li>
 * </ul>
 *
 * <p><b>正しい形。</b>`max-md:min-h-touch` / `max-md:min-w-touch`。PC には宣言が
 * 1 行も出ないので、どちらの事故も原理的に起こらない。</p>
 *
 * <p>⚠️ 片付けるときは<b>対で</b>消すこと。無条件の `min-*-touch` を残したまま
 * `md:*-0` だけ削ると、PC で下限が生きてしまう（分頁の矢印が 28×28 → 48×48 に
 * 育った。2026-09-03 実測）。</p>
 */

// 本番ビルドに @types/node は無い。fs ではなく Vite に素材を解決させる。
const TS_SOURCES = import.meta.glob('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const CSS_SOURCES = import.meta.glob('../**/*.css', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/**
 * `max-md:min-h-0` のような**正しい**書き方を誤検出しないための頭の固定。
 * modest-tu が実際に踏んだ: 素朴な部分一致は `max-md:gap-y-0` の中の
 * `md:gap-y-0` を拾い、自分の修正を違反として報告してしまう。
 */
const FORBIDDEN = /(^|[^-a-zA-Z])md:min-(?:h|w)-0(?![-a-zA-Z0-9])/;

/**
 * テストは除く。ガードの断言そのものが禁止形の文字列を持つため
 * （このファイル自身と `TransactionHistory.photoThumbs.guard.test.ts` が該当）。
 */
const isTest = (path: string) => /\.test\.tsx?$/.test(path);

function offenders(sources: Record<string, string>, strip: (s: string) => string) {
  const found: string[] = [];
  for (const [path, src] of Object.entries(sources)) {
    if (isTest(path)) continue;
    strip(src).split('\n').forEach((line, i) => {
      if (FORBIDDEN.test(line)) found.push(`${path}:${i + 1}  ${line.trim().slice(0, 120)}`);
    });
  }
  return found;
}

describe('押下寸法: md:min-h-0 / md:min-w-0 は禁じ手', () => {
  // ⚠️ 陽性対照。走査が「0 件」を返したとき、それが「無い」なのか
  //    「そもそも読めていない／正規表現が当たらない」なのかを見分けるため。
  //    空データが検査を全部緑にする形は、この repo で何度も起きている。
  it('走査そのものが生きている（陽性対照）', () => {
    expect(Object.keys(TS_SOURCES).length).toBeGreaterThan(200);
    expect(Object.keys(CSS_SOURCES).length).toBeGreaterThan(0);

    // 見つけるべきものを見つける
    expect(FORBIDDEN.test('min-h-touch md:min-h-0 md:py-1')).toBe(true);
    expect(FORBIDDEN.test('min-w-touch md:min-w-0 md:block')).toBe(true);
    expect(FORBIDDEN.test('md:min-h-0')).toBe(true);

    // 正しい書き方を violation と誤認しない
    expect(FORBIDDEN.test('max-md:min-h-touch max-md:min-w-touch')).toBe(false);
    expect(FORBIDDEN.test('max-md:gap-y-0 max-md:min-h-0')).toBe(false);
    expect(FORBIDDEN.test('md:min-h-[28px] md:min-w-[32px]')).toBe(false);

    // コメント除去が効いている（注意書きは violation ではない）
    expect(offenders({ 'x.ts': '// `md:min-h-0` は禁じ手\n' }, codeOnly)).toHaveLength(0);
    expect(offenders({ 'x.ts': 'const c = "a md:min-h-0 b";\n' }, codeOnly)).toHaveLength(1);
  });

  it('前端ソースに 1 件も無い（コメントでの言及は除く）', () => {
    const found = [...offenders(TS_SOURCES, codeOnly), ...offenders(CSS_SOURCES, cssOnly)];
    expect(
      found,
      `\`md:min-h-0\` / \`md:min-w-0\` は PC 側に min-*:0 を出力し、呼び出し側の寸法を打ち消す。\n` +
        `正しい形は \`max-md:min-h-touch\` / \`max-md:min-w-touch\`。\n` +
        `⚠️ 直すときは無条件の \`min-*-touch\` と**対で**消すこと — 片方だけ削ると PC で下限が生き、\n` +
        `   28×28 の物が 48×48 に育つ（2026-09-03 実測）。\n\n` +
        found.join('\n'),
    ).toEqual([]);
  });
});
