import { describe, expect, it } from 'vitest';
import { counterCustomerSwap, counterKindSwitchable, counterSentParty, type CounterSwapInput } from './counterCustomerSwap';

const live = { id: 's1', mode: 'PURCHASE' as const, status: 'IN_PROGRESS' as const, customerId: 1 };
const sent = { customerId: 1, name: '仮名 太郎', corporate: false, contactId: null };
const base: CounterSwapInput & { who: string } = {
  slipType: 'PURCHASE', slipFinished: false, managementOnly: false, live, sessionId: 's1', sent,
  customerId: 1, customerName: '仮名 太郎', operatorPickedCustomerId: 1, pendingKind: null, driver: null, who: '仮名 太郎',
};
const toB = { customerId: 2, customerName: '見本 花子', operatorPickedCustomerId: 2 };

describe('counterCustomerSwap: お客様の切替', () => {
  it('同じ客なら勧めない', () => expect(counterCustomerSwap(base)).toBeNull());

  it('操作員が別の客を選んだら、iPad の客からその客へ', () => {
    expect(counterCustomerSwap({ ...base, ...toB })).toEqual({ reason: 'CUSTOMER', from: '仮名 太郎', to: '見本 花子' });
  });

  it('機械が入れた客では勧めない', () => {
    expect(counterCustomerSwap({ ...base, ...toB, operatorPickedCustomerId: undefined })).toBeNull();
    expect(counterCustomerSwap({ ...base, ...toB, operatorPickedCustomerId: 1 })).toBeNull();
  });

  it.each([
    ['署名済み', { signedAt: '2026-12-21T10:00:00' }],
    ['受け取り済み', { collectedAt: '2026-12-21T10:00:00' }],
    ['伝票に結んだ', { slipId: 9 }],
    ['中断中', { status: 'SUSPENDED' as const }],
    ['取り消し済み', { status: 'CANCELLED' as const }],
    ['完了', { status: 'COMPLETED' as const }],
    ['販売の受付', { mode: 'SALE' as const }],
    ['別の受付を読んでいる', { id: 's0' }],
  ])('%sの受付では勧めない', (_label, patch) => {
    expect(counterCustomerSwap({ ...base, ...toB, live: { ...live, ...patch } })).toBeNull();
  });

  it('販売伝票・終わった伝票・管理だけの受付・まだ読めていない受付では勧めない', () => {
    expect(counterCustomerSwap({ ...base, ...toB, slipType: 'SALE' })).toBeNull();
    expect(counterCustomerSwap({ ...base, ...toB, slipFinished: true })).toBeNull();
    expect(counterCustomerSwap({ ...base, ...toB, managementOnly: true })).toBeNull();
    expect(counterCustomerSwap({ ...base, ...toB, live: null })).toBeNull();
  });

  it('iPad の客が証件や会社選びでもうその客になっていれば勧めない', () => {
    expect(counterCustomerSwap({ ...base, ...toB, live: { ...live, customerId: 2 } })).toBeNull();
    expect(counterCustomerSwap({ ...base, ...toB, live: { ...live, partyConfirmedCustomerId: 2 } })).toBeNull();
  });

  it('証件から引き当てた候補の中から選んだだけなら勧めない（同じ人）', () => {
    const resolution = (extra: object) => JSON.stringify({ outcome: 'AMBIGUOUS', candidates: [], hints: [], reason: '', ...extra });
    for (const extra of [{ candidates: [2, 3] }, { hints: [2] }, { customerId: 2 }]) {
      expect(counterCustomerSwap({ ...base, ...toB, live: { ...live, identityResolution: resolution(extra) } })).toBeNull();
    }
    expect(counterCustomerSwap({ ...base, ...toB, live: { ...live, identityResolution: resolution({ candidates: [7] }) } }))
      .toMatchObject({ reason: 'CUSTOMER' });
  });

  it('名前なしで渡した受付は、客が何も入れていない間だけ勧める', () => {
    const anonymous = { ...base, ...toB, sent: { ...sent, customerId: null, name: '' }, who: '12-34', live: { ...live, customerId: undefined } };
    expect(counterCustomerSwap(anonymous)).toEqual({ reason: 'CUSTOMER', from: '12-34', to: '見本 花子' });
    expect(counterCustomerSwap({ ...anonymous, live: { ...anonymous.live, intakeId: 5 } })).toBeNull();
    expect(counterCustomerSwap({ ...anonymous, live: { ...anonymous.live, profileConfirmedAt: '2026-12-21T10:00:00' } })).toBeNull();
  });

  it('主档の客を外して新しい名前を打ったら勧める。空にしただけ・客が会社を確かめた受付では勧めない', () => {
    const typed = { ...base, customerId: null, customerName: '新規 一郎', operatorPickedCustomerId: undefined };
    expect(counterCustomerSwap(typed)).toEqual({ reason: 'CUSTOMER', from: '仮名 太郎', to: '新規 一郎' });
    expect(counterCustomerSwap({ ...typed, customerName: '  ' })).toBeNull();
    expect(counterCustomerSwap({ ...typed, live: { ...live, partyProfileConfirmed: true } })).toBeNull();
  });

  it('新しいお客様の名前を打ち直しただけでは勧めない', () => {
    expect(counterCustomerSwap({ ...base, sent: { ...sent, customerId: null }, live: { ...live, customerId: undefined },
      customerId: null, customerName: '仮名 次郎', operatorPickedCustomerId: undefined })).toBeNull();
  });
});

describe('counterCustomerSwap: 区分と司機', () => {
  it('個人↔法人を押し直したら勧める。同じ側（個人事業主など）なら勧めない', () => {
    expect(counterCustomerSwap({ ...base, pendingKind: 'CORPORATE' })).toMatchObject({ reason: 'KIND', to: 'CORPORATE' });
    expect(counterCustomerSwap({ ...base, sent: { ...sent, corporate: true }, pendingKind: 'INDIVIDUAL' })).toMatchObject({ reason: 'KIND', to: 'INDIVIDUAL' });
    expect(counterCustomerSwap({ ...base, pendingKind: 'SOLE_PROPRIETOR' })).toBeNull();
  });

  it('法人で客户名が空なら勧めない・会社を待っている受付と客が確かめた会社は触らない', () => {
    const nameless = { ...base, sent: { ...sent, customerId: null }, customerId: null, customerName: '', live: { ...live, customerId: undefined } };
    expect(counterCustomerSwap({ ...nameless, pendingKind: 'CORPORATE' })).toBeNull();
    expect(counterCustomerSwap({ ...base, pendingKind: 'CORPORATE', live: { ...live, awaitingPcCompany: true } })).toBeNull();
    expect(counterCustomerSwap({ ...base, pendingKind: 'CORPORATE', live: { ...live, partyProfileConfirmed: true } })).toBeNull();
  });

  const corporate = { ...base, sent: { ...sent, corporate: true, contactId: 10, contactName: '司機 甲' } };
  const driver = { customerId: 1, id: 11, name: '司機 乙' };
  it('司機を選び直したら、前の司機から新しい司機へ', () => {
    expect(counterCustomerSwap({ ...corporate, driver })).toEqual({ reason: 'DRIVER', from: '司機 甲', to: '司機 乙' });
    expect(counterCustomerSwap({ ...corporate, driver: { ...driver, id: 10 } })).toBeNull();
    expect(counterCustomerSwap({ ...corporate, driver: { ...driver, customerId: 99 } })).toBeNull();
    expect(counterCustomerSwap({ ...base, driver })).toBeNull(); // 個人の受付
  });

  it('司機なしで渡した受付は、客が何も入れていない間だけ勧める', () => {
    const open = { ...corporate, sent: { ...corporate.sent, contactId: null, contactName: null }, driver };
    expect(counterCustomerSwap(open)).toMatchObject({ reason: 'DRIVER', to: '司機 乙' });
    expect(counterCustomerSwap({ ...open, live: { ...live, intakeId: 5 } })).toBeNull();
  });
});

describe('再読込で渡した中身を失ったとき', () => {
  it('証件の前なら受付行から組んで客の切替だけ勧める。区分・司機は開けない', () => {
    const reloaded = { ...base, sent: null };
    expect(counterCustomerSwap({ ...reloaded, ...toB })).toMatchObject({ reason: 'CUSTOMER', from: '仮名 太郎' });
    expect(counterCustomerSwap({ ...reloaded, pendingKind: 'CORPORATE' })).toBeNull();
    expect(counterKindSwitchable(reloaded)).toBe(false);
  });
  it('証件を読ませた後は組まない（引き当てで変わった id と区別できない）', () => {
    expect(counterSentParty(null, { ...live, intakeId: 5 }, 'A')).toBeNull();
    expect(counterSentParty(null, { ...live, customerId: undefined }, 'A')).toBeNull();
  });
});

describe('counterKindSwitchable', () => {
  it('署名の前・同じ客なら開ける。客を替えた後と署名の後は開けない', () => {
    expect(counterKindSwitchable(base)).toBe(true);
    expect(counterKindSwitchable({ ...base, customerId: 2 })).toBe(false);
    expect(counterKindSwitchable({ ...base, live: { ...live, signedAt: '2026-12-21T10:00:00' } })).toBe(false);
  });
});
