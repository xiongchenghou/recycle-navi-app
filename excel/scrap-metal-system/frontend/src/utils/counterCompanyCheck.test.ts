import { describe, expect, it } from 'vitest';
import {
  applyCorporateForm, companyConfirmKey, counterCompanyConfirmed, companyNameDiff, companyNameFontPx, corporateFormOf, counterCompanyGate,
} from './counterCompanyCheck';

const corp = (extra: Record<string, unknown> = {}) => JSON.stringify({
  partyKind: 'CORPORATE', pcCustomerId: 42, company: { name: '株式会社石井商事', phone: '03-1111-2222' }, ...extra,
});
const base = { quick: false, step: 'IDENTITY' as const, pastConfirm: false, signed: false };

describe('counterCompanyGate', () => {
  it('法人の受付では個人の確認より先に会社名の面', () => {
    expect(counterCompanyGate({ ...base, displayJson: corp() })).toEqual({
      face: 'confirm', name: '株式会社石井商事', phone: '03-1111-2222', staffFixed: false,
    });
  });

  it('個人・販売・署名後・確認頁へ入った後・会社名なしは出さない', () => {
    expect(counterCompanyGate({ ...base, displayJson: JSON.stringify({ partyKind: 'PERSONAL', pcCustomerId: 42, company: { name: 'X' } }) })).toBeNull();
    expect(counterCompanyGate({ ...base, displayJson: corp({ mode: 'SALE' }) })).toBeNull();
    expect(counterCompanyGate({ ...base, signed: true, displayJson: corp() })).toBeNull();
    expect(counterCompanyGate({ ...base, pastConfirm: true, displayJson: corp() })).toBeNull();
    expect(counterCompanyGate({ ...base, displayJson: corp({ company: { name: '  ' } }) })).toBeNull();
    expect(counterCompanyGate({ ...base, displayJson: corp({ pcCustomerId: null }) })).toBeNull();
  });

  it('段: IDENTITY/PROFILE は出す・SIGNATURE は快速か直接署名だけ・DETAILS は出さない', () => {
    expect(counterCompanyGate({ ...base, step: 'PROFILE', displayJson: corp() })?.face).toBe('confirm');
    expect(counterCompanyGate({ ...base, step: 'SIGNATURE', displayJson: corp() })).toBeNull();
    expect(counterCompanyGate({ ...base, step: 'SIGNATURE', displayJson: corp({ driverDirectSign: true }) })?.face).toBe('confirm');
    expect(counterCompanyGate({ ...base, step: 'DETAILS', displayJson: corp({ driverDirectSign: true }) })).toBeNull();
  });

  it('法人快速は表示に会社 id が無くても出す（会社は受付の顧客）', () => {
    const quick = JSON.stringify({ company: { name: '有限会社北' } });
    expect(counterCompanyGate({ ...base, quick: true, step: 'SIGNATURE', displayJson: quick })?.name).toBe('有限会社北');
    const done = JSON.stringify({ company: { name: '有限会社北' }, companyCheck: { state: 'CONFIRMED', companyId: 7 } });
    expect(counterCompanyGate({ ...base, quick: true, step: 'SIGNATURE', displayJson: done })).toBeNull();
  });

  it('サーバの状態: CONFIRMED→閉じる・DISPUTED→待つ・PENDING→もう一度（係員が直した印）', () => {
    expect(counterCompanyGate({ ...base, displayJson: corp({ companyCheck: { state: 'CONFIRMED', companyId: 42 } }) })).toBeNull();
    expect(counterCompanyGate({ ...base, displayJson: corp({ companyCheck: { state: 'DISPUTED', companyId: 42 } }) })?.face).toBe('waiting');
    expect(counterCompanyGate({ ...base, displayJson: corp({ companyCheck: { state: 'PENDING', companyId: 42, staffFixed: true } }) }))
      .toMatchObject({ face: 'again', staffFixed: true });
  });

  it('PC が別の会社へ挂け替えたら前の会社の確認は効かない', () => {
    expect(counterCompanyGate({ ...base, displayJson: corp({ companyCheck: { state: 'CONFIRMED', companyId: 41 } }) })?.face).toBe('confirm');
  });

  it('「はい、次へ」直後の手元の鍵で閉じる（同じ受付・同じ会社だけ・DISPUTED は鍵より強い）', () => {
    const key = companyConfirmKey('s1', corp(), false);
    expect(key).toBe('s1:42');
    expect(counterCompanyGate({ ...base, sessionId: 's1', confirmedLocally: key, displayJson: corp() })).toBeNull();
    expect(counterCompanyGate({ ...base, sessionId: 's2', confirmedLocally: key, displayJson: corp() })?.face).toBe('confirm');
    expect(counterCompanyGate({ ...base, sessionId: 's1', confirmedLocally: key, displayJson: corp({ pcCustomerId: 43 }) })?.face).toBe('confirm');
    expect(counterCompanyGate({ ...base, sessionId: 's1', confirmedLocally: key, displayJson: corp({ companyCheck: { state: 'DISPUTED', companyId: 42 } }) })?.face).toBe('waiting');
  });
});

describe('applyCorporateForm', () => {
  it('法人格を外してから付け直す（二重にしない・略称も外す）', () => {
    expect(applyCorporateForm('株式会社石井商事', '株式会社', 'back')).toBe('石井商事株式会社');
    expect(applyCorporateForm('石井商事', '有限会社', 'front')).toBe('有限会社石井商事');
    expect(applyCorporateForm('（株）石井商事', '株式会社', 'front')).toBe('株式会社石井商事');
    expect(applyCorporateForm('㈲青木 ', '合同会社', 'back')).toBe('青木合同会社');
    expect(applyCorporateForm('(株)青木', '株式会社', 'front')).toBe('株式会社青木');
    expect(applyCorporateForm('株式会社青木', '株式会社', 'front')).toBe('株式会社青木');
  });

  it('corporateFormOf: 前株・後株・略称・無し', () => {
    expect(corporateFormOf('株式会社青木')).toEqual({ form: '株式会社', position: 'front' });
    expect(corporateFormOf('青木有限会社')).toEqual({ form: '有限会社', position: 'back' });
    expect(corporateFormOf('㈱青木')).toEqual({ form: '株式会社', position: 'front' });
    expect(corporateFormOf('青木(有)')).toEqual({ form: '有限会社', position: 'back' });
    expect(corporateFormOf('青木商店')).toBeNull();
  });
});

describe('companyNameDiff', () => {
  it('頭と尻の同じ字を除いた真ん中に印', () => {
    expect(companyNameDiff('株式会社石本商事', '株式会社石井商事')).toEqual({
      before: ['株式会社石', '本', '商事'], after: ['株式会社石', '井', '商事'],
    });
  });
  it('足しただけ・同じ名前', () => {
    expect(companyNameDiff('石井', '石井商事')).toEqual({ before: ['石井', '', ''], after: ['石井', '商事', ''] });
    expect(companyNameDiff('石井', '石井')).toEqual({ before: ['石井', '', ''], after: ['石井', '', ''] });
  });
  it('重なる字を二度数えない（あああ→ああ）', () => {
    expect(companyNameDiff('あああ', 'ああ')).toEqual({ before: ['ああ', 'あ', ''], after: ['ああ', '', ''] });
  });
});

describe('companyNameFontPx', () => {
  it('10 字まで 76・16 字まで 60・それより 46', () => {
    expect(companyNameFontPx('株式会社石井商事商店')).toBe(76);
    expect(companyNameFontPx('株式会社石井商事商店あ')).toBe(60);
    expect(companyNameFontPx('一'.repeat(16))).toBe(60);
    expect(companyNameFontPx('一'.repeat(17))).toBe(46);
  });
});

describe('counterCompanyConfirmed', () => {
  it('今の会社の CONFIRMED か手元の鍵だけ', () => {
    const f = counterCompanyConfirmed;
    expect(f(corp({ companyCheck: { state: 'CONFIRMED', companyId: 42 } }), 42, null, 's1')).toBe(true);
    expect(f(corp({ companyCheck: { state: 'CONFIRMED', companyId: 41 } }), 42, null, 's1')).toBe(false);
    expect(f(corp({ companyCheck: { state: 'PENDING', companyId: 42 } }), 42, null, 's1')).toBe(false);
    expect(f(corp(), 42, 's1:42', 's1')).toBe(true);
    expect(f(corp(), 42, 's2:42', 's1')).toBe(false);
    expect(f(corp({ companyCheck: { state: 'CONFIRMED', companyId: 42 } }), null, null, 's1')).toBe(false);
  });
});
