import test from 'node:test';
import assert from 'node:assert/strict';
import { createFieldWorkConnection } from './fieldWorkConnection.mjs';
import { bindFieldWorkReadActivity } from './fieldWorkActivity.mjs';
import { readFileSync } from 'node:fs';

const flush = async () => { for (let i = 0; i < 12; i++) await Promise.resolve(); };
function clock() {
  let now = 0, id = 0; const timers = new Map(), old = new Map();
  return { setTimeout(fn, delay) { const key = ++id; timers.set(key, { fn, at: now + delay }); old.set(key, fn); return key; },
    clearTimeout(key) { timers.delete(key); }, size: () => timers.size, ids: () => [...timers.keys()], stale: key => old.get(key)(),
    advance(ms) { now += ms; for (const [key, value] of [...timers]) if (value.at <= now) { timers.delete(key); value.fn(); } } };
}
function setup() {
  const events = new Set(), parents = [], timer = clock(); let status = 'paired', client = {};
  const connection = createFieldWorkConnection({ clock: timer,
    session: { getSnapshot: () => ({ status }), subscribe: fn => events.add(fn), getWorkClient: () => client },
    createController() {
      let state = { status: 'ready', workId: 'work-A', view: { cut: 1 } }; const listeners = new Set();
      const p = { calls: 0, invalidations: 0, resolve: null, getSnapshot: () => state,
        subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); },
        update(patch) { state = { ...state, ...patch }; for (const fn of [...listeners]) fn(); },
        refresh() { p.calls++; p.update({ status: 'loading' }); return new Promise(resolve => { p.resolve = () => { p.update({ status: 'ready' }); resolve(); }; }); },
        invalidate() { p.invalidations++; p.update({ status: 'idle', workId: null, view: null }); } };
      parents.push(p); return p;
    } });
  return { connection, timer, parents, qualify(next) { status = next; if (next === 'paired') client = {}; for (const fn of events) fn(); } };
}
test('App bridge is inactive by default; foreground activates one read, presentation never duplicates it', async () => {
  const h = setup(), parent = h.connection.getController();
  h.timer.advance(5000); await flush(); assert.equal(parent.calls, 0);
  assert.equal(typeof h.connection.setReadActivity, 'function'); h.connection.setReadActivity(true);
  for (let i = 0; i < 10; i++) assert.strictEqual(h.connection.getController(), parent);
  assert.equal(h.timer.size(), 1); h.timer.advance(1000); await flush(); assert.equal(parent.calls, 1);
  h.connection.setReadActivity(false); parent.resolve(); await flush(); assert.equal(h.timer.size(), 0);
  assert.equal(parent.invalidations, 0); h.connection.setReadActivity(true); assert.equal(h.timer.size(), 1);
  h.connection.setReadActivity(false);
});
test('qualification leave stops and fences old flight; fresh capability has only its own timer', async () => {
  const h = setup(), old = h.connection.getController();
  assert.equal(typeof h.connection.setReadActivity, 'function'); h.connection.setReadActivity(true);
  h.timer.advance(1000); await flush(); assert.equal(old.calls, 1);
  h.qualify('leaving'); assert.equal(h.timer.size(), 0); assert.equal(old.invalidations, 1);
  h.qualify('paired'); const fresh = h.connection.getController(); assert.notStrictEqual(fresh, old);
  assert.equal(h.timer.size(), 1); old.resolve(); await flush(); assert.equal(h.timer.size(), 1);
  h.timer.advance(1000); await flush(); assert.equal(fresh.calls, 1); assert.equal(old.calls, 1);
  h.connection.setReadActivity(false); fresh.resolve(); await flush(); assert.equal(h.timer.size(), 0);
});
test('pause cannot discard unknown state or draft; stale timer never reads a newly unknown work', async () => {
  const h = setup(), p = h.connection.getController();
  assert.equal(typeof h.connection.setReadActivity, 'function'); h.connection.setReadActivity(true);
  const id = h.timer.ids()[0]; p.update({ status: 'create-unknown', workId: null, view: null, plate: '0', error: 'FIELD_CREATE_UNKNOWN' });
  h.timer.stale(id); await flush(); assert.equal(p.calls, 0);
  h.connection.setReadActivity(false); h.connection.setReadActivity(true); h.timer.advance(5000); await flush();
  assert.equal(p.calls, 0); assert.equal(p.getSnapshot().plate, '0'); assert.equal(p.getSnapshot().error, 'FIELD_CREATE_UNKNOWN');
  assert.equal(p.invalidations, 0); h.connection.setReadActivity(false);
});

function surface(initial = {}) {
  const handlers = new Map();
  return { ...initial, handlers, addEventListener(name, fn) { if (!handlers.has(name)) handlers.set(name, new Set()); handlers.get(name).add(fn); },
    removeEventListener(name, fn) { handlers.get(name)?.delete(fn); }, fire(name) { for (const fn of [...(handlers.get(name) ?? [])]) fn(); } };
}
test('visible and online browser gate resumes reads without any qualification or write action', () => {
  const calls = [], page = surface({ visibilityState: 'visible' }), events = surface(), network = { onLine: true };
  const stop = bindFieldWorkReadActivity({ connection: { setReadActivity: value => calls.push(value) }, page, events, network });
  assert.deepEqual(calls, [true]); page.visibilityState = 'hidden'; page.fire('visibilitychange'); assert.equal(calls.at(-1), false);
  page.visibilityState = 'visible'; network.onLine = false; page.fire('visibilitychange'); assert.equal(calls.at(-1), false);
  network.onLine = true; events.fire('online'); assert.equal(calls.at(-1), true);
  network.onLine = false; events.fire('offline'); assert.equal(calls.at(-1), false); stop();
});
test('missing online/visibility proof fails closed; cleanup fences even a captured stale browser callback', () => {
  const calls = [], page = surface({ visibilityState: 'visible' }), events = surface(), network = {};
  const stop = bindFieldWorkReadActivity({ connection: { setReadActivity: value => calls.push(value) }, page, events, network });
  assert.equal(calls.at(-1), false); const stale = [...page.handlers.get('visibilitychange')][0];
  stop(); stop(); network.onLine = true; stale();
  assert.equal(calls.at(-1), false); assert.equal(page.handlers.get('visibilitychange').size, 0);
  assert.equal(events.handlers.get('online').size, 0); assert.equal(events.handlers.get('offline').size, 0);
});
test('browser activity is attached once outside React so StrictMode/locale teardown cannot own a controller', () => {
  const main = readFileSync(new URL('./main.jsx', import.meta.url), 'utf8');
  assert.match(main, /import \{ bindFieldWorkReadActivity \} from ['"]\.\/fieldWorkActivity\.mjs['"]/);
  const bind = main.indexOf('bindFieldWorkReadActivity({ connection: workConnection');
  assert.ok(bind > main.indexOf('const workConnection =') && bind < main.indexOf('createRoot('));
  assert.match(main, /page: document, events: window, network: navigator/);
});
