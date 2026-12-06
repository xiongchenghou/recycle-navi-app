import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import storeSrc from '../stores/useSlipTabStore.ts?raw';
import tabStateSrc from './slipTabState.ts?raw';

/**
 * 🔴 再読込で戻った「受け取った・未結び付け」の受付を保存で結ぶ／伝票を消したら前の客の受付を放す（0 の決定 2026-09-27）。
 * 判断は `counterTabReset.ts`。ここは配線だけを見る（復元は非同期の読みの後で、画面の層では観測しにくい）。
 */
describe('受付の復元と「伝票を消した」の配線', () => {
  it('🔴 復元した受付が受け取り済み・未結び付けなら「受け取った受付」として持つ（保存の結び付けの材料）', () => {
    const start = slipFormSrc.indexOf('const live = await listCounterSessionsByTab(tabId);');
    expect(start).toBeGreaterThan(-1);
    const end = slipFormSrc.indexOf('const readCounterCustomer', start);
    const block = slipFormSrc.slice(start, end);
    expect(block).toContain('if (!counterSessionDiscarded(s.id) && counterRestoredAsCollected(s) && collectedCounterSessionIdRef.current == null)');
    expect(block).toContain('collectedCounterSessionIdRef.current = s.id;');
    expect(block).toContain('collectedCounterSessionRef.current = s;');
  });

  it('🔴 伝票を消す 3 つの入口（新規・リセット・タブのリセット）が同じ合図を立てる', () => {
    // 新規＝resetTabToNew、リセットとタブのリセット＝buildTabResetPatch
    expect(storeSrc).toMatch(/resetTabToNew: \(tabId, operatorName\) => \{[\s\S]*?counterResetAt: Date\.now\(\)/);
    expect(tabStateSrc).toMatch(/export function buildTabResetPatch\(\)[\s\S]*?counterResetAt: Date\.now\(\)/);
    expect(slipFormSrc).toContain('}, [tab?.counterResetAt, tabId, counterSession?.managementOnly, discardCounter, t]);');
    expect(slipFormSrc).toContain("if (action === 'RELEASE') discardCounter(s.id)");
  });

  it('🔴 再読込の復元は、車号・顧客が違う前の客の受付をタブへ戻さない（現場 1624・MOHAMMED）', () => {
    expect(slipFormSrc).toContain('if (!counterRestoredBelongsToTab(session, current)) return false;');
  });

  it('🔴 リセットは受け取った受付の控えを先に消さない（「閉じる」の後でも前の客を放せるように）', () => {
    // 「閉じる」は最新の読みを消す。ここで控えまで先に消すと、合図の側が KEEP と読み、
    // 前の客の受付がタブに残って再読込で戻り、次の客の伝票へ結び付く。
    const start = slipFormSrc.indexOf('const doReset = useCallback(() => {');
    expect(start).toBeGreaterThan(-1);
    const end = slipFormSrc.indexOf('updateFields(tabId, buildTabResetPatch());', start);
    expect(end).toBeGreaterThan(start);
    const beforePatch = slipFormSrc.slice(start, end);
    expect(beforePatch).not.toContain('collectedCounterSessionIdRef.current = null');
    expect(beforePatch).not.toContain('collectedCounterSessionRef.current = null');
    // 管理だけの受付の枝でも、従来どおり控えは外す（結び付けの材料を残さない）
    expect(slipFormSrc).toMatch(/if \(counterSession\?\.managementOnly\) \{\s*collectedCounterSessionIdRef\.current = null;\s*collectedCounterSessionRef\.current = null;/);
  });
});
