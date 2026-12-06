import { describe, it, expect } from 'vitest';
import SlipFormSource from './SlipForm.tsx?raw';
import { codeOnly } from '../utils/testing/sourceGuards';

/**
 * 続き伝票（BOARD #34）の保存の配線を字面で固定する。開単頁は描画テストが薄く、
 * ここが外れても例外もテスト失敗も出ない（2026-09-26 の実測で 2 つとも一度外れた）。
 */
describe('開単頁: 続き伝票の保存の配線', () => {
  const code = codeOnly(SlipFormSource);

  it('🔴 作廃の世代は finishContinuation で持つ —— updateFields で書くと保存直後の伝票が「未保存」に見える', () => {
    expect(code).toMatch(/finishContinuation\(tabId, segments\.length, \{[\s\S]*?\}, voided\.length > 0\)/);
    expect(code).not.toMatch(/updateFields\(tabId, \{\s*continuationVoidCount/);
  });

  it('1 枚目の応答は 1 枚目の行だけへ書き戻す（新規・更新の両方）', () => {
    expect(code.match(/rowIndexes: firstRowIndexes,/g)?.length).toBe(2);
  });

  it('保存が先・収下が後の便も、束の全枚を同じ受付へ結ぶ（1 枚目だけにしない）', () => {
    const start = code.indexOf('const handleCounterCollected');
    const handler = code.slice(start, code.indexOf('}, [', start));
    expect(handler).toContain('groupSlipsOfTab(');
    expect(handler).toContain('startCounterLinkForGroup(group.map(g => g.id))');
  });

  it('続きの枚で後端が「証明書の人と違う顧客」で断ったら、1 枚目と同じ案内へ回す（#324・残りの枚は作らない）', () => {
    expect(code).toMatch(/saveContinuationSlips\([\s\S]*?const contVerifiedOther = counterIdentityMismatchVerifiedId\(err\);\s*if \(contVerifiedOther != null\) \{\s*await markCounterVerifiedOther\(contVerifiedOther\);\s*return false;/);
  });

  it('本人確認書の釦へ束を渡す（台帳は 1 枚 1 行）', () => {
    expect(code).toMatch(/<HonninKakuninButton[\s\S]*?group=\{groupSlipsOfTab\(tab\)\}/);
  });
});
