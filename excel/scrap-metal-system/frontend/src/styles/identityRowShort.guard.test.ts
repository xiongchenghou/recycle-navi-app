import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 開単の顧客名の小札行（#1257 意見③・D 草稿 SzZqc7xpvArE3jeQod3Ruc・大王 2026-11-01 問答卡）。
// 1280 幅（行 274px）は container query `slip-identity (max-width: 400px)` の中だけで詰め、1920 幅（行 520px）は字を変えない。
// どちらの幅でも、最長の組合せは最後の札（発票・個人名義）だけが「…」へ縮む —— 折り返さない・高くならない（裁定 111）。
const css = readFileSync(resolve(__dirname, 'entry-compact.css'), 'utf8');

/** `@container slip-identity (max-width: 400px) { … }` の中身（入れ子の括弧を数えて切り出す） */
function narrowBlock(): string {
  const start = css.indexOf('@container slip-identity (max-width: 400px)');
  expect(start).toBeGreaterThan(-1);
  const open = css.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i);
  }
  throw new Error('unclosed @container');
}
const outsideNarrow = () => css.replace(narrowBlock(), '');
const slipForm = readFileSync(resolve(__dirname, '../components/SlipForm.tsx'), 'utf8');

describe('1280 幅（狭い行）だけ詰める', () => {
  it('個｜法｜他・証 要確認・申告／なし の短い字へ替える', () => {
    const b = narrowBlock();
    expect(b).toMatch(/\.badge-label__full\s*\{\s*display:\s*none;?\s*\}/);
    expect(b).toMatch(/\.badge-label__short\s*\{\s*display:\s*inline;?\s*\}/);
  });

  it('小札の絵と紫の人形を外し、間を 4px・札の前の余白を 0 に', () => {
    const b = narrowBlock();
    expect(b).toMatch(/\.badge-icon\s*\{\s*display:\s*none;?\s*\}/);
    expect(b).toMatch(/\.slip-icon-badge\s*\{\s*display:\s*none;?\s*\}/);
    // 容器（identity-actions）自身は自分の @container を引けない —— gap は子の側で 6 → 4px（A #1260 意見①）
    expect(b).not.toMatch(/\.entry-form__identity-actions\s*\{/);
    expect(b).toMatch(/\.entry-form__identity-actions\.entry-form__identity-actions\s*>\s*\*\s*\+\s*\*\s*\{\s*margin-inline-start:\s*-2px/);
    expect(b).toMatch(/\.entry-form__identity-actions\s*>\s*label\s*\{\s*display:\s*none/);
    expect(b).toMatch(/margin-left:\s*0/);
  });

  it('1920 幅（容器の外）では短い字を隠し、全称のまま', () => {
    expect(outsideNarrow()).toMatch(/\.badge-label__short\s*\{\s*display:\s*none;?\s*\}/);
    expect(outsideNarrow()).not.toMatch(/\.badge-label__full\s*\{\s*display:\s*none/);
    expect(outsideNarrow()).not.toMatch(/\.badge-icon\s*\{\s*display:\s*none/);
  });
});

describe('最長の組合せ（どの幅でも）', () => {
  it('行は折り返さない', () => {
    const row = css.split('\n').find(l => l.includes('.entry-form--compact .entry-form__identity-actions {') && l.includes('flex-wrap')) ?? '';
    expect(row).toContain('flex-wrap: nowrap');
  });

  it('最後の札だけ縮んで「…」（容器の外＝両方の幅に効く）', () => {
    const o = outsideNarrow();
    const tail = o.slice(o.indexOf('.slip-identity-tail'));
    expect(o.indexOf('.slip-identity-tail')).toBeGreaterThan(-1);
    const decl = tail.slice(0, tail.indexOf('}'));
    expect(decl).toMatch(/flex-shrink:\s*1/);
    expect(decl).toMatch(/min-width:\s*0/);
    expect(o).toMatch(/\.slip-identity-tail\s+\.badge-text\s*\{[^}]*text-overflow:\s*ellipsis/);
  });
});

describe('SlipForm の配線（A #1260 意見②）', () => {
  it('行の gap は 6px（gap-1.5）のまま —— 狭い行の -2px はこの値を前提にしている', () => {
    expect(slipForm).toMatch(/className="entry-form__identity-actions flex items-center gap-1\.5 /);
  });

  it('発票の小札は shortable と slip-identity-tail を受け取る（外すと 1280 幅で短い字にならない・縮まない）', () => {
    const at = slipForm.indexOf('<InvoiceRegistrationBadge', slipForm.indexOf('entry-form__identity-actions'));
    expect(at).toBeGreaterThan(-1);
    const props = slipForm.slice(at, slipForm.indexOf('/>}', at));
    expect(props).toMatch(/className="slip-identity-tail[ "]/);
    expect(props).toMatch(/\n\s*shortable\s*\n/);
  });
});
