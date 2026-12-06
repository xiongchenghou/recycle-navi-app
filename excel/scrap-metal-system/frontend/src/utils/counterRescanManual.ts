import type { CounterPartySelection } from '../api/counterAgent';

/** A missing ID or a plate-history hint cannot prove that two scans are the same person. */
export function sameTrustedCounterPerson(previous: CounterPartySelection | null, next: CounterPartySelection | undefined): boolean {
  if (!previous || !next || (previous.kind === 'CORPORATE') !== (next.kind === 'CORPORATE')) return false;
  const a = previous.returningPerson, b = next.returningPerson;
  if (!a || !b || a.customerId == null || b.customerId == null || a.customerId !== b.customerId) return false;
  if (previous.kind === 'CORPORATE') return previous.companyId != null && previous.companyId === next.companyId
    && a.customerId === previous.companyId && a.source === 'COMPANY_CONTACT' && b.source === 'COMPANY_CONTACT'
    && a.contactId != null && a.contactId === b.contactId;
  return (a.source === 'DOCUMENT' || a.source === 'PC_ATTACHED') && (b.source === 'DOCUMENT' || b.source === 'PC_ATTACHED');
}

/** Only customer-edited fields; undefined means untouched, while an empty string is an intentional clear. */
export interface CounterRescanManual {
  sessionId: string;
  plateNo: string;
  selection: CounterPartySelection | null;
  targetIntakeId?: number;
  phone?: string;
  contactPhone?: string;
  plate: { region?: string; plateClass?: string; kana?: string } | null;
}

export function counterRescanManualForSelection(snapshot: CounterRescanManual | null, context: {
  sessionId: string; intakeId: number | null; plateNo: string; selection: CounterPartySelection | undefined;
}): Pick<CounterRescanManual, 'phone' | 'contactPhone' | 'plate'> | null {
  if (!snapshot || snapshot.sessionId !== context.sessionId || snapshot.targetIntakeId == null
    || snapshot.targetIntakeId !== context.intakeId || !sameTrustedCounterPerson(snapshot.selection, context.selection)) return null;
  return { phone: snapshot.phone, contactPhone: snapshot.contactPhone,
    plate: snapshot.plateNo === context.plateNo ? snapshot.plate : null };
}
