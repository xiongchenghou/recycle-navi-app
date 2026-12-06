import type { CounterSession } from '../api/counter';
export interface SeparateVisitor {
  version: string; sessionId: string; accountId: number; intakeId: number; sha256: string;
  pcTabKey: string; plateNo: string; orderName: string; person: { name: string; address: string; phone: string };
}
export interface TransactionNameChoice { version: string; visitorVersion: string; choice: 'ORDER_NAME' | 'DOCUMENT_NAME'; name: string }
/** Display the server's receipt contract; this does not establish customer identity. */
export function separateVisitor(session: CounterSession | null | undefined): SeparateVisitor | null {
  try {
    const r=JSON.parse(session?.identityResolution || '{}'); const v=r.visitor;
    if(r.outcome!=='SEPARATE_VISITOR' || !v || !session || v.sessionId!==session.id || v.accountId!==session.customerId
      || v.intakeId!==session.intakeId || v.pcTabKey!==session.pcTabKey || v.plateNo!==session.plateNo
      || typeof v.version!=='string' || !v.version || !Number.isSafeInteger(v.accountId) || v.accountId<=0
      || !Number.isSafeInteger(v.intakeId) || v.intakeId<=0 || !/^[0-9a-f]{64}$/.test(v.sha256)
      || typeof v.orderName!=='string' || !v.orderName.trim()
      || !['name','address','phone'].every(k=>typeof v.person?.[k]==='string' && v.person[k].trim())) return null;
    return v;
  } catch { return null; }
}
export function hasSeparateVisitor(session: CounterSession | null | undefined): boolean {
  try { return JSON.parse(session?.identityResolution || '{}').outcome==='SEPARATE_VISITOR'; } catch { return false; }
}
export function transactionNameChoice(session: CounterSession | null | undefined): TransactionNameChoice | null {
  const visitor=separateVisitor(session);if(!visitor) return null;
  try {
    const choice=JSON.parse(session!.identityResolution || '{}').nameChoice;
    if(choice?.visitorVersion!==visitor.version || typeof choice.version!=='string' || !choice.version
      || !['ORDER_NAME','DOCUMENT_NAME'].includes(choice.choice)
      || choice.name!==(choice.choice==='ORDER_NAME'?visitor.orderName:visitor.person.name)) return null;
    return choice;
  } catch {return null;}
}
