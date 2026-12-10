import { describe, expect, it } from 'vitest';
import src from './CounterTabletPage.tsx?raw';

/** 特典の新版の 2 分の無操作（裁定 353）の接線（頁には描画テストが無いので源を読む・Codex #60） */
describe('CounterTabletPage: 特典の新版を 2 分の無操作で閉じる', () => {
  it('母数: 頁の源を読めている', () => { expect(src.length).toBeGreaterThan(100_000); });

  it('閉じた受付と明細の版を覚えてから finish（輪詢が同じ受付を拾い直して画面が戻らない）・10 分の片付けの印は使わない', () => {
    const at = src.indexOf("trackCounterUx('TAP', 'perk-new-idle-close');");
    expect(at).toBeGreaterThan(0);
    const body = src.slice(at, src.indexOf('finish();', at) + 'finish();'.length);
    expect(body).toContain('perkIdleClosedRef.current = { id: perkIdleSession, rev: perkIdleRev };');
    expect(body).not.toContain('clearedSessionRef');
  });

  it('輪詢は版と再表示の印まで見て拾うか決める（PC が直して送り直した・「再表示」を押した同じ受付はまた出る）', () => {
    expect(src).toContain('perkNewIgnoreIdleClosed(perkIdleClosedRef.current, res.session.id, perkNewShowKey(res.session.displayJson))');
    expect(src).toContain('const perkIdleRev = perkNewShowKey(session?.displayJson);');
  });

  it('「確定する」の知らせに「この後すぐ新版が出て、まだ選んでいない」を添える（紙が先の店で、隙間に 30 秒が走らない）', () => {
    const at = src.indexOf('await confirmCounterSession(');
    expect(at).toBeGreaterThan(0);
    expect(src.slice(at, src.indexOf('sent = true;', at))).toContain('perkNewPending && splitDrinkSessionId === session.id');
  });
});
