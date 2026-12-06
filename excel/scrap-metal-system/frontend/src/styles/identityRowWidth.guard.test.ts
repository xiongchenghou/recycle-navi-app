import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

// 顧客名の信息行（見出し・小札）は入力欄の右端を越えない（大王 2026-10-10・D b29 実測 2026-10-14）。
// 幅の式は --entry-name-w の 1 本だけ。入力欄と行が別々の式を持つと、また行だけ列いっぱいに戻る。
const css = readFileSync(resolve(__dirname, 'entry-compact.css'), 'utf8');
const rule = (sel: string) => css.split('\n').find(l => l.includes(sel)) ?? '';

describe('顧客名の信息行と入力欄は同じ幅の式', () => {
  it('入力欄も信息行も var(--entry-name-w) を使う', () => {
    // 上限 520→600px（11-24 大王 問答卡 A 黄金比＋同日「经典版1920客户名太长了，也加个上限吧」）。600 ≒ 車両の組 366 × 1.618
    expect(css).toMatch(/\.entry-form--compact\s*\{\s*--entry-name-w:\s*min\(100%, 600px\);/);
    expect(rule('.entry-form--compact .entry-form__name-input')).toContain('width: var(--entry-name-w)');
    const row = rule('.entry-form--compact .entry-form__identity-actions');
    expect(row).toContain('width: var(--entry-name-w)');
    expect(row).toContain('max-width: var(--entry-name-w)');
  });

  it('行の高さは中身（販売で切替が無い等）で変えない', () => {
    expect(rule('.entry-form--compact .entry-form__identity-actions')).toContain('height: 28px');
  });
});
