import { describe, expect, it } from 'vitest';
import { compactIdDocumentDate } from './idDocument';

/** 「沿用旧证件」の小札の日付（大王 2026-11-01 問答卡）: 今年は月/日、往年は YY/MM/DD。今年かは JST で見る */
describe('compactIdDocumentDate', () => {
  const now = new Date('2026-11-01T10:00:00+09:00');
  it('今年は月/日', () => expect(compactIdDocumentDate('2026/10/18', now)).toBe('10/18'));
  it('往年は年を 2 桁で残す', () => expect(compactIdDocumentDate('2025/10/18', now)).toBe('25/10/18'));
  it('JST の元日 00:30（UTC では前年）でも JST の年で見る', () => {
    const jstNewYear = new Date('2026-01-01T00:30:00+09:00');
    expect(compactIdDocumentDate('2026/01/01', jstNewYear)).toBe('01/01');
    expect(compactIdDocumentDate('2025/12/31', jstNewYear)).toBe('25/12/31');
  });
  it('形が違えばそのまま', () => {
    expect(compactIdDocumentDate('', now)).toBe('');
    expect(compactIdDocumentDate('2026-10-18', now)).toBe('2026-10-18');
  });
});
