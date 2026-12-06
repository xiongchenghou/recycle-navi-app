import { describe, expect, it } from 'vitest';

const sources = import.meta.glob('./SlipForm.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const form = Object.values(sources)[0] ?? '';

/**
 * 🔴 PC の操作員の明示選択は iPad の法人選択に負けない（大王 2026-10-07・Q-20261007-06）。
 * 判断は純関数 `operatorPickOverridesParty`（テスト済み）。ここは「接線が 4 か所に在る」ことだけを固定する。
 * 1 つでも外れると、同じ車号の「公司客户＋個人」でどちらを選んでも法人名へ戻される事故が再発する。
 */
describe('SlipForm: 操作員の明示選択を守る接線', () => {
  it('母数: 画面のソースを読めている', () => {
    expect(form.length).toBeGreaterThan(100_000);
    expect(form).toContain('applyCustomerSelection');
  });

  it('①候補から選んだとき operatorPickedCustomerId を印す', () => {
    expect(form).toContain('operatorPickedCustomerId: c.id');
  });

  it('②受付条の巡回: 法人の上書きの前に印を見て、上書きせず一度だけ「iPad で会社 X を申告」と言う', () => {
    const at = form.indexOf('operatorPickOverridesParty(current)');
    expect(at).toBeGreaterThan(0);
    const company = form.indexOf('updateFields(tabId, { customerId: undefined, operatorPickedCustomerId: undefined, customerName: companyName');
    expect(company).toBeGreaterThan(at);
    expect(form).toContain("t('slip.customerIdentity.companyDeclaredOnIpad'");
  });

  it('③④保存時: 法人への付け替えと「新しい会社」の下書き止めは、操作員の選択が有効なら通らない', () => {
    expect(form).toContain('const operatorKeepsPick = operatorPickOverridesParty(currentTab)');
    expect(form).toContain('!operatorKeepsPick && fresh.partyProfileConfirmed && fresh.partyConfirmedCustomerId == null');
    expect(form).toContain('!operatorKeepsPick && fresh.partyConfirmedCustomerId != null && currentTab.customerId !== fresh.partyConfirmedCustomerId');
  });
});
