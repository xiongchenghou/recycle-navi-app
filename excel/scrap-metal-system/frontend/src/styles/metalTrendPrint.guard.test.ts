import { describe, expect, it } from 'vitest';

/**
 * 🔴 「相場のうごき」頁（/trend）を印刷すると白紙になる事故の守衛（2026-11-19 実測: A4 1 枚まるごと白）。
 *
 * index.css の伝票用 `@media print` は `body * { visibility: hidden }` で `.print-area` 以外を全部消し、
 * `html, body` を 297mm・overflow:hidden に固め、`@page { margin: 0 }` にする。この頁は `.print-area` を
 * 持たないので、何もしなければ紙に何も出ない。metal-trend.css が**特異性で**それを上回ること
 * （読み込み順に頼らない）と、名前つきの紙（余白つき A4）を使うことを固める。
 */
const sheets = import.meta.glob('./*.css', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const css = (name: string) => {
  const hit = Object.entries(sheets).find(([file]) => file.endsWith(name));
  if (!hit) throw new Error(`${name} が読めない`);
  return hit[1].replace(/\/\*[\s\S]*?\*\//g, '');
};
const printBlock = (code: string) => {
  const start = code.indexOf('@media print');
  if (start < 0) return '';
  let depth = 0;
  for (let i = code.indexOf('{', start); i < code.length; i++) {
    if (code[i] === '{') depth++;
    else if (code[i] === '}' && --depth === 0) return code.slice(start, i + 1);
  }
  return '';
};

describe('相場のうごき頁は印刷で白紙にならない', () => {
  const trend = css('metal-trend.css');
  const print = printBlock(trend);

  it('母数: 2 つの CSS が読めて、伝票側は今も全体を隠している（前提が変われば守衛を見直す）', () => {
    expect(trend.length).toBeGreaterThan(2000);
    expect(css('index.css')).toMatch(/body\s*\*\s*\{\s*visibility:\s*hidden\s*!important/);
    expect(print.length).toBeGreaterThan(200);
  });

  it('頁の中身を見える状態へ戻す（body * より特異性が高い・!important）', () => {
    expect(print).toMatch(/body:has\(\.mt-page\)\s*\*\s*\{[^}]*visibility:\s*visible\s*!important/);
  });

  it('html・body の 297mm 固定と overflow:hidden を外す（2 枚目以降が切れないように）', () => {
    expect(print).toMatch(/body:has\(\.mt-page\)[^{]*\{[^}]*height:\s*auto\s*!important/);
    expect(print).toMatch(/body:has\(\.mt-page\)[^{]*\{[^}]*overflow:\s*visible\s*!important/);
  });

  it('余白つきの A4 を名前で使う（伝票の margin:0 を引き継がない）', () => {
    expect(trend).toMatch(/@page\s+mt-trend-sheet\s*\{[^}]*size:\s*A4\s+portrait[^}]*margin:\s*\d+mm\s*!important/);
    expect(print).toMatch(/\.mt-page\s*\{[^}]*page:\s*mt-trend-sheet/);
    // 外側（html・body）も同じ紙。外が伝票の紙のままだと切り替わりで白紙が 1 枚増える
    expect(print).toMatch(/body:has\(\.mt-page\)\s*\{[^}]*page:\s*mt-trend-sheet/);
  });

  it('紙に要らない操作子（言語・期間・印刷・数字の表を開く）は出さない', () => {
    for (const sel of ['.mt-lang', '.mt-seg', '.mt-print', '.mt-details']) {
      expect(print, sel).toMatch(new RegExp(`\\${sel}[^{]*\\{[^}]*display:\\s*none\\s*!important|\\${sel}\\s*,[^{]*\\{[^}]*display:\\s*none\\s*!important`));
    }
  });

  it('全画面版（position:fixed の盤面）は紙に出さない —— 紙は一列の頁が刷る（A 審 #1793 の生き残り変異）', () => {
    expect(print).toMatch(/\.mt-stage\s*\{[^}]*display:\s*none\s*!important/);
  });
});

/**
 * 全画面版（横長・1600×900 の盤面）の右欄「当店の買取価格」は高さが決まっている。後端は 1 種に最大 12 品目
 * （`MetalTrend.MAX_ITEMS_PER_GROUP`）を返し、Detail は全部を描くので、欄の外へはみ出した品目は
 * **欄の中で縦に送れなければ見る手段が無い**（縦の一列なら頁ごと送れた・2026-11-21 Codex 指摘）。
 */
describe('全画面版の当店の買取価格は、多い品目も欄の中で送って見られる', () => {
  const trend = css('metal-trend.css');
  const rule = (trend.match(/\.mt-s-rows\s*\{[^}]*\}/) ?? [''])[0];

  it('母数: .mt-s-rows の規則が読める', () => {
    expect(rule.length).toBeGreaterThan(20);
  });

  it('縦に送れる（overflow-y: auto）・送り棒の場所は常に取る（出入りで行の幅が変わらない・111）', () => {
    expect(rule).toMatch(/overflow-y:\s*auto/);
    expect(rule).not.toMatch(/overflow:\s*hidden/);
    expect(rule).toMatch(/scrollbar-gutter:\s*stable/);
  });
});
