import type { CounterSession } from '../api/counter';
import type { SlipTabState } from '../types';
import { parseCounterDeclaredName } from './counterDeclared';
import { parseCounterDeclaredContact } from './counterDeclaredFill';
import { counterCollectedWriteConflict } from './counterKnownCustomerBinding';
import { parseIdentityResolution } from './counterIdentityResolution';

/** Retry only this tab's collected personal phone after restore or creation. No identity inference. */
export function counterCollectedPhoneReplay(session: CounterSession | null, tab: SlipTabState | undefined,
  activeSessionId: string | undefined, newlyRegisteredId: number | null): { key: string; submittedJson: string } | null {
  if (!session || !tab?.customerId || activeSessionId !== session.id || !session.collectedAt
    || tab.slipType === 'SALE' || session.status === 'CANCELLED' || session.status === 'EXPIRED'
    || (session.slipId != null && session.slipId !== tab.savedSlipId) || session.pcTabKey !== tab.id
    || (session.plateNo ?? '').trim() !== tab.plateNo.trim()
    || counterCollectedWriteConflict(session, tab) != null) return null;
  let declared: Record<string, unknown>;
  try { declared = JSON.parse(session.submittedJson ?? '{}').declared; } catch { return null; }
  if (!declared || declared.party === 'CORPORATE') return null;
  const phone = parseCounterDeclaredContact(session.submittedJson)?.phone;
  if (!phone) return null;
  if (parseIdentityResolution(session.identityResolution)?.outcome === 'AMBIGUOUS') return null;
  const sameConfirmedCustomer = session.customerId === tab.customerId;
  const sameNewCustomer = newlyRegisteredId === tab.customerId
    && parseCounterDeclaredName(session.submittedJson)?.normalize('NFKC').replace(/\s+/gu, '')
      === tab.customerName.normalize('NFKC').replace(/\s+/gu, '');
  if (!sameConfirmedCustomer && !sameNewCustomer) return null;
  // Replaying a collected phone must not replay plate/address/occupation edits made since then.
  return { key: JSON.stringify([session.id, tab.customerId, phone]),
    submittedJson: JSON.stringify({ declared: { phone } }) };
}
