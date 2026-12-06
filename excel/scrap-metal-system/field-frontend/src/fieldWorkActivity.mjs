// Browser foreground/online gating only, owned once by main, never by a React
// effect teardown. Pausing reads does not discard a draft, outcome or capability.
export function bindFieldWorkReadActivity({ connection, page, events, network }) {
  if (!connection || typeof connection.setReadActivity !== 'function' ||
    !page || !events || !network || [page, events].some(target =>
      ['addEventListener', 'removeEventListener'].some(key => typeof target[key] !== 'function')))
    throw new TypeError('field read activity: invalid environment');
  let disposed = false;
  const sync = () => { if (!disposed) connection.setReadActivity(page.visibilityState === 'visible' && network.onLine === true); };
  page.addEventListener('visibilitychange', sync);
  events.addEventListener('online', sync); events.addEventListener('offline', sync);
  sync();
  return () => {
    if (disposed) return; disposed = true;
    page.removeEventListener('visibilitychange', sync);
    events.removeEventListener('online', sync); events.removeEventListener('offline', sync);
    connection.setReadActivity(false);
  };
}
