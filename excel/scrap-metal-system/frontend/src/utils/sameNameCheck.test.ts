import { describe, expect, it } from 'vitest';
import { sameNameKey, sameNameLookupKey, sameNameTags } from './sameNameCheck';
import type { Customer } from '../types';

describe('sameNameKey', () => {
  it.each(['(株)見本金属', '（株）見本金属', '㈱見本金属', '見本金属株式会社', '株式会社 見本金属', '見本　金属', '有限会社見本金属', '(有)見本金属', '㈲見本金属'])(
    '%s は 見本金属 と同じ', (name) => expect(sameNameKey(name)).toBe('見本金属'));
  it.each(['合同会社見本金属', '見本金属合同会社', '(同)見本金属', '（同）見本金属', '合資会社見本金属', '(資)見本金属', '㈾見本金属', '合名会社見本金属', '(名)見本金属', '㈴見本金属'])(
    '%s も 見本金属 と同じ（合同・合資・合名）', (name) => expect(sameNameKey(name)).toBe('見本金属'));
  it('全半角を揃える', () => expect(sameNameKey('ｶﾀｶﾅＡＢＣ')).toBe(sameNameKey('カタカナABC')));
  it('法人格だけ・空は空', () => {
    expect(sameNameKey('(株)')).toBe('');
    expect(sameNameKey(null)).toBe('');
  });
  it('別の名前は別', () => expect(sameNameKey('見本金属商店')).not.toBe(sameNameKey('見本金属')));
});

describe('sameNameLookupKey', () => {
  const tab = { customerId: null, customerName: '見本金属', plateNo: '1234' };
  const open = { counterActive: false, decidedKey: null };
  it('客未選択で名前と車号があれば探す', () => expect(sameNameLookupKey(tab, open)).toBe('見本金属'));
  it('車号 0 でも探す', () => expect(sameNameLookupKey({ ...tab, plateNo: '0' }, open)).toBe('見本金属'));
  it('客を選んだら探さない', () => expect(sameNameLookupKey({ ...tab, customerId: 5 }, open)).toBeNull());
  it('名前か車号が無ければ探さない', () => {
    expect(sameNameLookupKey({ ...tab, customerName: '' }, open)).toBeNull();
    expect(sameNameLookupKey({ ...tab, plateNo: '' }, open)).toBeNull();
  });
  it('🔴 会社の種類と空白だけの名前は探さない（全件が「同名」に見える）', () => {
    expect(sameNameLookupKey({ ...tab, customerName: '株式会社　' }, open)).toBeNull();
    expect(sameNameLookupKey({ ...tab, customerName: '(有) ' }, { ...open, requirePlate: false })).toBeNull();
  });
  it('OCR 受付の途中は探さない', () => expect(sameNameLookupKey(tab, { counterActive: true, decidedKey: null })).toBeNull());
  it('答えた名前は聞き直さず、名前を変えたらまた聞く', () => {
    expect(sameNameLookupKey({ ...tab, customerName: '(株)見本金属' }, { counterActive: false, decidedKey: '見本金属' })).toBeNull();
    expect(sameNameLookupKey({ ...tab, customerName: '試作工業' }, { counterActive: false, decidedKey: '見本金属' })).toBe('試作工業');
  });
});

describe('sameNameTags', () => {
  const c = (over: Partial<Customer>) => ({ id: 1, name: 'x', ...over }) as Customer;
  it('売り先と法人', () => {
    expect(sameNameTags(c({ isSalesPartner: true }))).toEqual(['sellTarget']);
    expect(sameNameTags(c({ hasSales: true, dataStatus: { idImageCount: 0, name: 'CORPORATE', address: false, phone: false } })))
      .toEqual(['sellTarget', 'corporate']);
    expect(sameNameTags(c({}))).toEqual([]);
  });
});
