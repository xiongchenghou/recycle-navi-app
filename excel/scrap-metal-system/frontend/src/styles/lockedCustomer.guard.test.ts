import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * 記入済み（閲覧モード）の客区の CSS は、閲覧モードの印（`entry-form__customer--locked`・`.lc-*`・空行の data 属性・大印章）だけを狙う。
 * 編集中の客区（`.entry-form__customer` の素の規則）に触れる規則が紛れ込んだら赤にする（編集の描き方は変えない）。
 */
describe('locked-customer.css の適用範囲', () => {
  const css = readFileSync(resolve(__dirname, 'locked-customer.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  const selectors: string[] = Array.from(css.matchAll(/([^{}]+)\{/g))
    .map((m: RegExpMatchArray) => m[1].trim())
    .filter((s: string) => s && !s.startsWith('@'))
    .flatMap((s: string) => s.split(',').map((x: string) => x.trim()));

  const allowed = [
    /^\.entry-form__customer--locked$/,
    /^\.dark \.entry-form__customer--locked$/,
    /^\.entry-form(:not\(\.entry-form--rail\))? \.entry-form__customer--locked\b/,
    /^\.lc-/,
    /^\.entry-form__table tr\[data-locked-empty='true'\]/,
    /^\.slip-stamp$/,
  ];

  it('母数: 規則が読めている（空振りでない）', () => {
    expect(selectors.length).toBeGreaterThan(30);
    expect(selectors).toContain('.lc-plate');
  });

  it('すべての規則の対象が閲覧モード専用', () => {
    const outside = selectors.filter((s) => !allowed.some((re) => re.test(s)));
    expect(outside).toEqual([]);
  });

  it('空の「更多」の席を無くすのは元の配置だけ（右栏では席を残す —— 記入した瞬間に印が左へ動かない・裁定 111）', () => {
    const hide = selectors.filter((s) => s.includes(".entry-zone-more[data-empty='true']"));
    expect(hide).toEqual([".entry-form:not(.entry-form--rail) .entry-form__customer--locked .entry-zone-c > .entry-zone-more[data-empty='true']"]);
  });

  it('SlipForm は閲覧モードのときだけ修飾クラスと部品を付ける', () => {
    const src = readFileSync(resolve(__dirname, '../components/SlipForm.tsx'), 'utf8');
    expect(src).toContain("isLocked ? 'pointer-events-none slip-paper entry-form__customer--locked' : ''");
    expect(src).toContain('{isLocked && <LockedNameplate');
    expect(src).toContain('{isLocked && <LockedAddress');
    // 伝票に控えの無い新規客はマスタの住所で出す（2026-10-13）。渡し忘れると「记录なし」に戻る
    expect(src).toContain('<LockedAddress address={tab.transactionAddress} masterAddress={tab.customerAddress} />');
    expect(src).toContain('{isLocked && (\n                <>\n                  <LockedSectionTitle kind="vehicle" />');
  });
});
