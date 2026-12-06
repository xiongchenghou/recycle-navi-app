import type { CounterRecoverySession } from '../api/counter';
import { isCounterDispatchQuarantined, isCounterSessionDiscarded } from './counterDiscardedSessions';

export const COUNTER_RECOVERY_EVENT = 'counter-recovery-open';
export const counterBusyToastId = (deviceId: string) => `counter-busy:${deviceId}`;
export function openCounterRecovery(deviceId: string, tabId?: string) {
  window.dispatchEvent(new CustomEvent(COUNTER_RECOVERY_EVENT, { detail: { deviceId, tabId } }));
}

/** 車号は表示だけ。元タブまたは保存済み伝票 ID の一致でしか開かない。 */
export function recoveryTab(session: CounterRecoverySession,
  tabs: { id: string; savedSlipId?: number | null; counterResetAt?: number }[]): string | null {
  if (session.slipId != null) return tabs.find(tab => tab.savedSlipId === session.slipId)?.id ?? null;
  const tab = tabs.find(tab => tab.id === session.pcTabKey && tab.savedSlipId == null && tab.counterResetAt == null);
  if (!tab) return null;
  // Reset preserves the tab ID but starts another order. There is no proven session-generation link.
  // Do not compare the backend clock with Date.now() to infer ownership after a reset.
  try {
    if (isCounterSessionDiscarded(tab.id, session.sessionId) || isCounterDispatchQuarantined(tab.id, session.sessionId)) return null;
  } catch { return null; }
  return tab.id;
}
export function recoveryAction(session: CounterRecoverySession): 'SUSPEND' | 'RESUME' | null {
  if (!session.canManage) return null;
  if (session.status === 'SUSPENDED') return 'RESUME';
  return ['PENDING','IN_PROGRESS'].includes(session.status) ? 'SUSPEND' : null;
}
