import { describe, expect, it } from 'vitest';
import { registrationDuplicateCheck, candidateSummary } from './registrationDuplicate';
import type { Customer } from '../types';

/** BOARD #98 ⑤（大王 2026-09-26）: 新しい会社を作る前に、同じ登録番号の既存客を探して、明示的に選ばせる */
describe('registrationDuplicateCheck —— いつ探すか', () => {
  it('登録番号つきの新規作成なら、その番号を探す', () => {
    expect(registrationDuplicateCheck({ invoiceRegistration: 'T1234567890123' }, null)).toBe('T1234567890123');
  });
  it('🔴 番号が無い新規作成（個人・番号不明）は探さない（保存を遅らせない）', () => {
    expect(registrationDuplicateCheck({}, null)).toBeNull();
    expect(registrationDuplicateCheck({ invoiceRegistration: '' }, null)).toBeNull();
  });
  it('🔴 操作員が「それでも新しく登録」と決めた番号は、もう一度探さない（同じ画面で繰り返し止めない）', () => {
    expect(registrationDuplicateCheck({ invoiceRegistration: 'T1234567890123' }, 'T1234567890123')).toBeNull();
  });
  it('別の番号に直したら、決めた内容は引き継がず探す', () => {
    expect(registrationDuplicateCheck({ invoiceRegistration: 'T9999999999999' }, 'T1234567890123')).toBe('T9999999999999');
  });
});

describe('candidateSummary —— 候補の見せ方（どの会社か・車号は客ごと）', () => {
  const c = (over: Partial<Customer>) => ({ id: 7, name: '架空工業', plateNo: '1234', ...over }) as Customer;
  it('名前・住所・車牌（地名 分類 かな 番号）を 1 行ずつ。無い項目は出さない', () => {
    expect(candidateSummary(c({ address: '架空県架空市1-2-3', plateRegion: '品川', plateClass: '330', plateKana: 'あ' })))
      .toEqual({ name: '架空工業', address: '架空県架空市1-2-3', plate: '品川 330 あ 1234' });
    expect(candidateSummary(c({}))).toEqual({ name: '架空工業', address: '', plate: '1234' });
  });
});
