import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * 金額の書体（大王 2026-12-05）: 右栏は言語に合わせた書体（和文書体を直書きすると中文画面が日本の字形になる）。
 * 大きい金額は右栏も底部条も同じ数字書体 "Amount Digits"（Inter Tight 600・定義は index.css の 1 か所）。
 */
const read = (f: string) => readFileSync(resolve(__dirname, f), 'utf8');
const rail = read('rail-checkout.css');
const index = read('index.css');
const compact = read('entry-compact.css');
const slipForm = readFileSync(resolve(__dirname, '../components/SlipForm.tsx'), 'utf8');

describe('右栏の書体は --font-sans に従う', () => {
  it('font-family に和文書体を直書きしない', () => {
    const families = [...rail.matchAll(/font-family:\s*([^;]+);/g)].map((m) => m[1].trim());
    expect(families.length).toBeGreaterThan(0);
    for (const f of families) expect(['var(--font-sans)', 'inherit', '"Amount Digits", var(--font-sans)']).toContain(f);
  });
});

describe('金額の数字書体は 1 か所で定義し、右栏と底部条が共用する', () => {
  it('@font-face は index.css だけ・数字と ¥ 等に限る・600 だけ', () => {
    expect(index).toMatch(/font-family: "Amount Digits"; font-style: normal; font-weight: 600;/);
    expect(index).toMatch(/unicode-range: U\+0030-0039, U\+00A5/);
    expect(rail).not.toContain('@font-face');
    expect(compact).not.toContain('@font-face');
  });
  it('右栏の大きい数', () => {
    const big = rail.match(/\n\.rail-co__big \{[^}]*\}/)?.[0] ?? '';
    expect(big).toContain('font-family: "Amount Digits", var(--font-sans);');
    expect(big).toContain('font-weight: 600;');
  });
  it('底部条: お渡しする現金・告げる額・販売の伝票合計（800 にしない＝擬似太字で滲む）', () => {
    for (const cls of ['entry-form__give-value', 'entry-form__say-value']) {
      const rule = compact.match(new RegExp(`\\n\\.${cls} \\{[^}]*\\}`))?.[0] ?? '';
      expect(rule, cls).toContain('font-family: "Amount Digits", var(--font-sans);');
      expect(rule, cls).toContain('font-weight: 600;');
    }
    const sale = slipForm.match(/data-testid="slip-total-big"\s+className=\{`[^`]*`/)?.[0] ?? '';
    expect(sale).toContain('font-amount');
    expect(sale).not.toContain('font-extrabold');
  });
});
