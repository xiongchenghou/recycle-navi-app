import test from 'node:test';
import assert from 'node:assert/strict';
import { entryOfHtml, currentEntry, watchNewVersion, fieldUpdateStore } from './fieldNewVersion.mjs';

// v20 (大王 approved D's draft): a newer build on the server shows the 「新しいバージョンがあります」 band.
const html = hash => `<!doctype html><head><script type="module" crossorigin src="/field/assets/index-${hash}.js"></script></head>`;
const doc = (hash, visibility = 'visible') => { const listeners = {};
  return { visibilityState: visibility, querySelectorAll: () => [{ getAttribute: () => `/field/assets/index-${hash}.js` }],
    addEventListener: (k, f) => { listeners[k] = f; }, removeEventListener: () => {}, fire: k => listeners[k]?.() }; };
const win = () => { const timers = []; return { location: { href: 'https://app.example/field/#home' }, setInterval: f => { timers.push(f); return timers.length; }, clearInterval() {}, tick: () => Promise.all(timers.map(f => f())) }; };
const store = () => { let s = { available: false }; return { setAvailable: v => { s = { available: v }; }, get: () => s.available }; };

test('entries are read from index.html and from the loaded page', () => {
  assert.equal(entryOfHtml(html('AbC123')), '/field/assets/index-AbC123.js');
  assert.equal(entryOfHtml('<html>no script</html>'), null);
  assert.equal(currentEntry(doc('x')), '/field/assets/index-x.js');
});
test('a different entry bundle on the server marks a new version; the same one does not; the index is read without cache', async () => {
  for (const [served, expected] of [['old', false], ['new', true]]) {
    const calls = [], w = win(), s = store();
    watchNewVersion({ doc: doc('old'), win: w, store: s, fetchImpl: async (url, init) => { calls.push([url, init.cache]); return { ok: true, text: async () => html(served) }; } });
    await w.tick();
    assert.equal(s.get(), expected, served);
    assert.deepEqual(calls, [['https://app.example/field/', 'no-store']]);
  }
});
test('no read while the page is hidden; becoming visible checks at once; a failed read changes nothing', async () => {
  const d = doc('old', 'hidden'), w = win(), s = store(); let calls = 0;
  watchNewVersion({ doc: d, win: w, store: s, fetchImpl: async () => { calls++; return { ok: true, text: async () => html('new') }; } });
  await w.tick(); assert.equal(calls, 0);
  d.visibilityState = 'visible'; await d.fire('visibilitychange'); await new Promise(r => setTimeout(r, 0));
  assert.equal(calls, 1); assert.equal(s.get(), true);
  const s2 = store(), w2 = win();
  watchNewVersion({ doc: doc('old'), win: w2, store: s2, fetchImpl: async () => { throw new Error('offline'); } });
  await w2.tick(); assert.equal(s2.get(), false);
});
test('a dev page (no built entry) never polls', async () => {
  let calls = 0; const w = win();
  watchNewVersion({ doc: { ...doc('x'), querySelectorAll: () => [{ getAttribute: () => '/src/main.jsx' }] }, win: w, fetchImpl: async () => { calls++; } });
  await w.tick(); assert.equal(calls, 0);
});
test('「更新」 is grey while any part says something is on its way / unknown / not yet journalled', () => {
  fieldUpdateStore.reset();
  fieldUpdateStore.setBlocked('work', true); fieldUpdateStore.setBlocked('entry', true);
  assert.equal(fieldUpdateStore.getSnapshot().blocked, true);
  fieldUpdateStore.setBlocked('work', false); assert.equal(fieldUpdateStore.getSnapshot().blocked, true, 'the typed value still waits');
  fieldUpdateStore.setBlocked('entry', false); assert.equal(fieldUpdateStore.getSnapshot().blocked, false);
  fieldUpdateStore.reset();
});
