import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { formatRowKg } from './slipWeightDisplay';

// 大王 2026-10-21 問答卡「内场也显示 2 位」：外場は 56.53／1,073.97 と出し、内場は 56.5／1074.0 と丸めて見せていた
// （金額は 1073.97 で計算）。内場の行も外場と同じ「小数 1〜2 桁」で見せる。表示だけ・保存値と金額は変えない。
describe('formatRowKg', () => {
  it('小数 1〜2 桁（外場と同じ）・桁区切りは付けない（内場の行の今までの見た目）', () => {
    expect(formatRowKg('1073.97')).toBe('1073.97');
    expect(formatRowKg('56.53')).toBe('56.53');
    expect(formatRowKg('35.2')).toBe('35.2');
    expect(formatRowKg('35.20')).toBe('35.2');
    expect(formatRowKg('1074')).toBe('1074.0');
    expect(formatRowKg('0.05')).toBe('0.05');
    expect(formatRowKg('-3.25')).toBe('-3.25');
  });

  it('2 桁を超える値は 2 桁へ四捨五入して見せる', () => {
    expect(formatRowKg('1.005')).toMatch(/^1\.0[01]$/);
    expect(formatRowKg('12.346')).toBe('12.35');
  });

  it('内場の開単行（正味・ダスト kg）は formatRowKg を通す（toFixed(1) に戻さない）', () => {
    const src = readFileSync(resolve(__dirname, '../components/SlipForm.tsx'), 'utf8');
    expect(src).not.toMatch(/parseFloat\(item\.netWeight\)\.toFixed\(1\)/);
    expect(src).not.toMatch(/parseFloat\(item\.dustDeduction\)\.toFixed\(1\)/);
    expect(src).toMatch(/formatRowKg\(item\.netWeight\)/);
    expect(src).toMatch(/formatRowKg\(item\.dustDeduction\)/);
  });
});
