import { describe, expect, it } from 'vitest';
import type { CounterSession } from '../api/counter';
import { accountSwapFace, accountSwapLeadsTo, accountSwapOf, accountSwapPending, paymentOnAccountSwap, paymentOnReturnToOriginal, paymentOnSwapToDocument,
  type AccountSwapMemo } from './counterAccountSwap';

const SHA = 'a'.repeat(64);
const session = (identity: unknown, customerId = 20) => ({ id: 's1', customerId, intakeId: 5, pcTabKey: 't1', plateNo: '1234',
  identityResolution: JSON.stringify(identity) }) as unknown as CounterSession;
const toDocument = (over: object = {}) => session({ outcome: 'ONE', customerId: 20,
  swappedFrom: { customerId: 10, created: true, version: 'v1', orderName: '山田 太郎', ...over } });
const returned = () => session({ outcome: 'SEPARATE_VISITOR',
  visitor: { version: 'v2', sessionId: 's1', accountId: 10, intakeId: 5, sha256: SHA, pcTabKey: 't1', plateNo: '1234', orderName: '山田 太郎',
    returnedFromDocumentCustomer: true, person: { name: '鈴木 一郎', address: '東京', phone: '090' } },
  documentCustomerResolution: { outcome: 'ONE', customerId: 20, swappedFrom: { customerId: 10, created: true, version: 'v1' } } }, 10);
const memo = (over: Partial<AccountSwapMemo> = {}): AccountSwapMemo => ({ sessionId: 's1', version: 'v1', direction: 'TO_DOCUMENT', created: true,
  originalId: 10, documentId: 20, originalName: '山田 太郎', documentName: '鈴木 一郎', paymentNote: null, ...over });

describe('accountSwapOf', () => {
  it('B へ替えた受付を読む', () => {
    expect(accountSwapOf(toDocument())).toMatchObject({ direction: 'TO_DOCUMENT', originalId: 10, documentId: 20, created: true, version: 'v1', orderName: '山田 太郎' });
  });
  it('A へ戻した受付を読む（A と B の両方が要る）', () => {
    expect(accountSwapOf(returned())).toMatchObject({ direction: 'RETURNED', originalId: 10, documentId: 20, created: true, version: 'v2', orderName: '山田 太郎', visitorName: '鈴木 一郎' });
  });
  it('🔴 替えていない受付（普通の ONE・別の来店者のまま）は名義替えではない', () => {
    expect(accountSwapOf(session({ outcome: 'ONE', customerId: 20 }))).toBeNull();
    const plain = JSON.parse(returned().identityResolution!);
    delete plain.visitor.returnedFromDocumentCustomer;
    expect(accountSwapOf(session(plain, 10))).toBeNull();
    expect(accountSwapOf({ ...toDocument(), identityResolution: '{壊れ' } as CounterSession)).toBeNull();
    expect(accountSwapOf(null)).toBeNull();
  });
});

describe('accountSwapLeadsTo', () => {
  it('🔴 名義替えの行き先だけ true（G6 の切替が付款の規則を通るため）', () => {
    expect(accountSwapLeadsTo(toDocument(), 20)).toBe(true);
    expect(accountSwapLeadsTo(toDocument(), 10)).toBe(false);
    expect(accountSwapLeadsTo(returned(), 10)).toBe(true);
    expect(accountSwapLeadsTo(returned(), 20)).toBe(false);
    expect(accountSwapLeadsTo(session({ outcome: 'ONE', customerId: 20 }), 20)).toBe(false);
    expect(accountSwapLeadsTo(null, 20)).toBe(false);
  });
});

describe('accountSwapPending', () => {
  const swap = accountSwapOf(toDocument());
  it('タブがまだ A で、この版を移していないときだけ true', () => {
    expect(accountSwapPending(swap, { customerId: 10 })).toBe(true);
    expect(accountSwapPending(swap, { customerId: 20 })).toBe(false);
    expect(accountSwapPending(swap, { customerId: 10, accountSwapMemo: memo() })).toBe(false);
    expect(accountSwapPending(swap, { customerId: 99 })).toBe(false);
  });
  it('🔴 保存済みのタブは替えない', () => {
    expect(accountSwapPending(swap, { customerId: 10, savedSlipId: 7 })).toBe(false);
  });
  it('A へ戻す途中で失敗してタブが B のまま → 次の読込で A へ移す', () => {
    expect(accountSwapPending(accountSwapOf(returned()), { customerId: 20, accountSwapMemo: memo() })).toBe(true);
  });
});

describe('付款（大王 11-06 Q2・Q5）', () => {
  it('🔴 替える間に押した付款は押したまま（一言も言わない）', () => {
    expect(paymentOnAccountSwap('TO_DOCUMENT', { paymentMethod: 'MONTHLY' }, { paymentMethod: 'TRANSFER', paymentMethodPicked: true }))
      .toEqual({ paymentMethod: 'TRANSFER', paymentMethodPicked: true, note: null });
    // 月結を押し直しても、それは操作員の決めたこと
    expect(paymentOnAccountSwap('TO_DOCUMENT', { paymentMethod: 'CASH' }, { paymentMethod: 'MONTHLY', paymentMethodPicked: true }))
      .toEqual({ paymentMethod: 'MONTHLY', paymentMethodPicked: true, note: null });
    expect(paymentOnAccountSwap('RETURNED', { paymentMethod: 'CASH' }, { paymentMethod: 'CASH', paymentMethodPicked: true }, memo({ paymentNote: 'TO_CASH' })))
      .toEqual({ paymentMethod: 'CASH', paymentMethodPicked: true, note: null });
    expect(paymentOnAccountSwap('RETURNED', { paymentMethod: 'TRANSFER', paymentMethodPicked: true }, { paymentMethod: 'CASH', paymentMethodPicked: true }, memo({ paymentNote: 'TO_CASH' })))
      .toEqual({ paymentMethod: 'CASH', paymentMethodPicked: true, note: null });
  });
  it('🔴 押していなければ替える前の値から規則どおり（選択の既定が変えた値は見ない）', () => {
    expect(paymentOnAccountSwap('TO_DOCUMENT', { paymentMethod: 'MONTHLY', paymentMethodPicked: true }, { paymentMethod: 'MONTHLY', paymentMethodPicked: true }))
      .toMatchObject({ paymentMethod: 'CASH', note: 'TO_CASH', monthlyPicked: true });
    expect(paymentOnAccountSwap('TO_DOCUMENT', { paymentMethod: 'CASH' }, { paymentMethod: 'MONTHLY' }))
      .toEqual({ paymentMethod: 'CASH', paymentMethodPicked: undefined, note: null });
    expect(paymentOnAccountSwap('RETURNED', { paymentMethod: 'CASH' }, { paymentMethod: 'CASH' }, memo({ paymentNote: 'TO_CASH' })))
      .toMatchObject({ paymentMethod: 'MONTHLY', note: 'BACK_TO_MONTHLY' });
  });
  it('🔴 B へ替えると月結だけ現金へ戻す', () => {
    expect(paymentOnSwapToDocument({ paymentMethod: 'MONTHLY' })).toMatchObject({ paymentMethod: 'CASH', note: 'TO_CASH', monthlyPicked: false });
    expect(paymentOnSwapToDocument({ paymentMethod: 'MONTHLY', paymentMethodPicked: true })).toMatchObject({ paymentMethod: 'CASH', paymentMethodPicked: undefined, note: 'TO_CASH', monthlyPicked: true });
  });
  it.each(['CASH', 'TRANSFER', 'PAY_LATER'])('🔴 %s は動かさない', (paymentMethod) => {
    expect(paymentOnSwapToDocument({ paymentMethod, paymentMethodPicked: true })).toEqual({ paymentMethod, paymentMethodPicked: true, note: null });
  });
  it('🔴 システムが現金へ戻した後で A へ戻すと月結へ戻して一言', () => {
    expect(paymentOnReturnToOriginal({ paymentMethod: 'CASH' }, memo({ paymentNote: 'TO_CASH', monthlyPicked: false })))
      .toEqual({ paymentMethod: 'MONTHLY', paymentMethodPicked: undefined, note: 'BACK_TO_MONTHLY' });
    expect(paymentOnReturnToOriginal({ paymentMethod: 'CASH' }, memo({ paymentNote: 'TO_CASH', monthlyPicked: true })))
      .toMatchObject({ paymentMethod: 'MONTHLY', paymentMethodPicked: true });
  });
  it('🔴 操作員が手で変えていたら A へ戻しても動かさない', () => {
    expect(paymentOnReturnToOriginal({ paymentMethod: 'TRANSFER', paymentMethodPicked: true }, memo({ paymentNote: 'TO_CASH' })))
      .toEqual({ paymentMethod: 'TRANSFER', paymentMethodPicked: true, note: null });
    expect(paymentOnReturnToOriginal({ paymentMethod: 'CASH', paymentMethodPicked: true }, memo({ paymentNote: 'TO_CASH' })))
      .toEqual({ paymentMethod: 'CASH', paymentMethodPicked: true, note: null });
  });
  it('もともと月結でなかった A へ戻しても月結にしない', () => {
    expect(paymentOnReturnToOriginal({ paymentMethod: 'CASH' }, memo())).toMatchObject({ paymentMethod: 'CASH', note: null });
  });
});

describe('accountSwapFace', () => {
  const base = { memo: memo(), tabCustomerId: 20, liveVersion: 'v1', locked: false, saved: false, marks: { dismissed: null, reopened: null } };
  it('替えた直後は条・畳むと小札・小札を押すと条', () => {
    expect(accountSwapFace(base)).toEqual({ show: 'bar', canSwap: true });
    expect(accountSwapFace({ ...base, marks: { dismissed: 'v1', reopened: null } })).toEqual({ show: 'chip', canSwap: true });
    expect(accountSwapFace({ ...base, marks: { dismissed: 'v1', reopened: 'v1' } })).toEqual({ show: 'bar', canSwap: true });
  });
  it('🔴 印刷後・保存後は小札だけ残り釦は消える（後端が拒むので）', () => {
    expect(accountSwapFace({ ...base, locked: true })).toEqual({ show: 'chip', canSwap: false });
    expect(accountSwapFace({ ...base, saved: true })).toEqual({ show: 'chip', canSwap: false });
  });
  it('受付の版が変わった（読み直し待ち）は釦を出さない', () => {
    expect(accountSwapFace({ ...base, liveVersion: 'v9' })).toEqual({ show: 'chip', canSwap: false });
    expect(accountSwapFace({ ...base, liveVersion: null })).toEqual({ show: 'chip', canSwap: false });
  });
  it('🔴 操作員がさらに別の客を選んだら消える・控えが無ければ出さない', () => {
    expect(accountSwapFace({ ...base, tabCustomerId: 99 }).show).toBe('none');
    expect(accountSwapFace({ ...base, memo: undefined }).show).toBe('none');
  });
  it('A へ戻した後は A がタブの客のあいだ出る', () => {
    const back = memo({ direction: 'RETURNED', version: 'v2' });
    expect(accountSwapFace({ ...base, memo: back, tabCustomerId: 10, liveVersion: 'v2' }).show).toBe('bar');
    expect(accountSwapFace({ ...base, memo: back, tabCustomerId: 20, liveVersion: 'v2' }).show).toBe('none');
  });
});
