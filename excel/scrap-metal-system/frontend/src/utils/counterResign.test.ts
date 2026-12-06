import { describe, expect, it } from 'vitest';
import { counterResignChangedFields, counterResignNotice, counterResignSignBanner, isCounterPrintedRefusal } from './counterResign';

/** D 草稿 2026-10-15「署名後の修正」②③。比べる口径は後端 CounterPartyRegistrationService.confirm と同じ */
const signed = { name: '合成 太郎', address: '合成市1-1', phone: '000-0000-0001', age: '40', plateRegion: '相模', skipped: { age: '2026-10-15T00:00:00Z' } };

describe('counterResignChangedFields', () => {
  it('同じ内容なら空（後端は署名を無効にしない）—— 前後の空白・時刻の印・年齢・車番の違いは比べない', () => {
    expect(counterResignChangedFields(signed, { ...signed })).toEqual([]);
    expect(counterResignChangedFields(signed, { ...signed, name: ' 合成 太郎 ', skipped: { age: '2026-10-15T09:00:00Z' } })).toEqual([]);
    expect(counterResignChangedFields(signed, { ...signed, age: '41', plateRegion: '横浜', vehicleSource: 'X' })).toEqual([]);
  });
  it('直した欄を確認頁の行の順に挙げる', () => {
    expect(counterResignChangedFields(signed, { ...signed, phone: '000-0000-0002', name: '合成 次郎' })).toEqual(['name', 'phone']);
    expect(counterResignChangedFields(signed, { ...signed, address: '' })).toEqual(['address']);
  });
  it('職業・会社電話の違いは other（後端はそれでも無効にする）', () => {
    expect(counterResignChangedFields({ ...signed, occupation: '会社員' }, { ...signed, occupation: '自営' })).toEqual(['other']);
    const corp = { ...signed, party: 'CORPORATE', companyPhoneEdited: true, company: { phone: '000-0000-0009' } };
    expect(counterResignChangedFields(corp, { ...corp, company: { phone: '000-0000-0008' } })).toEqual(['other']);
  });
  it('法人: 職業は比べない・会社電話を直していない確定は前に直した電話を引き継ぐ（後端と同じ）', () => {
    const corp = { ...signed, party: 'CORPORATE', companyPhoneEdited: true, company: { phone: '000-0000-0009' } };
    expect(counterResignChangedFields(corp, { ...signed, party: 'CORPORATE', occupation: '何でも' })).toEqual([]);
  });
});

describe('counterResignNotice', () => {
  it('印刷済みが最優先（署名の有無にかかわらず）', () => {
    expect(counterResignNotice({ signedDeclared: signed, current: { ...signed, phone: 'x' }, printed: true })).toEqual({ kind: 'printed' });
    expect(counterResignNotice({ signedDeclared: null, current: signed, printed: true })).toEqual({ kind: 'printed' });
  });
  it('署名が生きていなければ何も出さない（初めての確認頁・無効にした後）', () => {
    expect(counterResignNotice({ signedDeclared: null, current: signed, printed: false })).toEqual({ kind: 'none' });
    expect(counterResignNotice({ signedDeclared: null, current: signed, printed: null })).toEqual({ kind: 'none' });
  });
  it('署名済みで戻ってきた: 変えていなければ黄、変えたら橙（欄つき）', () => {
    expect(counterResignNotice({ signedDeclared: signed, current: signed, printed: false })).toEqual({ kind: 'signed' });
    expect(counterResignNotice({ signedDeclared: signed, current: { ...signed, phone: '000-0000-0002' }, printed: false }))
      .toEqual({ kind: 'edited', fields: ['phone'] });
  });
});

describe('counterResignSignBanner', () => {
  const marked = JSON.stringify({ signatureRevision: { previousName: '合成 太郎', voidedAt: '2026-10-15T01:00:00' } });
  it('前の署名を無効にした印があり、生きている署名が無いときだけ', () => {
    expect(counterResignSignBanner(marked, false)).toBe(true);
    expect(counterResignSignBanner(marked, true)).toBe(false);
    expect(counterResignSignBanner('{}', false)).toBe(false);
    expect(counterResignSignBanner(JSON.stringify({ signatureRevision: { voidedAt: '' } }), false)).toBe(false);
    expect(counterResignSignBanner('not json', false)).toBe(false);
    expect(counterResignSignBanner(undefined, false)).toBe(false);
  });
});

describe('isCounterPrintedRefusal', () => {
  it('後端の「印刷済み」409 だけ', () => {
    expect(isCounterPrintedRefusal({ response: { status: 409, data: { message: '印刷済みのため変更できません' } } })).toBe(true);
    expect(isCounterPrintedRefusal({ response: { status: 409, data: { message: '他の操作と競合しました' } } })).toBe(false);
    expect(isCounterPrintedRefusal({ response: { status: 400, data: { message: '印刷済みのため変更できません' } } })).toBe(false);
    expect(isCounterPrintedRefusal(new Error('x'))).toBe(false);
    expect(isCounterPrintedRefusal(null)).toBe(false);
  });
});
