import { describe, it, expect } from 'vitest';
import { formatSalesTerms } from '../pages/CustomerManagement';

describe('formatSalesTerms — 売掛の回収条件の1行表現（F8-B2）', () => {
  it('締日・入金日が揃えば「◯締 翌月◯入金」', () => {
    expect(formatSalesTerms(20, 10)).toBe('20日締 翌月10日入金');
  });

  it('31 は月末として読む（V7 の締日規約と同じ）', () => {
    expect(formatSalesTerms(31, 31)).toBe('月末締 翌月月末入金');
    expect(formatSalesTerms(31, 5)).toBe('月末締 翌月5日入金');
    expect(formatSalesTerms(15, 31)).toBe('15日締 翌月月末入金');
  });

  it('片方だけの設定では null — 中途半端な期日を自動生成しない', () => {
    expect(formatSalesTerms(31, null)).toBeNull();
    expect(formatSalesTerms(null, 31)).toBeNull();
  });

  it('未設定（両方 null / undefined）は null', () => {
    expect(formatSalesTerms(null, null)).toBeNull();
    expect(formatSalesTerms(undefined, undefined)).toBeNull();
  });
});
