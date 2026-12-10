import { describe, expect, it } from 'vitest';
import src from './CounterTabletPage.tsx?raw';

/** 特典の新版の 2 分の無操作（裁定 353）の接線（頁には描画テストが無いので源を読む・Codex #60） */
describe('CounterTabletPage: 特典の新版を 2 分の無操作で閉じる', () => {
  it('母数: 頁の源を読めている', () => { expect(src.length).toBeGreaterThan(100_000); });

  it('閉じた受付を片付けた受付として覚えてから finish（輪詢が同じ受付を拾い直して画面が戻らない）', () => {
    const at = src.indexOf("trackCounterUx('TAP', 'perk-new-idle-close');");
    expect(at).toBeGreaterThan(0);
    const body = src.slice(at, src.indexOf('finish();', at) + 'finish();'.length);
    expect(body).toContain('clearedSessionRef.current = perkIdleSession;');
  });
});
