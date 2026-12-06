import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import { codeOnly } from './testing/sourceGuards';

/**
 * 候補（車号・顧客名）から客を選んだら<b>その場で選ぶ</b>（大王 2026-09-27 00:2x 問答卡「点谁就选谁」）。
 *
 * <p>09-26 に入れた「お名前を伺って一致しました」の確認（#314）は撤去した。代わりの保険は
 * <b>G6（#324）</b>: 手で選んだ人と証件で確かめた人が違えば<b>保存そのものを後端が断る</b>。
 * だから確認を外しても、取り違えた客のまま伝票が保存されることは無い —— この守衛はその 2 つを並べて固定する。</p>
 */
describe('候補から選ぶ —— 確認なしで選び、取り違えは保存で止める', () => {
  function dropdownBlock(refName: string): string {
    const start = slipFormSrc.indexOf(`ref={${refName}}`);
    expect(start, `${refName} の候補が見つからない`).toBeGreaterThan(-1);
    return slipFormSrc.slice(start, slipFormSrc.indexOf('/>', start));
  }

  it('車号の候補・顧客名の候補とも、選んだら正規の selectCustomer へ直接行く', () => {
    // 通常候補は同じ正規関数へ直行。明示的な証件訂正の文脈だけ第三引数に添える。
    for (const ref of ['plateDropdownRef', 'nameDropdownRef']) {
      expect(dropdownBlock(ref)).toMatch(/onSelect=\{\(customer, intent\) => \{ void selectCustomer\(customer, \{ \.\.\.intent, pickedFromCandidates: true \}, documentRechooseRef\.current\); \}\}/);
    }
  });

  it('「お名前を伺って一致しました」の確認は戻さない', () => {
    expect(slipFormSrc).not.toContain('slip.manualPick.');
    expect(slipFormSrc).not.toContain('pickCustomerManually');
    expect(slipFormSrc).not.toContain('needsManualNameConfirm');
  });

  it('🔴 G6 の保険は残っている: 保存の要求は受付を名乗り、後端が「証明書の人 ≠ 選んだ顧客」を断れる', () => {
    const code = codeOnly(slipFormSrc);
    expect(code).toMatch(/counterSessionId:\s*savedProfileId\s*\?\?\s*counterSessionIdForSave\(fresh,\s*currentTab,\s*collectedCounterSessionIdRef\.current\)/);
    expect(code).toContain('const saveVerifiedOther = counterIdentityMismatchVerifiedId(err);');
    expect(code).toContain('await markCounterVerifiedOther(saveVerifiedOther)');
  });
  it('G6 接線の変異対照: コメントだけ・誤った他tabの要求は通さない', () => {
    const request = /counterSessionId:\s*savedProfileId\s*\?\?\s*counterSessionIdForSave\(fresh,\s*currentTab,\s*collectedCounterSessionIdRef\.current\)/;
    const code = codeOnly(slipFormSrc);
    expect(code).toMatch(request);
    expect(code.replace(request, 'counterSessionId: counterSessionIdForSave(fresh, otherTab, null)')).not.toMatch(request);
    expect(codeOnly('// counterSessionId: savedProfileId ?? counterSessionIdForSave(fresh, currentTab, collectedCounterSessionIdRef.current)')).not.toMatch(request);
  });
});
