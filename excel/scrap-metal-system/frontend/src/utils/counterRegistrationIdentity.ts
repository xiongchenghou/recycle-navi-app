import type { CounterPartySelection } from '../api/counterAgent';

/** Server selection identity, separate from editable name/address and company telephone. */
export function counterRegistrationIdentity(selection: CounterPartySelection | null | undefined): string | null {
  if (!selection) return null;
  const person = selection.returningPerson;
  if (person?.contactId != null) return `contact:${person.customerId ?? selection.companyId ?? ''}:${person.contactId}`;
  if (person?.customerId != null) return `customer:${person.customerId}`;
  // Compatibility with existing servers: a company change is a private-data boundary.
  return `${selection.kind}:${selection.companyId ?? ''}`;
}

export function counterRegistrationValue(previous: string, touched: boolean, incoming: string | null | undefined, changedPerson: boolean): string {
  if (changedPerson) return incoming?.trim() ? incoming : '';
  if (touched || !incoming?.trim()) return previous;
  return incoming;
}

/** Missing identity is not proof of a different person; a new scan clears fields at its entry. */
export function counterRegistrationPersonChanged(previous: CounterPartySelection | null, next: CounterPartySelection | undefined): boolean {
  if (!previous || !next) return false;
  const previousCorporate = previous.kind === 'CORPORATE';
  const nextCorporate = next.kind === 'CORPORATE';
  if (previousCorporate !== nextCorporate) return true;
  if (previousCorporate && previous.companyId !== next.companyId) return true;
  const a = previous.returningPerson, b = next.returningPerson;
  if (a?.contactId != null && b?.contactId != null) return counterRegistrationIdentity(previous) !== counterRegistrationIdentity(next);
  if (a?.customerId != null && b?.customerId != null) return a.customerId !== b.customerId;
  return false;
}

/** PC ownership comes from the server-preserved display field, never plate-history candidates. */
export function counterPcCompanyId(displayJson?: string | null): number | undefined {
  try {
    const display = JSON.parse(displayJson ?? '{}') as { pcCustomerId?: unknown; partyKind?: unknown };
    const id = display.partyKind === 'CORPORATE' ? display.pcCustomerId : undefined;
    return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : undefined;
  } catch { return undefined; }
}

/** A missing PC company blocks signature, but never the visitor's own editing controls. */
export function counterRegistrationReady(kind: CounterPartySelection['kind'] | null,
  selection: CounterPartySelection | null | undefined, declaration: boolean, pcCompanyId?: number): boolean {
  if (!kind) return false;
  if (kind === 'CORPORATE' && pcCompanyId == null) return false;
  if (declaration) return true;
  return selection?.kind === kind && !selection.companySelectionRequired
    && (kind !== 'CORPORATE' || selection.companyId === pcCompanyId);
}

/** Restore only PC company context. Registration GET must not replace newer details or plate sync. */
export function restoreCounterPcCompanyDisplay(currentJson: string | undefined,
  registrationJson: string | null | undefined, requestedJson: string | null | undefined): string | undefined {
  const companyId = counterPcCompanyId(registrationJson);
  if (companyId == null) return currentJson;
  try {
    const current = JSON.parse(currentJson ?? '{}') as Record<string, unknown>;
    const incoming = JSON.parse(registrationJson ?? '{}') as Record<string, unknown>;
    // A company name or historical plate candidate never establishes PC ownership.
    if (current.pcCustomerId !== companyId || (current.partyKind != null && current.partyKind !== 'CORPORATE')) return currentJson;
    const object = (value: unknown): Record<string, unknown> =>
      value != null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
    const company = currentJson !== requestedJson
      ? { ...object(incoming.company), ...object(current.company) }
      : { ...object(current.company), ...object(incoming.company) };
    return JSON.stringify({ ...current, partyKind: 'CORPORATE', company });
  } catch { return currentJson; }
}
