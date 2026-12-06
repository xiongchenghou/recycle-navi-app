/**
 * 「新規」で外した受付の再読込・遅延応答による復活を防ぐ。
 * UUID だけを保持する（署名・証件・お客様の情報は入れない）。
 * サーバの解放に失敗しても消さず、同じタブで何度新規にしても前の印を残す。
 */
const prefix = 'counter-discarded-sessions:';
const inMemory = new Map<string, Set<string>>();

function read(tabId: string): string[] {
  const raw = localStorage.getItem(prefix + tabId);
  if (raw == null) return [];
  const parsed: unknown = JSON.parse(raw);
  if (!Array.isArray(parsed) || parsed.some((id) => typeof id !== 'string')) {
    throw new Error('Invalid discarded counter session record');
  }
  return parsed;
}

export function isCounterSessionDiscarded(tabId: string, sessionId: string): boolean {
  return inMemory.get(tabId)?.has(sessionId) === true || read(tabId).includes(sessionId);
}

export function discardCounterSession(tabId: string, sessionId: string): void {
  const known = inMemory.get(tabId) ?? new Set<string>();
  known.add(sessionId);
  inMemory.set(tabId, known); // 書けなくても現在の画面へは戻さない。呼び出し元が失敗を明示する。
  const ids = [...new Set([...read(tabId), ...known])];
  localStorage.setItem(prefix + tabId, JSON.stringify(ids));
  if (!read(tabId).includes(sessionId)) throw new Error('Discarded counter session was not persisted');
}

/** POST 応答待ちに伝票が変わった受付。業務へは戻さず、取消・中断の入口だけ残す。 */
export function isCounterDispatchQuarantined(tabId: string, sessionId: string): boolean {
  return isCounterSessionDiscarded('dispatch:' + tabId, sessionId);
}

export function quarantineCounterDispatch(tabId: string, sessionId: string): void {
  discardCounterSession('dispatch:' + tabId, sessionId);
}
