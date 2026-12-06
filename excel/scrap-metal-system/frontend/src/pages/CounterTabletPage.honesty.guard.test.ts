import { describe, expect, it } from 'vitest';
import pageSrc from './CounterTabletPage.tsx?raw';

/**
 * /evolve OCR 受付 v1 A1・A2 の接線（この頁は描画テストが薄いので、判断は utils/counterTabletHonesty.ts・ここは配線だけ）。
 */
describe('CounterTabletPage: 出来なかったことを黙らない配線', () => {
  it('母数: 頁の原文が読めている', () => {
    expect(pageSrc.length).toBeGreaterThan(50_000);
  });

  it('🔴 A2: 「私ではありません」は sendNotMe を通し、届かなければ「送れませんでした」の面を出す（catch して finish に戻さない）', () => {
    const start = pageSrc.indexOf('const handleNotMe = useCallback');
    expect(start).toBeGreaterThan(0);
    const body = pageSrc.slice(start, pageSrc.indexOf('}, [session, finish]);', start));
    expect(body).toMatch(/sendNotMe\(/);
    expect(body).toMatch(/setNotMeFailedFor\(id\)/);
    expect(body).not.toMatch(/catch\s*\{[^}]*\}\s*finish\(\)/);
    expect(pageSrc).toMatch(/counterTablet\.notMe\.failedTitle/);
  });

  it('🔴 A1: 受付ループの失敗を数え、見出しへ linkNotice として渡す', () => {
    expect(pageSrc).toMatch(/counterLinkUnstable\(consecutiveFailures\)\) setLinkUnstable\(true\)/);
    expect(pageSrc).toMatch(/linkNotice=\{face === 'serving' && linkUnstable \?/);
    expect(pageSrc).toMatch(/data-testid="counter-link-unstable"/);
  });
});
