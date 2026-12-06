import type { CounterSession } from '../api/counter';
import type { SlipTabState } from '../types';
import { isCounterSessionDiscarded } from './counterDiscardedSessions';

/** Save-and-close does not perform SlipForm's authoritative identity read/attachment. Route scanned edits back to that save path. */
export function counterSaveCloseNeedsNormalSave(tab: SlipTabState, sessions: CounterSession[]): boolean {
  if (tab.savedSlipId != null && !tab.isDirty) return false;
  if (tab.transactionProfileChoice) return true;
  return sessions.some(session => session.pcTabKey === tab.id && !isCounterSessionDiscarded(tab.id, session.id)
    && !['CANCELLED','EXPIRED'].includes(session.status ?? '')
    && (session.slipId == null || session.slipId === tab.savedSlipId));
}
