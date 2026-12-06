import { beforeEach, describe, expect, it, vi } from 'vitest';
const post = vi.hoisted(() => vi.fn());
vi.mock('./client', () => ({ default: { post } }));
import { quickRequirements, recordVisitVerification, type VisitVerificationFact } from './counterVisit';
beforeEach(() => post.mockReset());
describe('法人快速確認 API', () => {
  it('商品分類は推測せず productId と今回金額を後端へ送る', async () => {
    post.mockResolvedValue({ data: { status: 'NOT_REQUIRED', theftApplicable: false, antiqueApplicable: false } });
    await expect(quickRequirements(38, [{ productId: 7, amount: 5000 }])).resolves.toMatchObject({ status: 'NOT_REQUIRED' });
    expect(post).toHaveBeenCalledWith('/counter/quick-requirements', { customerId: 38, verificationItems: [{ productId: 7, amount: 5000 }] });
  });
  it('未定義の適用応答を対象外として扱わない', async () => {
    post.mockResolvedValue({ data: { status: 'UNKNOWN' } });
    await expect(quickRequirements(38, [])).rejects.toThrow();
  });
  it('二者の実際事実を別々に送り、記録のID欠落を受付へ渡さない', async () => {
    const fact: VisitVerificationFact = { subjectName: 'テスト', subjectAddress: 'テスト住所', method: 'PAPER_RECORD', outcome: 'CONFIRMED',
      verifiedAt: '2026-09-30T17:00', verifiedBy: '操作員', presentedToday: false,
      evidence: { type: 'PAPER_RECORD_REF', paperLocation: '棚A', paperRecordNo: 'TEST', copyComplete: true } };
    const body = { customerId: 38, pcTabKey: 'tab', plateNo: '1847', company: fact, recipient: { ...fact, subjectName: '受取人' } };
    post.mockResolvedValueOnce({ data: { id: 'current-verification' } }).mockResolvedValueOnce({ data: {} });
    await expect(recordVisitVerification(body)).resolves.toBe('current-verification');
    expect(post).toHaveBeenCalledWith('/counter/visit-verifications', body);
    await expect(recordVisitVerification(body)).rejects.toThrow();
  });
});
