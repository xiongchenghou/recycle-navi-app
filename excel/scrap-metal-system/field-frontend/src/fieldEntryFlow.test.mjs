import test from 'node:test';
import assert from 'node:assert/strict';
import { createFieldEntryFlow } from './fieldEntryFlow.mjs';
import { ENTRY_POLL_MS, REGISTERED_SHOW_MS } from './fieldEntryView.mjs';

// 外場の平板の入場の流れ（D 草稿 v1・大王 2026-10-20 ⑤〜⑩）
const tick = () => new Promise(resolve => setImmediate(resolve));
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };

function fakeSession(initial = { status: 'idle', error: '', revision: 0 }) {
  let s = Object.freeze(initial);
  const listeners = new Set();
  return {
    getSnapshot: () => s,
    subscribe(l) { listeners.add(l); return () => listeners.delete(l); },
    publish(next) { s = Object.freeze({ ...s, ...next }); for (const l of [...listeners]) l(); },
    listeners,
  };
}
function fakeTimers() {
  let id = 0;
  const intervals = new Map(), timeouts = new Map();
  return {
    setInterval(fn, ms) { intervals.set(++id, { fn, ms }); return id; },
    clearInterval(i) { intervals.delete(i); },
    setTimeout(fn, ms) { timeouts.set(++id, { fn, ms }); return id; },
    clearTimeout(i) { timeouts.delete(i); },
    intervals, timeouts,
    fireIntervals() { for (const { fn } of [...intervals.values()]) fn(); },
    fireTimeouts() { const all = [...timeouts.entries()]; timeouts.clear(); for (const [, { fn }] of all) fn(); },
  };
}
function harness({ key = false, session = fakeSession() } = {}) {
  const calls = { enter: 0, code: [], enroll: [], recover: [] };
  const answers = { enter: [], code: [], enroll: [], recover: [] };
  const take = (list, fallback) => (list.length ? list.shift() : fallback);
  let hasKey = key;
  const entry = {
    hasKey: () => hasKey,
    async enterWithKey() { calls.enter++; const a = take(answers.enter, { kind: 'retry' }); return typeof a === 'function' ? a() : a; },
    async code(c) { calls.code.push(c); const a = take(answers.code, { kind: 'unknown' }); return typeof a === 'function' ? a() : a; },
    async enroll(c, choice, name) { calls.enroll.push([c, choice, name]); const a = take(answers.enroll, { kind: 'unknown' }); return typeof a === 'function' ? a() : a; },
    async recoverEnded(options) { calls.recover.push(options); const a = take(answers.recover, false); return typeof a === 'function' ? a() : a; },
  };
  const timers = fakeTimers();
  const flow = createFieldEntryFlow({ entry, session, timers });
  return { flow, entry, session, timers, calls, answers, setKey: v => { hasKey = v; }, view: () => flow.getSnapshot().view, upgrade: () => flow.getSnapshot().upgrade };
}

test('a new device: ⑤ → ⑥ → ⑦ → ⑧ → ⑨ (6 s) → work', async () => {
  const h = harness();
  h.flow.start();
  assert.deepEqual(h.view(), { kind: 'unregistered' });
  assert.equal(h.calls.enter, 0, 'no key, no request');
  h.flow.toCode();
  assert.deepEqual(h.view(), { kind: 'code', notice: null });
  h.answers.code.push({ kind: 'choose', codeKind: 'REGISTER' });
  assert.deepEqual(await h.flow.submitCode('123456'), { status: 'entry' });
  assert.deepEqual(h.view(), { kind: 'choose', code: '123456' });
  h.flow.choose('REGISTER');
  assert.deepEqual(h.view(), { kind: 'name', code: '123456', choice: 'REGISTER', notice: null });
  h.flow.submitName('   ');
  assert.equal(h.calls.enroll.length, 0, 'an empty name cannot be sent');
  h.answers.enroll.push(() => { h.session.publish({ status: 'paired' }); return { kind: 'joined', registered: '外場 DT3' }; });
  h.flow.submitName('  外場   DT3 ');
  assert.equal(h.flow.getSnapshot().busy, true);
  await tick();
  assert.deepEqual(h.calls.enroll, [['123456', 'REGISTER', '外場 DT3']]);
  assert.deepEqual(h.view(), { kind: 'registered', name: '外場 DT3', then: 'joined' });
  assert.equal(h.flow.getSnapshot().busy, false);
  assert.deepEqual([...h.timers.timeouts.values()].map(t => t.ms), [REGISTERED_SHOW_MS]);
  h.timers.fireTimeouts();
  assert.deepEqual(h.view(), { kind: 'joined' });
  assert.equal(h.timers.timeouts.size, 0);
});

test('「つづける」 leaves ⑨ at once and the 6-second timer is dropped', async () => {
  const h = harness();
  h.flow.start(); h.flow.toCode();
  h.answers.code.push({ kind: 'joined', registered: '外場 DT3' });
  await h.flow.submitCode('123456');
  assert.equal(h.timers.timeouts.size, 1);
  h.flow.next();
  assert.deepEqual(h.view(), { kind: 'joined' });
  assert.equal(h.timers.timeouts.size, 0);
});

test('a registered device enters with its key; a network failure re-asks every 10 s, quietly, until it answers', async () => {
  const h = harness({ key: true });
  h.flow.start();
  assert.deepEqual(h.view(), { kind: 'entering', retrying: false });
  await tick();
  assert.equal(h.calls.enter, 1);
  assert.deepEqual(h.view(), { kind: 'entering', retrying: true });
  assert.deepEqual([...h.timers.intervals.values()].map(t => t.ms), [ENTRY_POLL_MS]);
  h.timers.fireIntervals(); await tick();
  assert.equal(h.calls.enter, 2);
  assert.deepEqual(h.view(), { kind: 'entering', retrying: true });
  assert.equal(h.flow.getSnapshot().busy, false, 'a re-ask never shows busy');
  h.answers.enter.push(() => { h.session.publish({ status: 'paired' }); return { kind: 'joined', registered: null }; });
  h.timers.fireIntervals(); await tick();
  assert.deepEqual(h.view(), { kind: 'joined' });
  assert.equal(h.timers.intervals.size, 0, 'the re-ask stops once in');
});

test('before 営業開始 the page waits and re-asks; today-only waits with the same code and name', async () => {
  const h = harness({ key: true });
  h.answers.enter.push({ kind: 'waiting', name: '外場 DT3', registered: null });
  h.flow.start(); await tick();
  assert.deepEqual(h.view(), { kind: 'waiting', name: '外場 DT3', retry: { kind: 'key' } });
  h.answers.enter.push({ kind: 'waiting', name: '外場 DT3', registered: null });
  h.timers.fireIntervals(); await tick();
  assert.equal(h.calls.enter, 2);
  h.timers.fireIntervals(); await tick();
  assert.equal(h.calls.enter, 3);
  assert.deepEqual(h.view(), { kind: 'waiting', name: '外場 DT3', retry: { kind: 'key' } }, 'a re-ask lost on the network keeps the waiting page');
  const t = harness();
  t.flow.start(); t.flow.toCode();
  t.answers.code.push({ kind: 'choose', codeKind: 'TODAY' });
  await t.flow.submitCode('654321');
  assert.deepEqual(t.view(), { kind: 'name', code: '654321', choice: 'TODAY', notice: null }, 'a today-only code skips ⑦');
  t.answers.enroll.push({ kind: 'waiting', name: null, registered: null });
  t.flow.submitName('予備'); await tick();
  assert.deepEqual(t.view(), { kind: 'waiting', name: '予備', retry: { kind: 'today', code: '654321', name: '予備' } });
  t.answers.enroll.push({ kind: 'waiting', name: null, registered: null });
  t.timers.fireIntervals(); await tick();
  assert.deepEqual(t.calls.enroll, [['654321', 'TODAY', '予備'], ['654321', 'TODAY', '予備']]);
  // 聞き直しの答えがまた「待ち」でも、今日だけのコードのまま待つ（鍵の聞き直しへ落ちない・#1010 A v_today）
  assert.deepEqual(t.view(), { kind: 'waiting', name: '予備', retry: { kind: 'today', code: '654321', name: '予備' } });
  t.timers.fireIntervals(); await tick();
  assert.equal(t.calls.enroll.length, 3);
  assert.equal(t.calls.enter, 0, 'a today-only device has no key to re-ask with');
});

test('a second code while one is on its way is refused (the pairing page shows it failed) and nothing is sent twice', async () => {
  const h = harness();
  h.flow.start(); h.flow.toCode();
  const d = deferred();
  h.answers.code.push(() => d.promise);
  const first = h.flow.submitCode('123456');
  await assert.rejects(h.flow.submitCode('123456'), e => e.code === 'FIELD_OPERATION_BUSY');
  d.resolve({ kind: 'bad' });
  assert.deepEqual(await first, { status: 'entry' });
  assert.deepEqual(h.calls.code, ['123456']);
  assert.deepEqual(h.view(), { kind: 'code', notice: 'bad' });
});

test('ending the connection by hand goes to ⑥; a registered device gets one button to come back with its key', async () => {
  const session = fakeSession({ status: 'paired', error: '', revision: 0 });
  const h = harness({ key: true, session });
  h.flow.start();
  assert.deepEqual(h.view(), { kind: 'joined' });
  session.publish({ status: 'leaving' });
  session.publish({ status: 'idle' });
  assert.deepEqual(h.view(), { kind: 'code', notice: null });
  assert.equal(h.calls.enter, 0, 'not re-entered by itself');
  h.flow.reconnect();
  assert.deepEqual(h.view(), { kind: 'entering', retrying: false });
  await tick();
  assert.equal(h.calls.enter, 1);
  const n = harness({ key: false, session: fakeSession({ status: 'idle', error: '', revision: 0 }) });
  n.flow.start(); n.flow.toCode(); n.flow.reconnect();
  assert.deepEqual(n.view(), { kind: 'code', notice: null }, 'without a key there is nothing to reconnect with');
});

test('the shift closed (qualification 401 on opening): left, then the key comes back in, or ⑥ says the shift ended', async () => {
  for (const key of [true, false]) {
    const session = fakeSession({ status: 'pending', error: '', revision: 0 });
    const h = harness({ key, session });
    h.answers.recover.push(() => { session.publish({ status: 'leaving' }); session.publish({ status: 'idle' }); return true; });
    h.flow.start();
    assert.equal(h.view(), null, 'nothing is decided while the stored connection is being checked');
    session.publish({ status: 'error', error: 'FIELD_QUALIFICATION_FAILED' });
    await tick();
    assert.deepEqual(h.calls.recover, [{ fromRestore: true }]);
    if (key) { assert.deepEqual(h.view().kind, 'entering'); await tick(); assert.equal(h.calls.enter, 1); }
    else assert.deepEqual(h.view(), { kind: 'code', notice: 'ended' });
  }
});

test('a qualification failure that is not a 401 is left to the existing recovery panel, and is checked again only after a new attempt', async () => {
  const session = fakeSession({ status: 'pending', error: '', revision: 0 });
  const h = harness({ key: true, session });
  h.flow.start();
  session.publish({ status: 'error', error: 'FIELD_QUALIFICATION_FAILED' });
  await tick();
  assert.equal(h.calls.recover.length, 1);
  assert.equal(h.view(), null);
  assert.equal(h.calls.enter, 0, 'the key is not used over a stored connection');
  session.publish({ status: 'error', error: 'FIELD_QUALIFICATION_FAILED' });
  await tick();
  assert.equal(h.calls.recover.length, 1, 'the same failure is not checked twice');
  session.publish({ status: 'pending', error: '' });
  session.publish({ status: 'error', error: 'FIELD_QUALIFICATION_FAILED' });
  await tick();
  assert.equal(h.calls.recover.length, 2, '結果を確認 failed again: check again');
});

test('an unknown pairing stays with its panel; another stored-state failure on opening falls back to the first entry page', async () => {
  const unknown = harness({ session: fakeSession({ status: 'error', error: 'FIELD_PAIRING_UNKNOWN', revision: 0 }) });
  unknown.flow.start();
  assert.equal(unknown.view(), null);
  const failed = harness({ session: fakeSession({ status: 'error', error: 'FIELD_PAIRING_FAILED', revision: 0 }) });
  failed.flow.start();
  assert.deepEqual(failed.view(), { kind: 'unregistered' });
});

test('⑩ connected today-only: register on top of the work (it stays underneath), then close', async () => {
  const session = fakeSession({ status: 'paired', error: '', revision: 0 });
  const h = harness({ key: false, session });
  h.flow.start();
  assert.equal(h.flow.canUpgrade(), true);
  h.flow.openUpgrade();
  assert.deepEqual(h.upgrade(), { view: { kind: 'code', notice: null }, busy: false });
  assert.deepEqual(h.view(), { kind: 'joined' }, 'the work is not left');
  h.answers.code.push({ kind: 'choose', codeKind: 'REGISTER' });
  await h.flow.submitCode('222222');
  assert.deepEqual(h.upgrade().view, { kind: 'choose', code: '222222' });
  h.flow.choose('REGISTER');
  h.answers.enroll.push(() => { h.setKey(true); return { kind: 'joined', registered: '外場 DT3' }; });
  h.flow.submitName('外場 DT3'); await tick();
  assert.deepEqual(h.upgrade().view, { kind: 'registered', name: '外場 DT3', then: 'joined' });
  assert.equal(h.timers.timeouts.size, 1);
  h.timers.fireTimeouts();
  assert.equal(h.upgrade(), null);
  assert.deepEqual(h.view(), { kind: 'joined' });
  assert.equal(h.flow.canUpgrade(), false, 'registered now: the menu item goes');
});

test('⑩ a today-only code does not register: ⑥ says so; 戻る closes; the connection dropping closes it too', async () => {
  const session = fakeSession({ status: 'paired', error: '', revision: 0 });
  const h = harness({ key: false, session });
  h.flow.start(); h.flow.openUpgrade();
  h.answers.code.push({ kind: 'choose', codeKind: 'TODAY' });
  await h.flow.submitCode('333333');
  assert.deepEqual(h.upgrade().view, { kind: 'code', notice: 'todayOnly' });
  h.flow.back();
  assert.equal(h.upgrade(), null);
  h.flow.openUpgrade();
  h.answers.code.push({ kind: 'choose', codeKind: 'REGISTER' });
  await h.flow.submitCode('444444');
  h.flow.back();
  assert.deepEqual(h.upgrade().view, { kind: 'code', notice: null }, '戻る from ⑦ goes back to ⑥');
  session.publish({ status: 'leaving' });
  assert.equal(h.upgrade(), null);
  const keyed = harness({ key: true, session: fakeSession({ status: 'paired', error: '', revision: 0 }) });
  keyed.flow.start();
  assert.equal(keyed.flow.canUpgrade(), false); keyed.flow.openUpgrade(); assert.equal(keyed.upgrade(), null);
});

test('mid-work unreachable backend: only a 401 ends the connection; otherwise nothing changes', async () => {
  const session = fakeSession({ status: 'paired', error: '', revision: 0 });
  const h = harness({ key: false, session });
  h.flow.start();
  assert.equal(await h.flow.checkEnded(), false);
  assert.deepEqual(h.calls.recover, [{}]);
  assert.deepEqual(h.view(), { kind: 'joined' });
  h.answers.recover.push(() => { session.publish({ status: 'leaving' }); session.publish({ status: 'idle' }); return true; });
  assert.equal(await h.flow.checkEnded(), true);
  assert.deepEqual(h.view(), { kind: 'code', notice: 'ended' });
  assert.equal(await h.flow.checkEnded(), false, 'not connected: nothing to check');
  assert.equal(h.calls.recover.length, 2);
});

test('戻る from ⑦ / ⑧ returns to ⑥; stop drops every timer and listener', async () => {
  const h = harness({ key: true });
  h.flow.start(); await tick();
  assert.equal(h.timers.intervals.size, 1);
  h.flow.stop();
  assert.equal(h.timers.intervals.size, 0);
  assert.equal(h.session.listeners.size, 0);
  const b = harness();
  b.flow.start(); b.flow.toCode();
  b.answers.code.push({ kind: 'choose', codeKind: 'REGISTER' });
  await b.flow.submitCode('123456');
  b.flow.choose('TODAY');
  assert.deepEqual(b.view(), { kind: 'name', code: '123456', choice: 'TODAY', notice: null });
  b.flow.back();
  assert.deepEqual(b.view(), { kind: 'code', notice: null });
});
