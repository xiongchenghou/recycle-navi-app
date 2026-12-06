import { describe, it, expect } from 'vitest';
import type { CompanyCandidate } from '../api/nta';
import { applyRows, applyPatch, candidateAddress, customerPatchFromPick } from './companyApply';

const cand = (over: Partial<CompanyCandidate> = {}): CompanyCandidate => ({
  corporateNumber: '1234567890123', registrationNumber: 'T1234567890123', name: '株式会社クールズ', furigana: null,
  prefectureName: '神奈川県', cityName: '横浜市鶴見区', streetNumber: '○○町1-2-3', postCode: null,
  closed: false, invoiceRegistered: true, score: 1, reasons: ['NAME_EXACT'], ...over,
});

describe('applyRows — 国税庁の値と顧客マスタを並べる（BOARD #55/#61・草稿 ②）', () => {
  it('空の欄は既定で勾・名前は違えば既定で勾（大王: 正式名に替える）', () => {
    const rows = applyRows({ name: 'ｸｰﾙｽﾞ㈱', address: '', registration: '' }, cand());
    expect(rows.map((r) => [r.field, r.defaultChecked])).toEqual([['name', true], ['address', true], ['registration', true]]);
    expect(rows.find((r) => r.field === 'address')?.official).toBe('神奈川県横浜市鶴見区○○町1-2-3');
  });
  it('既に値があって違う住所・番号は既定で勾を付けない（黙って上書きしない）', () => {
    const rows = applyRows({ name: '株式会社クールズ', address: '東京都港区1-1', registration: 'T9999999999999' }, cand());
    expect(rows.find((r) => r.field === 'address')?.defaultChecked).toBe(false);
    expect(rows.find((r) => r.field === 'registration')?.defaultChecked).toBe(false);
    expect(rows.find((r) => r.field === 'name')?.differs).toBe(false);
  });
  it('登録が確かめられない（未登録・不明）候補は番号の行を出さない', () => {
    expect(applyRows({ name: 'x' }, cand({ invoiceRegistered: false })).map((r) => r.field)).not.toContain('registration');
    expect(applyRows({ name: 'x' }, cand({ invoiceRegistered: null })).map((r) => r.field)).not.toContain('registration');
  });
});

describe('applyPatch — 勾を付けた行だけを返す', () => {
  it('同じ値の行は勾があっても送らない', () => {
    const rows = applyRows({ name: '株式会社クールズ', address: '', registration: '' }, cand());
    const patch = applyPatch(rows, { name: true, address: true, registration: false });
    expect(patch).toEqual({ address: '神奈川県横浜市鶴見区○○町1-2-3' });
  });
  it('名前と番号', () => {
    const rows = applyRows({ name: 'ｸｰﾙｽﾞ㈱', address: '', registration: '' }, cand());
    expect(applyPatch(rows, { name: true, address: false, registration: true }))
      .toEqual({ name: '株式会社クールズ', registration: 'T1234567890123' });
  });
});

describe('candidateAddress', () => {
  it('都道府県＋市区町村＋番地（欠けは詰める）', () => {
    expect(candidateAddress(cand({ streetNumber: null }))).toBe('神奈川県横浜市鶴見区');
  });
});

describe('customerPatchFromPick — 呼び出し側 4 か所の共通の優先順', () => {
  it('正式名 ＞ 旧番号を外した名前・住所は選んだときだけ', () => {
    expect(customerPatchFromPick({ officialName: '株式会社クールズ', cleanedName: 'ｸｰﾙｽﾞ', address: '横浜市' }))
      .toEqual({ name: '株式会社クールズ', address: '横浜市' });
    expect(customerPatchFromPick({ cleanedName: 'ｸｰﾙｽﾞ' })).toEqual({ name: 'ｸｰﾙｽﾞ' });
    expect(customerPatchFromPick({})).toEqual({});
  });
});
