import { useCounterDeviceStore } from '../stores/useCounterDeviceStore';
import type { CounterRecoverySession, CounterSession } from '../api/counter';
import type { SlipTabState } from '../types';
import { counterOrderContext } from './counterRestartContext';

const links = new Map<string, Map<string, string | undefined>>();
const operations = new Map<string, number>();
const acknowledged = new Set<string>();
const unknownEnds = new Map<string, { deviceId: string; row: CounterRecoverySession }>();
const closing = new Set<string>();
const metadata = new Map<string, 'UNKNOWN' | 'EMPTY' | 'HELD'>();
export function markCounterTabRestoreUnknown(tabId: string) {
  metadata.set(tabId, 'UNKNOWN'); acknowledged.delete(tabId);
}
export function completeCounterTabRestore(tabId: string, sessions: CounterSession[]) {
  if (!Array.isArray(sessions) || sessions.some(session => !session || typeof session.id !== 'string' || typeof session.status !== 'string')) {
    throw new Error('counterRecovery.metadataUnknown');
  }
  sessions.forEach(session => rememberCounterTabSession(tabId, session));
  metadata.set(tabId, links.has(tabId) ? 'HELD' : 'EMPTY');
}
export function rememberCounterTabSession(tabId: string, session: Pick<CounterSession, 'id' | 'deviceId' | 'status' | 'collectedAt'>) {
  const rows = links.get(tabId) ?? new Map<string, string | undefined>();
  if (['CANCELLED', 'EXPIRED', 'COMPLETED'].includes(session.status ?? '') || session.collectedAt) rows.delete(session.id);
  else { rows.set(session.id, session.deviceId); acknowledged.delete(tabId); }
  if (rows.size) links.set(tabId, rows); else links.delete(tabId);
}
export function beginCounterTabOperation(tabId: string): () => void {
  operations.set(tabId, (operations.get(tabId) ?? 0) + 1); acknowledged.delete(tabId);
  let finished = false;
  return () => {
    if (finished) return;
    finished = true;
    const count = (operations.get(tabId) ?? 1) - 1;
    if (count) operations.set(tabId, count); else operations.delete(tabId);
  };
}
export function counterTabNeedsRelease(tabId: string): boolean {
  if (operations.has(tabId) || closing.has(tabId) || metadata.get(tabId) === 'UNKNOWN') return true;
  if (acknowledged.has(tabId)) return false;
  return links.has(tabId) || useCounterDeviceStore.getState().state?.live?.pcTabKey === tabId;
}
export function forgetClosedCounterTab(tabId: string) {
  for (const sessionId of links.get(tabId)?.keys() ?? []) unknownEnds.delete(sessionId);
  links.delete(tabId); acknowledged.delete(tabId); metadata.delete(tabId);
}
const terminal = (status: string) => ['CANCELLED', 'EXPIRED', 'COMPLETED'].includes(status);

/** 一括でも全対象を解放してから閉じる。失敗・新Bへの切替はどの入力も削除しない。 */
export async function releaseCounterTabsForClose(ids: readonly string[], getTab: (id: string) => SlipTabState | undefined): Promise<boolean> {
  const targets = ids.map(id => ({ id, tab: getTab(id) })).filter((x): x is { id: string; tab: SlipTabState } => !!x.tab);
  const snapshots = new Map(targets.map(x => [x.id, counterOrderContext(x.tab)]));
  const current = () => targets.every(x => { const now = getTab(x.id); return now && counterOrderContext(now) === snapshots.get(x.id); });
  const held = targets.filter(x => counterTabNeedsRelease(x.id));
  if (held.some(x => operations.has(x.id) || closing.has(x.id))) throw new Error('counterRecovery.closeBusy');
  if (!held.length) return true;
  held.forEach(x => closing.add(x.id));
  try {
    const api = await import('../api/counter');
    for (const { id } of held) {
      if (metadata.get(id) === 'UNKNOWN' || !links.get(id)?.size) {
        markCounterTabRestoreUnknown(id);
        // Existing same-tab endpoint is available to legacy owners too; no ADMIN/OP device roster is needed.
        const sessions = await api.listCounterSessionsByTab(id);
        if (!current() || operations.has(id)) throw new Error('counterRecovery.contextChanged');
        completeCounterTabRestore(id, sessions);
      }
      const known = new Map(links.get(id));
      for (const [sessionId, deviceId] of known) {
        if (!deviceId || !current()) throw new Error('counterRecovery.contextChanged');
        const previous = unknownEnds.get(sessionId);
        const row: CounterRecoverySession = previous?.row ?? { sessionId, updatedAt: '', status: '', step: '', canManage: false };
        const read = await api.resolveCounterEnd(deviceId, row);
        if (!current()) throw new Error('counterRecovery.contextChanged');
        if (!terminal(read.status)) {
          // A prior POST could still complete. Only read again; never create a second write after uncertainty.
          if (previous || !read.updatedAt || !['PENDING', 'IN_PROGRESS', 'SUSPENDED'].includes(read.status)) throw new Error('counterRecovery.closeUnknown');
          const exact = { ...row, status: read.status, updatedAt: read.updatedAt };
          try { await api.endCounterSession(deviceId, exact); }
          catch (error) {
            const status = (error as { response?: { status?: number } }).response?.status;
            if (status && status < 500) throw error;
            unknownEnds.set(sessionId, { deviceId, row: exact });
            const result = await api.resolveCounterEnd(deviceId, exact);
            if (!terminal(result.status)) throw new Error('counterRecovery.closeUnknown');
          }
        }
        unknownEnds.delete(sessionId);
        rememberCounterTabSession(id, { id: sessionId, status: 'CANCELLED' });
      }
      if (!current() || operations.has(id) || links.get(id)?.size) throw new Error('counterRecovery.contextChanged');
      acknowledged.add(id);
    }
    if (!current()) throw new Error('counterRecovery.contextChanged');
    return true;
  } finally { held.forEach(x => closing.delete(x.id)); }
}
