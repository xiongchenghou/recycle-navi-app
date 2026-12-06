import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';

/**
 * 下書きに回った保存を「保存成功」と扱わない形を SlipForm の字面で固定する（BOARD #13）。
 *
 * <p>本番 2026-09-25: 受付の身元が AMBIGUOUS のまま「印刷・出納帳へ記入」を押すと、下書きには保存されたのに
 * 実行側が進んで「保存に失敗しました」を出し、もう一度押すと保存そのものを飛ばして理由を二度と言わなかった。
 * 判断は `utils/slipSaveGate.ts`（単体で固定）、ここは「呼び出し側がそれを使っているか」だけを見る。</p>
 */
function body(name: string): string {
  const start = slipFormSrc.indexOf(`const ${name} = useCallback(`);
  expect(start, `${name} が見つからない`).toBeGreaterThan(0);
  const end = slipFormSrc.indexOf('\n  }, [', start);
  expect(end).toBeGreaterThan(start);
  return slipFormSrc.slice(start, end);
}

describe('SlipForm の保存の門', () => {
  it('performSave は未編集でも下書きのタブなら検査をやり直す（isDirty だけで帰らない）', () => {
    const src = body('performSave');
    expect(src).toMatch(/if \(canSkipSave\(currentTab\)\) return saveReachedSlip\(currentTab\);/);
    expect(src).not.toMatch(/!currentTab\.isDirty\s*\|\|\s*currentTab\.saving\)\s*return;/);
  });

  it('handleManualSave は「伝票になったか」を返す（true 固定に戻さない）', () => {
    const src = body('handleManualSave');
    expect(src).not.toMatch(/await performSave\(\);\s*return true;/);
    const cached = src.slice(src.indexOf('if (canSkipSave(currentTab))'), src.indexOf('const mismatch ='));
    expect(cached).toMatch(/currentCounterIdentitySessionId\(\) && !isLockedVisualState\(getVisualState\(currentTab\)\)/);
    expect(cached).toContain('return performSave();');
    expect(cached).toContain('return reachedSlip();');
    expect(cached).not.toMatch(/return true;/);
    expect(src).toMatch(/const saved = await performSave\(\);\s*return !!saved && !plateInputBlocked\(\) && reachedSlip\(\);/);
    // 取引区分の確認後の再開も、下書き止まりなら続けない
    expect(src).toMatch(/if \(!saved \|\| plateInputBlocked\(\) \|\| !reachedSlip\(\)\) return;\s*opts\?\.resume\?\.\(\);/);
    expect(src).toMatch(/saveReachedSlip\(/);
  });

  it('未編集受付もfresh負状態門を通し、正常時は再保存・収下へ回らず保存結果を使う', () => {
    const src = body('performSave');
    const read = src.indexOf('await getCounterSession(identitySessionId)');
    const negative = src.indexOf('counterDocumentChoiceBlocksSave(fresh, currentTab)');
    const cached = src.indexOf('if (canSkipSave(currentTab)) return saveReachedSlip(currentTab);', negative);
    expect(read).toBeGreaterThan(-1);
    expect(negative).toBeGreaterThan(read);
    expect(cached).toBeGreaterThan(negative);
    expect(src.slice(negative, cached)).toMatch(/await saveAsDraft\([^;]+;\s*return false;/);
    expect(cached).toBeLessThan(src.indexOf('counterAutoCollect(fresh, currentTab)'));
  });

  it('handlePrint は下書きのタブでも保存（＝検査）を通してから印刷へ進む', () => {
    const src = body('handlePrint');
    expect(src).toMatch(/!canSkipSave\(currentTab\) && !isLockedVisualState/);
  });

  /* 本番 2026-10-14 No.101251: 保存（新規）は通ったのに、保存直後の「印刷」で受付の氏名・住所の控えが
     伝票版に合わず止まり、saveAsDraft へ落ちて「已保存的单据无法退回草稿」を出した。2 回目の押下は保存の門の
     自動決定（POST transaction-profile-choice → PUT）を通って刷れた。印刷も同じ門を通し、下書きへは落とさない。 */
  it('handlePrint の受付門は保存の門（自動決定つき）を通し、下書きへ落とさない', () => {
    const src = body('handlePrint');
    const gate = src.indexOf('if (counterDocumentChoiceBlocksSave(fresh, currentTab) && !counterProfileChoiceSavesWithFallback(fresh)) {');
    expect(gate, '印刷の受付門が見つからない').toBeGreaterThan(0);
    const branch = src.slice(gate, src.indexOf('counterAutoCollect(fresh, currentTab)', gate));
    expect(branch).not.toContain('saveAsDraft(');
    expect(branch).toMatch(/if \(!await handleManualSave\(\)\) return;/);
    // 保存の門を通った後も合わなければ、正しい理由で止める
    expect(branch.indexOf('counterDocumentChoiceBlocksSave(fresh, currentTab)', 10)).toBeGreaterThan(branch.indexOf('handleManualSave'));
    expect(branch).toContain("markError(tabId, t('counterStrip.documentChoice.saveBlocked'))");
  });

  it('保存済みの伝票は受付門で下書きへ回さず、受付の理由をそのまま出す', () => {
    const src = body('performSave');
    const negative = src.lastIndexOf('counterDocumentChoiceBlocksSave(fresh, currentTab)');
    const draft = src.indexOf("await saveAsDraft([t('counterStrip.documentChoice.saveBlocked')]);", negative);
    expect(draft).toBeGreaterThan(negative);
    expect(src.slice(negative, draft)).toMatch(/if \(currentTab\.savedSlipId\) \{\s*markError\(tabId, t\('counterStrip\.documentChoice\.saveBlocked'\)\);\s*return false;\s*\}/);
  });
});
