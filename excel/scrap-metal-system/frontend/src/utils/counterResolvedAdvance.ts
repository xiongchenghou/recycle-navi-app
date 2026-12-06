import type { CounterDocumentResolution } from '../api/counterAgent';

/**
 * 証件の引き当て結果で、OCR 端が署名へ進んでよいか。
 *
 * - MATCHED: 証件で決まった（EXISTING／CREATED）。顧客 id と挂けた控えが要る
 * - VISIT_ONLY: PC が選んだ客の「本次の来店者」（10-03／10-04 裁定）。控えは挂けない
 * - PENDING: 🔴 認人が決まらず PC も選んでいない —— 客は署名へ進み、誰かは PC が印刷前に決める
 *   （大王 2026-10-10 08:19「客人先签字，打印前在电脑上认人」・09-19 段序の裁定済み例外）。顧客も控えもまだ無い
 * - null: 進まない（NEEDS_CHOICE／INCOMPLETE・形の合わない応答）。画面は理由を出す
 */
export type ResolvedAdvance = 'MATCHED' | 'VISIT_ONLY' | 'PENDING';

export function resolvedAdvance(resolved: Pick<CounterDocumentResolution, 'state' | 'customerId' | 'documentId' | 'basis'>): ResolvedAdvance | null {
  switch (resolved.state) {
    case 'EXISTING':
    case 'CREATED':
      return resolved.customerId && resolved.documentId ? 'MATCHED' : null;
    case 'VISIT_ONLY':
      return resolved.customerId && !resolved.documentId && resolved.basis === 'CURRENT_VISIT' ? 'VISIT_ONLY' : null;
    case 'VISIT_PENDING':
      return !resolved.customerId && !resolved.documentId && resolved.basis === 'PENDING_PC_IDENTITY' ? 'PENDING' : null;
    default:
      return null;
  }
}
