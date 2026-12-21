import { describe, expect, it } from 'vitest';
import src from './CounterTabletPage.tsx?raw';

/** G4・G5 の接線（頁には描画テストが無いので源を読む） */
describe('CounterTabletPage の G4・G5 接線', () => {
  it('母数: 頁の源を読めている', () => { expect(src.length).toBeGreaterThan(100_000); });

  it('G4: 完了の面は CounterDoneFace・中身は finish の瞬間の受付から', () => {
    expect(src).toContain("{face === 'done' && <CounterDoneFace view={doneView} />}");
    expect(src).toMatch(/const finish = useCallback\(\(\) => \{[\s\S]{0,400}?\n\s+setDoneView\(counterDoneView\(doneInputRef\.current\)\);/);
    expect(src).toContain("if (session) doneInputRef.current = { sale: display.mode === 'SALE', keyedPhone: phoneKeyedFor.current === session.id, pay: counterDrinkPay(session.displayJson) };");
    expect(src).toContain('if (value.trim()) phoneKeyedFor.current = session?.id ?? null;');
  });

  it('G5: 「2 / 4」の数字は出さず、帯の段の色は状態だけで変える（太さを変えない）', () => {
    expect(src).not.toContain("t('counterTablet.progress'");
    expect(src).toContain('counterRouteSegments(progress).map');
    const li = src.slice(src.indexOf('counterRouteSegments(progress).map'), src.indexOf('</ol>'));
    expect(li).toContain('h-10');
    expect(li).not.toMatch(/font-bold/);
  });
});
