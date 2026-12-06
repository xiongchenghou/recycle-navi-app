import { describe, it, expect } from 'vitest';
import { codeOnly, sourceMaterialProblems } from './testing/sourceGuards';

/**
 * 出納帳の統計区 — 口径の守衛。
 *
 * <p>統計区は式の帯（{@link ../components/cash/BalanceFormulaStrip}）と同じ口径
 * （出納帳に記入済み＝LEDGER_CONFIRMED の買い伝票のみ）で集計する契約になっている
 * （計画書「出納帳（/ledger）改造」の関鍵陷阱①③参照）。この守衛が固定するのは3つ:</p>
 * <ol>
 *   <li>口径句（利用者への申告）が消えていないか</li>
 *   <li>{@code statsApi} / {@code /stats/} を経由していないか — あちらは
 *       {@code @RequireRole("ADMIN")} で、OPERATOR は 403 を無言で 0 表示に化かされる
 *       （計画書「関鍵陷阱⑩」）</li>
 *   <li>選択状態の色が {@code accent-*} トークン経由か（配色憲法二条 —
 *       生の Tailwind 色クラスで意味を語らない）。ホバー色は対象外
 *       （このプロジェクト全体でホバーだけは生色が通例）</li>
 * </ol>
 *
 * <p>この土台に寄りかかる守衛は、変異テストで実際に赤くなることを確かめてから数える
 * （{@link ./testing/sourceGuards} の教え）。</p>
 */

const SOURCES = import.meta.glob('../components/cash/Ledger*.tsx', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

function entries(): Array<[string, string]> {
  return Object.entries(SOURCES).filter(([path]) => !path.includes('.test.'));
}

/** ホバー修飾子（`hover:` プレフィックス）を落とす。ホバー色は憲法の対象外（通例） */
function withoutHoverVariants(code: string): string {
  return code.replace(/\bhover:[\w-]+/g, '');
}

const RAW_SEMANTIC_COLOR = /\b(?:text|bg|border)-(?:red|green|blue|amber|orange|emerald|cyan|violet|yellow)-\d+\b/;

describe('前提: 走査材料と検出器が壊れていない（空転防止）', () => {
  it('components/cash/Ledger*.tsx が読めている', () => {
    expect(entries().length).toBeGreaterThanOrEqual(5);
  });

  it('LedgerStatsPanel.tsx が中身を持っている', () => {
    const entry = entries().find(([p]) => p.endsWith('LedgerStatsPanel.tsx'));
    expect(entry, 'LedgerStatsPanel.tsx が glob で見つからない').toBeTruthy();
    const problems = sourceMaterialProblems('LedgerStatsPanel.tsx', entry![1], { minLength: 2000 });
    expect(problems, problems.join('\n')).toEqual([]);
  });

  it('★阳性对照: 生の色クラス検出器は実際に捕まえる', () => {
    expect(RAW_SEMANTIC_COLOR.test('border-blue-500 bg-blue-50')).toBe(true);
    expect(RAW_SEMANTIC_COLOR.test(withoutHoverVariants('hover:border-blue-300'))).toBe(false);
  });

  it('★阳性对照: accent-* トークンは検出器に引っかからない', () => {
    expect(RAW_SEMANTIC_COLOR.test('accent-blue-bg accent-blue-border')).toBe(false);
  });
});

describe('口径句が消えていない', () => {
  // 三言語化（2026-09-01）で申告文の本体は i18n/locales/ へ移った。
  // 守るものは変わらない —— ① パネルが申告キーを描画していること、
  // ② 日本語の申告文に「記入済み」「印刷済み」の区別が残っていること。
  // どちらを消してもここが赤くなる（キーだけ残して文を消す、の抜け道も塞ぐ）。
  it('LedgerStatsPanel.tsx が口径の申告キーを描画している', () => {
    const [, src] = entries().find(([p]) => p.endsWith('LedgerStatsPanel.tsx'))!;
    expect(codeOnly(src)).toContain("t('ledger.stats.scopeNote')");
  });

  it('日本語の申告文に「記入済み」「印刷済み」の区別が残っている', async () => {
    const { jaJP } = await import('../i18n/locales/ja-JP');
    expect(jaJP['ledger.stats.scopeNote']).toContain('記入済み');
    expect(jaJP['ledger.stats.scopeNote']).toContain('印刷済み');
  });
});

describe('statsApi / /stats/ を経由しない（OPERATOR 403 → 0 表示化けの防止）', () => {
  it('出納帳の統計区コンポーネント一式に statsApi の文字列が無い', () => {
    const violations: string[] = [];
    for (const [file, src] of entries()) {
      const code = codeOnly(src);
      if (code.includes('statsApi')) violations.push(`${file}: statsApi を参照している`);
      if (code.includes('/stats/')) violations.push(`${file}: /stats/ を参照している`);
    }
    expect(violations, violations.join('\n')).toEqual([]);
  });
});

describe('選択状態の色は accent-* トークン経由（ホバーを除く）', () => {
  it('出納帳の統計区コンポーネント一式に生の Tailwind 色クラスが残っていない', () => {
    const violations: string[] = [];
    for (const [file, src] of entries()) {
      const code = withoutHoverVariants(codeOnly(src));
      const lines = code.split('\n');
      lines.forEach((line, i) => {
        if (RAW_SEMANTIC_COLOR.test(line)) violations.push(`${file}:${i + 1}  ${line.trim()}`);
      });
    }
    expect(violations, violations.join('\n')).toEqual([]);
  });
});
