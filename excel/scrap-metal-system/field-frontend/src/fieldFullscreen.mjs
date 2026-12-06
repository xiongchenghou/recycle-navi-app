// Browser display state only. No session, work, storage or transport capability belongs here.
export function createFieldFullscreen({ getDocument = () => typeof document === 'undefined' ? undefined : document } = {}) {
  const listeners = new Set();
  const read = doc => ({
    active: Boolean(doc?.fullscreenElement),
    supported: doc?.fullscreenEnabled !== false && typeof doc?.documentElement?.requestFullscreen === 'function' && typeof doc?.exitFullscreen === 'function',
  });
  let snapshot = Object.freeze({ ...read(getDocument()), pending: false, error: '' });
  const publish = (doc, { pending = snapshot.pending, error = snapshot.error } = {}) => {
    const next = { ...read(doc), pending, error };
    if (Object.keys(next).every(key => next[key] === snapshot[key])) return;
    snapshot = Object.freeze(next);
    for (const listener of listeners) listener();
  };
  return {
    getSnapshot: () => snapshot,
    subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
    connect() {
      const doc = getDocument();
      const changed = () => publish(doc, { error: '' });
      doc?.addEventListener?.('fullscreenchange', changed);
      changed();
      return () => doc?.removeEventListener?.('fullscreenchange', changed);
    },
    toggle() {
      if (snapshot.pending) return Promise.resolve(false);
      const doc = getDocument(), active = Boolean(doc?.fullscreenElement);
      if (active ? typeof doc?.exitFullscreen !== 'function' : !read(doc).supported) {
        publish(doc, { pending: false, error: 'unsupported' });
        return Promise.resolve(false);
      }
      publish(doc, { pending: true, error: '' });
      try {
        // Start inside the caller's click. Deferring this call would lose transient user activation.
        const request = active ? doc.exitFullscreen() : doc.documentElement.requestFullscreen({ navigationUI: 'hide' });
        return Promise.resolve(request).then(() => {
          publish(doc, { pending: false, error: '' });
          return true;
        }, () => {
          publish(doc, { pending: false, error: 'failed' });
          return false;
        });
      } catch {
        publish(doc, { pending: false, error: 'failed' });
        return Promise.resolve(false);
      }
    },
  };
}
