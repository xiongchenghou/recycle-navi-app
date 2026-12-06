import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import newSlipSrc from '../pages/NewSlip.tsx?raw';

/**
 * 🔴 新しい会社を作る入口は 3 つ（保存時の自動登録・顧客登録ボタン・一括保存）。判断は 1 か所
 * （`registrationDuplicate.ts`）でも、入口のどれか 1 つが通らなければ重複はそこから生える（BOARD #98 ⑤）。
 * 3 つとも「作る直前に同じ登録番号を探す」を通ることを配線で固定する。
 */
function createSites(src: string): number[] {
  const out: number[] = [];
  let i = src.indexOf('customerApi.create(newCustomerPayload(');
  while (i !== -1) { out.push(i); i = src.indexOf('customerApi.create(newCustomerPayload(', i + 1); }
  return out;
}

describe('登録番号の重複確認の配線', () => {
  it('SlipForm の作成 2 か所（自動登録・登録ボタン）は、作る手前で registrationClear を通る', () => {
    const sites = createSites(slipFormSrc);
    expect(sites).toHaveLength(2);
    // 1 つ目（保存処理）は performSave の中、2 つ目（登録ボタン）は 1 つ目より後ろ。
    // それぞれ「直前の区切りより後ろ・作成より前」に registrationClear が在ること
    const floors = [slipFormSrc.indexOf('const performSave = useCallback('), sites[0]];
    sites.forEach((at, n) => {
      const gate = slipFormSrc.lastIndexOf('registrationClear(newCustomerPayload(', at);
      expect(floors[n], 'performSave が見つからない').toBeGreaterThan(-1);
      expect(gate, `作成の手前に registrationClear が無い（位置 ${at}）`).toBeGreaterThan(floors[n]);
    });
  });

  it('一括保存（NewSlip）も作る手前で探し、あれば止める（選ぶ画面が無いのでタブのエラーにする）', () => {
    const sites = createSites(newSlipSrc);
    expect(sites).toHaveLength(1);
    const before = newSlipSrc.slice(Math.max(0, sites[0] - 1800), sites[0]);
    expect(before).toMatch(/findByInvoiceRegistration\(/);
    expect(before).toMatch(/throw new SlipCustomerResolutionError\(t\('slip\.registrationDuplicate\.batchBlocked'\)\)/);
  });

  it('候補から使うときも通常の選択と同じ口径（車号が合う／空なら車牌詳細を入れ、違えば入れない・大王 10-08）。「保つ」フラグは付けない', () => {
    expect(slipFormSrc).toMatch(/onUse=\{\(customer\) => \{ setRegistrationDuplicate\(null\); void selectCustomer\(customer\); \}\}/);
    expect(slipFormSrc).not.toMatch(/setRegistrationDuplicate\(null\); void selectCustomer\(customer, \{ preserveVehicleDetails/);
  });

  it('伝票を消したら「それでも新しく登録」の決定を忘れる（次の伝票で同じ番号の確認を飛ばさない）', () => {
    expect(slipFormSrc).toMatch(/registrationDecidedRef\.current = null;\s*setRegistrationDuplicate\(null\);\s*\}, \[tab\?\.counterResetAt\]\);/);
  });
});
