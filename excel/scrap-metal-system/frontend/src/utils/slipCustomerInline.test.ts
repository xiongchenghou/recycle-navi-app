import { describe, expect, it } from 'vitest';
import {
  changedCorrectionFields, companyVehicleState, correctedChipTime, correctionButtonState, itemsStarted,
  initialCorrectionRows, isBrokenOcrName, plateOwnerKey, plateOwnerQuery,
  slipFixTabPatch,
  correctionMarkHolds,
} from './slipCustomerInline';

describe('isBrokenOcrName', () => {
  it('10-27 車号 2618 の読み違いを壊れていると判る', () => {
    expect(isBrokenOcrName('|姓名 平成3年4月5日生')).toBe(true);
    expect(isBrokenOcrName('｜山田')).toBe(true);
    expect(isBrokenOcrName('山田 1')).toBe(true);
    expect(isBrokenOcrName('昭和')).toBe(true);
  });
  it('普通の氏名・空は壊れていない', () => {
    expect(isBrokenOcrName('山田 太郎')).toBe(false);
    expect(isBrokenOcrName('ヤマダ タロウ')).toBe(false);
    expect(isBrokenOcrName('')).toBe(false);
    expect(isBrokenOcrName(null)).toBe(false);
  });
});

describe('correctionButtonState', () => {
  it('新しいお客様（id 無し）・名前なしには出さない', () => {
    expect(correctionButtonState({ customerId: null, slipStatus: null, hasName: true })).toBe('hidden');
    expect(correctionButtonState({ customerId: 5, slipStatus: null, hasName: false })).toBe('hidden');
  });
  it('未保存・保存済みは押せる、印刷済み・記帳・作廃は灰色', () => {
    expect(correctionButtonState({ customerId: 5, slipStatus: undefined, hasName: true })).toBe('enabled');
    expect(correctionButtonState({ customerId: 5, slipStatus: 'SAVED', hasName: true })).toBe('enabled');
    for (const s of ['PRINTED', 'LEDGER_CONFIRMED', 'VOID'])
      expect(correctionButtonState({ customerId: 5, slipStatus: s, hasName: true })).toBe('printed');
  });
});

describe('changedCorrectionFields', () => {
  it('勾選して値が変わった欄だけ', () => {
    const rows = initialCorrectionRows({ name: '山田', address: '東京都', phone: null });
    expect(rows.every(r => !r.checked)).toBe(true);
    expect(changedCorrectionFields(rows)).toEqual([]);
    rows[0] = { ...rows[0], checked: true, value: '山田 太郎' };
    rows[1] = { ...rows[1], checked: true, value: ' 東京都 ' };
    rows[2] = { ...rows[2], checked: false, value: '090' };
    expect(changedCorrectionFields(rows)).toEqual(['name']);
  });
});

describe('correctedChipTime', () => {
  it('ISO の時刻から HH:MM', () => {
    expect(correctedChipTime('2026-10-27T10:42:13.5')).toBe('10:42');
    expect(correctedChipTime(undefined)).toBe('');
  });
});

describe('plateOwnerQuery', () => {
  const base = { plateNo: '1234', region: '練馬', plateClass: '500', kana: 'あ', customerName: '山田', kind: 'INDIVIDUAL', slipType: 'PURCHASE', locked: false };
  it('車号と詳細 3 つ・個人名が揃えば聞く', () => {
    expect(plateOwnerQuery(base)).toEqual({ plateNo: '1234', region: '練馬', plateClass: '500', kana: 'あ' });
  });
  it('詳細が 1 つでも欠ければ聞かない（推測しない）', () => {
    expect(plateOwnerQuery({ ...base, region: '' })).toBeNull();
    expect(plateOwnerQuery({ ...base, plateClass: ' ' })).toBeNull();
    expect(plateOwnerQuery({ ...base, kana: null })).toBeNull();
    expect(plateOwnerQuery({ ...base, plateNo: '0' })).toBeNull();
    expect(plateOwnerQuery({ ...base, plateNo: '12345' })).toBeNull();
  });
  it('法人・販売・印刷済み・客名なしでは聞かない', () => {
    expect(plateOwnerQuery({ ...base, kind: 'CORPORATE' })).toBeNull();
    expect(plateOwnerQuery({ ...base, slipType: 'SALE' })).toBeNull();
    expect(plateOwnerQuery({ ...base, locked: true })).toBeNull();
    expect(plateOwnerQuery({ ...base, customerName: '' })).toBeNull();
  });
});

describe('companyVehicleState', () => {
  const q = { plateNo: '0123', region: '練馬', plateClass: '500', kana: 'あ' };
  const key = plateOwnerKey(q, 9);
  it('鍵は先頭の 0 を落とす・会社が無ければ鍵なし', () => {
    expect(key).toBe('123|練馬|500|あ|9');
    expect(plateOwnerKey(q, null)).toBeNull();
  });
  const none = { declinedKey: null, dismissedKey: null, reopenedKey: null, itemsStarted: false };
  it('一致したら黄条', () => expect(companyVehicleState({ key, ...none })).toBe('bar'));
  it('× か品目を打ち始めたら小札へ畳む', () => {
    expect(companyVehicleState({ key, ...none, dismissedKey: key })).toBe('chip');
    expect(companyVehicleState({ key, ...none, itemsStarted: true })).toBe('chip');
  });
  it('小札を押せば品目があっても条に戻る', () =>
    expect(companyVehicleState({ key, ...none, itemsStarted: true, dismissedKey: key, reopenedKey: key })).toBe('bar'));
  it('「個人で登録」の後は出さない・別の車なら出す', () => {
    expect(companyVehicleState({ key, ...none, declinedKey: key })).toBe('hidden');
    expect(companyVehicleState({ key, ...none, declinedKey: 'x' })).toBe('bar');
    expect(companyVehicleState({ key: null, ...none })).toBe('hidden');
  });
});

describe('itemsStarted', () => {
  it('品名か重量が入ったら始まった', () => {
    expect(itemsStarted([{ productName: '', grossWeight: '', netWeight: '' }])).toBe(false);
    expect(itemsStarted([{ productName: ' ', grossWeight: '0' }])).toBe(false);
    expect(itemsStarted([{ productName: '鉄' }])).toBe(true);
    expect(itemsStarted([{ productName: '', grossWeight: '120' }])).toBe(true);
    expect(itemsStarted([{ productName: '', netWeight: '5.5' }])).toBe(true);
  });
});

describe('slipFixTabPatch（「✎ 修正」の後に本単へ写す欄・PR #1177 査読）', () => {
  const updated = { name: '山田 太郎', address: '東京都港区1-2-3' };
  it('勾選していない氏名は本単へ写さない（本単の手直しを主档の旧名へ戻さない・P2）', () => {
    expect(slipFixTabPatch(['phone'], updated)).toEqual({});
    expect(slipFixTabPatch(['address'], updated)).not.toHaveProperty('customerName');
  });
  it('氏名を直したら本単の客名へ', () => {
    expect(slipFixTabPatch(['name'], updated)).toEqual({ customerName: '山田 太郎' });
  });
  it('住所は主档の控えと本次の取引住所の両方へ（保存がこの住所で選び直す・P1）', () => {
    expect(slipFixTabPatch(['address'], updated)).toEqual({ customerAddress: '東京都港区1-2-3', transactionAddress: '東京都港区1-2-3' });
  });
});

describe('correctionMarkHolds（「✎ 修正」の住所の印が効いているか）', () => {
  const mark = { sessionId: 's1', customerId: 7, plateNo: '1234', resetAt: 3 };
  const tab = { customerId: 7, plateNo: '1234', counterResetAt: 3 };
  it('受付・顧客・車号・reset が全部合えば効く', () => expect(correctionMarkHolds(mark, 's1', tab)).toBe(true));
  it('印が無い・別の受付・別の客・車号を打ち替えた・reset 後は効かない', () => {
    expect(correctionMarkHolds(undefined, 's1', tab)).toBe(false);
    expect(correctionMarkHolds(mark, 's2', tab)).toBe(false);
    expect(correctionMarkHolds(mark, 's1', { ...tab, customerId: 8 })).toBe(false);
    expect(correctionMarkHolds(mark, 's1', { ...tab, plateNo: '9999' })).toBe(false);
    expect(correctionMarkHolds(mark, 's1', { ...tab, counterResetAt: 4 })).toBe(false);
  });
});
