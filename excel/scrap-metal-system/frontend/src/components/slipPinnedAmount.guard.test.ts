import { describe, it, expect } from 'vitest';
import slipFormSrc from './SlipForm.tsx?raw';
import continuationSrc from './SlipContinuationRows.tsx?raw';
import offSlipSrc from './OffSlipChargeRows.tsx?raw';
import indexCss from '../styles/index.css?raw';

/**
 * 開単の明細（大王 2026-11-08）の 3 点を固める守衛:
 * ① 金額と行末の「消す」は右へ釘付け（問答卡「金额钉在右边（推荐）」）
 * ② 「＋ ゴミ」は言語で幅を変えない固定の席
 * ③ 1180 幅未満は見出しの行の余白だけを詰める（英語 1100 幅で「+ Garbage」が 42px 切れていた）
 *
 * 描画テストでは sticky も幅も測れない（jsdom は配置をしない）ので、実測は PR の表に、
 * ここでは「印と規則が消えていない」ことを数える。
 */
const count = (src: string, needle: string) => src.split(needle).length - 1;

describe('明細の金額を右へ釘付け', () => {
  it('源が読めている（空振りで緑にしない）', () => {
    expect(slipFormSrc.length).toBeGreaterThan(100_000);
    expect(indexCss.length).toBeGreaterThan(10_000);
  });

  it('表頭と明細の行の金額・消すに data-pin が付いている（th 2・td 2）', () => {
    expect(count(slipFormSrc, '<th data-pin="amount"')).toBe(1);
    expect(count(slipFormSrc, '<th data-pin="clear"')).toBe(1);
    // 明細の行 1 組＋新しい配置の「合計」行（tfoot）1 組。合計行も同じ列を釘付けにしないと、
    // 横に巻いたとき合計の金額だけが流れて明細の金額列と食い違う（大王 11-18「照这版做」）。
    expect(count(slipFormSrc, '<td data-pin="amount"')).toBe(2);
    expect(count(slipFormSrc, '<td data-pin="clear"')).toBe(2);
    const tfoot = slipFormSrc.slice(slipFormSrc.indexOf('className="entry-form__total-row"'));
    expect(tfoot.length).toBeLessThan(slipFormSrc.length);
    expect(tfoot.indexOf('<td data-pin="amount"')).toBeGreaterThan(0);
    expect(tfoot.indexOf('<td data-pin="amount"')).toBeLessThan(tfoot.indexOf('</tfoot>'));
  });

  it('続き伝票の小計の行も同じ列を釘付けにする（巻くと小計だけ流れて行と食い違わない）', () => {
    expect(count(continuationSrc, '<td data-pin="amount"')).toBe(1);
    expect(count(continuationSrc, '<td data-pin="clear"')).toBe(1);
  });

  it('金額の右の位置は消す列の幅から CSS 変数で配る（表と小計で同じ値）', () => {
    expect(slipFormSrc).toContain("['--entry-pin-amount-right' as string]: `${pinnedRightPx('amount', colW)}px`");
    expect(indexCss).toMatch(/\.entry-form__table \[data-pin='amount'\] \{ right: var\(--entry-pin-amount-right, 32px\); \}/);
    expect(indexCss).toMatch(/\.entry-form__table \[data-pin='clear'\] \{ right: 0; \}/);
  });

  it('sticky と不透明の地（tbody まで inherit で降ろす・表頭は直接塗る）', () => {
    expect(indexCss).toMatch(/\.entry-form__table \[data-pin\] \{ position: sticky; z-index: 2; \}/);
    expect(indexCss).toContain('.entry-form__table-scroll, .entry-form__table, .entry-form__table tbody { background-color: inherit; }');
    expect(indexCss).toContain('.entry-form__table thead th[data-pin] { background-color: var(--entry-canvas); }');
  });

  it('ロック（印刷済＝.slip-paper）でも釘付けの格そのものが不透明（A 実測 #1460: 半透明で単価が透けて金額と重なった）', () => {
    // 紙のカードの地は半透明（rgb(card-alt / .6)）。sticky の格は tbody・tr の地を連れて動かないので、
    // tbody を不透明にしても効かない（A 二度目の実測）。<b>td[data-pin] に直接</b>不透明の色を塗る
    expect(indexCss).toContain('background-color: rgb(var(--card-alt) / 0.6) !important;');
    const m = indexCss.match(/\.slip-paper \.entry-form__table td\[data-pin\] \{ background-color: ([^;]+); \}/);
    expect(m).not.toBeNull();
    // 不透明であること: 混色で作り、半透明（/ 0.6・rgba・transparent・inherit）を使わない
    expect(m![1]).toBe('color-mix(in srgb, rgb(var(--card-alt)) 60%, var(--entry-canvas))');
    expect(m![1]).not.toMatch(/\/|rgba|transparent|inherit/);
    // 混ぜる相手＝カードの下の地（変えたら上の色も見直す）
    expect(indexCss).toContain('.entry-form__surface { background-color: var(--entry-canvas); }');
    // tbody に塗って済ませる形へ戻さない（効かないと実測済み）
    expect(indexCss).not.toMatch(/\.slip-paper \.entry-form__table tbody \{/);
    // 金額の列の薄い灰は不透明の上に重ねて残す
    expect(indexCss).toContain(".slip-paper .entry-form__table td[data-pin='amount'] { background-image: linear-gradient(rgb(100 116 139 / .04), rgb(100 116 139 / .04)); }");
  });

  it('欄の ✕（z-10）は欄の中に閉じ込め、釘付けの金額の上へ出さない（A 意見 #1460・1366 幅）', () => {
    expect(indexCss).toContain('.entry-form__table td:not([data-pin]) .group\\/cell { isolation: isolate; }');
    expect(slipFormSrc).toMatch(/function CellClearButton[\s\S]{0,1200}absolute right-1 top-1\/2 -translate-y-1\/2 z-10/);
  });

  it('影は巻き残しの印（data-pin-shadow）があるときだけ・印は state ではなく hook が書く', () => {
    expect(indexCss).toMatch(/\.entry-form__table-scroll\[data-pin-shadow\] \[data-pin='amount'\] \{ box-shadow:/);
    expect(slipFormSrc).toContain('usePinShadow(tableScrollRef, !!tab);');
  });
});

describe('「＋ ゴミ」の固定の席と 1180 幅未満の詰め', () => {
  it('ゴミの釦は 100px 固定（言語で幅を変えない）', () => {
    expect(offSlipSrc).toMatch(/data-testid="off-slip-add"[\s\S]{0,400}className=\{`w-\[6\.25rem\] shrink-0/);
  });

  it('1180 幅未満の規則は余白だけを詰める（件数 76・見出し 8/6・帯 8/8・釦の間 4）', () => {
    const m = indexCss.match(/@media \(min-width: 768px\) and \(max-width: 1179\.98px\) \{([\s\S]*?)\n\}/);
    expect(m).not.toBeNull();
    const body = m![1];
    expect(body).toContain('.entry-form .entry-form__items-heading { padding-left: 8px; padding-right: 8px; column-gap: 6px; }');
    expect(body).toContain('.entry-form .entry-form__row-count { width: 4.75rem; }');
    expect(body).toContain('.entry-form .entry-form__toolbar { padding-left: 8px; padding-right: 8px; column-gap: 8px; }');
    expect(body).toContain('.entry-form .entry-form__toolbar-actions { column-gap: 4px; }');
    // 規則が当たる先の類が JSX に在る（類名を変えたら空振りする）
    expect(count(slipFormSrc, 'entry-form__row-count ')).toBe(1);
    expect(count(slipFormSrc, '"entry-form__toolbar-actions ')).toBe(1);
  });

  it('秤台条の置き場の類は触っていない（#1455 の守衛が py-1.5 を読む）', () => {
    expect(slipFormSrc).toContain('className="entry-form__scale-band-host [&:not(:empty)]:px-4 [&:not(:empty)]:py-1.5"');
  });
});
