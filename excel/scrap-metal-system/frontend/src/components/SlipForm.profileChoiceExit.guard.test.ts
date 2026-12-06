import { describe, expect, it } from 'vitest';

const sources = import.meta.glob('./SlipForm.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const form = Object.values(sources)[0] ?? '';

/**
 * 🔴 「当前不能重新选择此订单的资料」の赤帯には必ず出口を付ける（大王 2026-10-07・Q-20261007-13）。
 * 判断は純関数 `profileChoiceExitFor`（テスト済み）。ここは「止める 2 か所が出口を立て、赤帯の横に 2 つの釦が在り、
 * 『受付資料を使わずに続ける』が 2 度押しで受付を放す」ことだけを固定する。
 */
describe('SlipForm: 「資料を選び直せない」の出口の接線', () => {
  it('母数: 画面のソースを読めている', () => {
    expect(form.length).toBeGreaterThan(100_000);
    expect(form).toContain("t('transactionProfileChoice.readOnly')");
  });

  it('止める 2 か所（保存済みの控えが合わない／受付が選び直しを許さない）が、赤帯の前に出口を立てる', () => {
    expect(form).toContain('setProfileChoiceExit(profileChoiceExitFor(savedProfileId, null))');
    expect(form).toContain('setProfileChoiceExit(profileChoiceExitFor(fresh.id, context))');
    // 出口を立てた後で赤帯を出す（順序が逆でも描画は同じだが、立てずに markError だけの形へ戻さない）
    const stale = form.indexOf('setProfileChoiceExit(profileChoiceExitFor(savedProfileId, null))');
    expect(form.indexOf("markError(tabId,t('transactionProfileChoice.readOnly')); return false;", stale)).toBeGreaterThan(stale);
  });

  it('赤帯の横に「もう一度確認」と「受付の資料を使わずに続ける」が出る（赤帯の文言が readOnly のときだけ）', () => {
    expect(form).toContain("profileChoiceExit && tab.errorMessage === t('transactionProfileChoice.readOnly')");
    expect(form).toContain('data-testid="profile-choice-recheck"');
    expect(form).toContain('data-testid="profile-choice-detach"');
  });

  it('「使わずに続ける」は 2 度押しで、受付を捨てて・参照を外して・赤帯を下ろす', () => {
    const at = form.indexOf('const detachProfileChoiceReception = () => {');
    expect(at).toBeGreaterThan(0);
    const body = form.slice(at, at + 1800);
    expect(body).toContain('if (!profileChoiceDetachArmed) { setProfileChoiceDetachArmed(true); return; }');
    for (const must of ['discardCounter(exit.sessionId)', 'collectedCounterSessionIdRef.current = null', 'savedProfileSessionRef.current = null',
      'transactionProfileChoice: undefined', 'clearError(tabId)']) expect(body, must).toContain(must);
    expect(body.indexOf('profileChoiceDetachArmed) {')).toBeLessThan(body.indexOf('discardCounter(exit.sessionId)'));
  });

  it('「もう一度確認」は受付を読み直して赤帯を下ろす（待てば直るものはこれで直る）', () => {
    const at = form.indexOf('const recheckProfileChoice = async () => {');
    expect(at).toBeGreaterThan(0);
    const body = form.slice(at, at + 900);
    expect(body).toContain('getCounterSession(exit.sessionId)');
    expect(body).toContain('clearError(tabId)');
  });
});
