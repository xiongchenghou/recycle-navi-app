// Calls workConnection.restoreReadings() once per work, the first time that work is ready.
// A refused or failed restore is reported through onError and retried the next time the work is ready and its backoff
// (1 s, doubling to 30 s per work) has passed, so polling can never turn a refusal into a retry storm and a transient
// failure never silently leaves the page without its recovered drafts. A later success is reported through onSuccess.
const FIRST_BACKOFF_MS = 1000, MAX_BACKOFF_MS = 30000;
export function createFieldRestoreTrigger({ restoreReadings, onError = () => {}, onSuccess = () => {}, now = () => Date.now() } = {}) {
  const restored = new Set(), inFlight = new Set(), failures = new Map(); // workId -> { count, nextAt }
  const report = (callback, value) => { try { callback(value); } catch { /* reporting must not throw */ } };
  const fail = (workId, error) => {
    inFlight.delete(workId);
    const count = (failures.get(workId)?.count ?? 0) + 1;
    failures.set(workId, { count, nextAt: now() + Math.min(FIRST_BACKOFF_MS * 2 ** (count - 1), MAX_BACKOFF_MS) });
    report(onError, error);
  };
  const succeed = workId => { inFlight.delete(workId); restored.add(workId); const hadFailed = failures.delete(workId); if (hadFailed) report(onSuccess); };
  return function onWorkState(state) {
    const workId = state?.workId;
    if (state?.status !== 'ready' || !workId || restored.has(workId) || inFlight.has(workId) || typeof restoreReadings !== 'function') return;
    if ((failures.get(workId)?.nextAt ?? 0) > now()) return;
    inFlight.add(workId);
    let pending;
    try { pending = restoreReadings(); } catch (error) { fail(workId, error); return; }
    Promise.resolve(pending).then(() => succeed(workId), error => fail(workId, error));
  };
}
