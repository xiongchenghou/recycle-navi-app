import client from './client';
import { tNow } from '../utils/tNow';

export interface QuickVerificationItem { productId: number; amount: number }
export interface QuickRequirements {
  status: 'REQUIRED' | 'NOT_REQUIRED' | 'PENDING';
  theftApplicable: boolean;
  antiqueApplicable: boolean;
}
export interface VisitVerificationFact {
  subjectName: string;
  subjectAddress: string;
  method: 'DOCUMENT_PRESENTED' | 'PAPER_RECORD';
  outcome: 'CONFIRMED';
  verifiedAt: string;
  verifiedBy: string;
  documentExpiresOn?: string;
  presentedToday: boolean;
  evidence: { type: 'PAPER_RECORD_REF'; paperLocation: string; paperRecordNo: string; copyComplete: boolean };
}
export async function quickRequirements(customerId: number, verificationItems: QuickVerificationItem[]): Promise<QuickRequirements> {
  const { data } = await client.post<QuickRequirements>('/counter/quick-requirements', { customerId, verificationItems });
  // 不明な応答を「対象外」に倒さない。最終の適用判定は受付作成時にも後端で実行する。
  if (!data || !['REQUIRED', 'NOT_REQUIRED', 'PENDING'].includes(data.status)
    || typeof data.theftApplicable !== 'boolean' || typeof data.antiqueApplicable !== 'boolean') {
    throw new Error(tNow('counterVisit.requirementsUnreadable'));
  }
  return data;
}
export async function recordVisitVerification(body: {
  customerId: number; pcTabKey: string; plateNo: string;
  company: VisitVerificationFact; recipient: VisitVerificationFact;
}): Promise<string> {
  const { data } = await client.post<{ id: string }>('/counter/visit-verifications', body);
  if (!data?.id) throw new Error(tNow('counterVisit.recordMissing'));
  return data.id;
}
