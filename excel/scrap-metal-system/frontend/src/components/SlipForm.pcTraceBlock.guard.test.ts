import { describe, expect, it } from 'vitest';

/**
 * 開単軌跡の VALIDATION_BLOCK 記録点の番人。
 *
 * 🔴 `.block('SAVE'|'PRINT', <理由>)` の理由は<b>固定の符号</b>だけ。翻訳後の文言・客の値・組み立てた文字列を
 * 渡すと、そのまま後端へ送られて統計（安全な識別子だけを数える）に客の文字が混ざる。
 * 後端の統計は `^[A-Za-z][\w.-]{0,60}$` に合わないものを '(text)' へ潰すので、形もここで同じにする。
 */
const sources = import.meta.glob('./SlipForm.tsx', { eager: true, query: '?raw', import: 'default' }) as Record<string, string>;
const src = Object.values(sources)[0] ?? '';

/** 記録点の数。足したら増やす（減ったら記録が消えている） */
const EXPECTED_MIN = 27;

describe('SlipForm の VALIDATION_BLOCK 記録点', () => {
  it('SlipForm.tsx が実際に読めている（陽性対照）', () => {
    expect(Object.keys(sources)).toHaveLength(1);
    expect(src.length).toBeGreaterThan(100_000);
    expect(src).toContain("getPcTrace(pcTraceKeyRef.current)?.milestone('SAVED')");
  });

  it('全ての .block( の第 2 引数は固定の文字列リテラル', () => {
    const calls = [...src.matchAll(/\.block\(([^)]*)\)/g)].map((m) => m[1]);
    expect(calls.length).toBeGreaterThanOrEqual(EXPECTED_MIN);
    // 唯一の例外: 印刷の失敗の符号（/evolve 段 1）。組み立ては utils/printFailure.ts の純関数だけで、
    // 符号の形（段・種類・状態番号だけ・文面と客の値を入れない）は printFailure.test.ts が全分岐で固定する
    const PRINT_FAILURE_CODE = "'PRINT', notice.traceKey";
    expect(calls.filter((a) => a.trim() === PRINT_FAILURE_CODE)).toHaveLength(1);
    const bad = calls.filter((a) => a.trim() !== PRINT_FAILURE_CODE && !/^'(SAVE|PRINT)', '[A-Za-z][\w.-]{0,60}'$/.test(a.trim()));
    expect(bad, '理由は固定の符号（i18n キー等）だけ。t(...) ・変数・テンプレートは不可').toEqual([]);
  });
});
