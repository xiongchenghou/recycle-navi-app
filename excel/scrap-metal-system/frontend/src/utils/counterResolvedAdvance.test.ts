import { describe, expect, it } from 'vitest';
import { resolvedAdvance } from './counterResolvedAdvance';

describe('証明書の引き当て結果 → OCR 端が署名へ進むか', () => {
  it('🔴 待認（VISIT_PENDING）は署名へ進む —— 客を確認頁で止めない（大王 2026-10-10 08:19）', () => {
    expect(resolvedAdvance({ state: 'VISIT_PENDING', customerId: null, documentId: null, basis: 'PENDING_PC_IDENTITY' })).toBe('PENDING');
  });
  it('待認なのに顧客・控えが付いている応答は形が合わないので進まない', () => {
    expect(resolvedAdvance({ state: 'VISIT_PENDING', customerId: 3, documentId: null, basis: 'PENDING_PC_IDENTITY' })).toBeNull();
    expect(resolvedAdvance({ state: 'VISIT_PENDING', customerId: null, documentId: 9, basis: 'PENDING_PC_IDENTITY' })).toBeNull();
    expect(resolvedAdvance({ state: 'VISIT_PENDING', customerId: null, documentId: null, basis: 'CURRENT_VISIT' })).toBeNull();
  });
  it('従来の三つはそのまま', () => {
    expect(resolvedAdvance({ state: 'EXISTING', customerId: 3, documentId: 9, basis: 'DOC_NO' })).toBe('MATCHED');
    expect(resolvedAdvance({ state: 'CREATED', customerId: 3, documentId: 9, basis: 'NEW_DOCUMENT' })).toBe('MATCHED');
    expect(resolvedAdvance({ state: 'VISIT_ONLY', customerId: 3, documentId: null, basis: 'CURRENT_VISIT' })).toBe('VISIT_ONLY');
    expect(resolvedAdvance({ state: 'EXISTING', customerId: 3, documentId: null, basis: 'DOC_NO' })).toBeNull();
  });
  it('決まらない・足りない は進まない（理由を出す）', () => {
    expect(resolvedAdvance({ state: 'NEEDS_CHOICE', customerId: null, documentId: null, basis: null })).toBeNull();
    expect(resolvedAdvance({ state: 'INCOMPLETE', customerId: null, documentId: null, basis: null })).toBeNull();
  });
});
