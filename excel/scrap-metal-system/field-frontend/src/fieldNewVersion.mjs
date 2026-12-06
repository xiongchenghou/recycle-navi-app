// A newer field build on the server (v20, 大王 approved D's draft): this page compares the entry bundle its index.html names
// (Vite: /field/assets/index-<hash>.js) with the one it was loaded from, every 90 s while visible (and when it becomes
// visible again). A difference shows the 「新しいバージョンがあります」 band; 「更新」 reloads the page — only while nothing is
// on its way or unknown and every typed value is already in this device's journal (the gate below). Display state only.
const ENTRY = /<script\b[^>]*\bsrc="([^"]*\/assets\/index-[^"/]+\.js)"/;
export const NEW_VERSION_CHECK_MS = 90000;
export const entryOfHtml = html => { const m = typeof html === 'string' ? html.match(ENTRY) : null; return m ? m[1] : null; };
export function currentEntry(doc = globalThis.document) {
  const src = [...(doc?.querySelectorAll?.('script[type="module"][src]') || [])].map(s => s.getAttribute('src')).find(s => /\/assets\/index-[^/]+\.js$/.test(s || ''));
  return src || null;
}
const path = (value, base) => { try { return new URL(value, base).pathname; } catch { return value; } };

// The shared state: is a newer build there, and what keeps 「更新」 grey (work on its way / unknown, a value not yet handed
// over on the detail page). Screens draw the band from it; nothing else reads it.
let state = Object.freeze({ available: false, blocked: false });
const blockers = new Map(), listeners = new Set();
const publish = patch => { const next = { ...state, ...patch }; if (next.available === state.available && next.blocked === state.blocked) return; state = Object.freeze(next); for (const f of [...listeners]) { try { f(); } catch { /* display only */ } } };
export const fieldUpdateStore = {
  getSnapshot: () => state,
  subscribe(listener) { listeners.add(listener); return () => listeners.delete(listener); },
  setAvailable(value) { publish({ available: value === true }); },
  setBlocked(key, value) { if (value) blockers.set(key, true); else blockers.delete(key); publish({ blocked: blockers.size > 0 }); },
  reset() { blockers.clear(); publish({ available: false, blocked: false }); },
};

// Polls index.html; never throws; stops itself once a new build has been seen. Returns a stop function.
export function watchNewVersion({ fetchImpl = globalThis.fetch, doc = globalThis.document, win = globalThis.window, intervalMs = NEW_VERSION_CHECK_MS, store = fieldUpdateStore } = {}) {
  const mine = currentEntry(doc);
  if (!mine || typeof fetchImpl !== 'function' || !win) return () => {};
  const base = win.location.href, index = new URL('./', base).href;
  let stopped = false, flight = false, timer = null;
  const check = async () => {
    if (stopped || flight || doc.visibilityState === 'hidden') return;
    flight = true;
    try {
      const response = await fetchImpl(index, { cache: 'no-store', credentials: 'same-origin', redirect: 'follow' });
      if (!response.ok) return;
      const theirs = entryOfHtml(await response.text());
      if (!stopped && theirs && path(theirs, index) !== path(mine, base)) { store.setAvailable(true); stop(); }
    } catch { /* offline or a server hiccup: the next check tries again */ } finally { flight = false; }
  };
  const onVisible = () => { if (doc.visibilityState === 'visible') check(); };
  const stop = () => { stopped = true; if (timer) win.clearInterval(timer); doc.removeEventListener?.('visibilitychange', onVisible); };
  timer = win.setInterval(check, intervalMs);
  doc.addEventListener?.('visibilitychange', onVisible);
  return stop;
}
