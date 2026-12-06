// Read scheduling only. Parent owns whole-cut validation, errors and write/unknown
// recovery. intervalMs is a local starting point, not a latency/capacity promise.
export function createFieldWorkPolling({ controller, clock, intervalMs = 1000 }) {
  if (!controller || ['getSnapshot', 'subscribe', 'refresh'].some(k => typeof controller[k] !== 'function') ||
    !clock || ['setTimeout', 'clearTimeout'].some(k => typeof clock[k] !== 'function') ||
    !Number.isSafeInteger(intervalMs) || intervalMs < 1000) throw new TypeError('field polling: invalid configuration');
  let active = false, disposed = false, timer = null, flight = false, generation = 0;
  function eligible() {
    if (!active || disposed) return null;
    const s = controller.getSnapshot();
    return s && ['ready', 'error'].includes(s.status) && typeof s.workId === 'string' && s.workId &&
      s.view ? s.workId : null;
  }
  function cancelTimer() {
    generation++;
    if (timer !== null) { clock.clearTimeout(timer.id); timer = null; }
  }
  function reconcile() {
    const workId = eligible();
    if (!workId || flight) { if (timer !== null) cancelTimer(); return; }
    if (timer?.workId === workId) return;
    cancelTimer();
    const token = generation;
    const pending = { id: null, workId };
    timer = pending;
    pending.id = clock.setTimeout(() => {
      if (disposed || token !== generation || timer !== pending) return;
      timer = null;
      if (eligible() !== workId || flight) { reconcile(); return; }
      // Establish the guard before invoking a parent that synchronously publishes.
      flight = true;
      Promise.resolve().then(() => {
        if (!disposed && active && token === generation && eligible() === workId) return controller.refresh({ background: true });
      }).catch(() => {
        // Parent refresh publishes its own read error. Do not fabricate a new
        // success/view, clear an unknown write, or perform query/send recovery.
      }).finally(() => { flight = false; reconcile(); });
    }, intervalMs);
  }
  const unsubscribe = controller.subscribe(reconcile);
  if (typeof unsubscribe !== 'function') throw new TypeError('field polling: invalid subscription');
  return {
    setActive(value) {
      if (typeof value !== 'boolean') throw new TypeError('field polling: invalid active flag');
      if (disposed || value === active) return;
      active = value; cancelTimer(); reconcile();
    },
    dispose() {
      if (disposed) return;
      disposed = true; active = false; cancelTimer(); unsubscribe();
    },
  };
}
