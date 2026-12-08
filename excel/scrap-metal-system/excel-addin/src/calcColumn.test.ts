/**
 * #1690 後・Mac 実測（11-24）: 古い簿で式を書き直したのに、手で足した新しい行は古い式（単価は46349.58…時点）になった。
 * 行ごとの 2 次元配列で列の全セルに式を書くと、セルは新しくなるが Excel が覚えている「列の式」（計算列）は古いまま →
 * Excel が下に足す行はその古い式を写す。列の範囲へ 1 つの式を一度に入れると「列の式」も入れ替わる（Mac Excel で確認）。
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const src = readFileSync(resolve(__dirname, 'excelBook.ts'), 'utf8');
const fn = (from: string, to: string) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from) + 1));

describe('式の列は「列の式」ごと入れ替える（手で足した行が古い式にならない）', () => {
  const refresh = fn('async function refreshFormulas(', 'async function refreshIfStale(');

  it('列の範囲へ 1 つの式を一度に入れる（行ごとの配列は使わない）', () => {
    expect(refresh).toMatch(/getDataBodyRange\(\)( as [^)]*)?\)?\.formulas = f!?;/);
    expect(refresh).not.toMatch(/Array\.from\(\{ length: body\.rowCount \}/);
  });

  it('前に式だけ書き直した簿（1 行目は新しい式・列の式は古い）も 1 回だけ全部入れ直す（_端末 B14 の版）', () => {
    const stale = fn('async function refreshIfStale(', '/** 手で書くときに選べるように');
    expect(src).toMatch(/const FORMULA_FILL_VER = '[^']+'/);
    expect(stale).toContain("getRange('A14:B14')");
    expect(stale).toMatch(/!== FORMULA_FILL_VER/);
    // 書き直したら版を書く（列を足したときの書き直しでも）
    expect(refresh).toContain('FORMULA_FILL_VER');
  });
});
