import { describe, it, expect } from 'vitest';
import src from './CounterTabletPage.tsx?raw';
import { codeOnly, sliceAround, sourceMaterialProblems } from '../utils/testing/sourceGuards';

/**
 * 換受付の競合（1.3 分診 e）の<b>配線</b>。判断そのものは `counterIdRead.test.ts` が行為で固めている ——
 * ここは頁がその判断を<b>実際に通っているか</b>だけを見る（この頁には描画試験が無い）。
 */
const code = codeOnly(src);

describe('前提', () => {
  it('ソースが読めている', () => {
    expect(sourceMaterialProblems('CounterTabletPage.tsx', src)).toEqual([]);
    expect(code).toContain('const handleRead = useCallback');
  });
});

describe('🔴 読み取りは「始めた受付がまだ画面の受付か」を通す', () => {
  it('handleRead は readForSession を使い、isCurrent で受付の id を比べる', () => {
    const read = sliceAround(code, 'const handleRead = useCallback', 0, 3800);   // 模擬スキャン（2026-10-16）の撮影差し替えの分だけ本体が伸びた（main で余り 15 字だった）。光の最低 1 往復（2026-10-17）の標と時刻の分も足した
    expect(read).toContain('readForSession(');
    expect(read).toMatch(/isCurrent: \(\) => alive\.current && currentSessionIdRef\.current === startedFor/);
    expect(read).toContain("if (outcome.kind === 'STALE') return;");
    // 閉包の session を後から読まない（読み取り中に替わっても古いまま）
    expect(read).not.toMatch(/await readRealIdDocument\(/);
  });

  it('いま画面が向いている受付を毎描画で ref に写している', () => {
    expect(code).toContain('currentSessionIdRef.current = session?.id ?? null;');
  });

  it('受付が替わったら「読み取り中／置き直し」を持ち越さない', () => {
    const reset = sliceAround(code, 'setStep(counterEntryStep(session));', 0, 1500);
    expect(reset).toContain("setScanPhase('IDLE');");
  });
});
