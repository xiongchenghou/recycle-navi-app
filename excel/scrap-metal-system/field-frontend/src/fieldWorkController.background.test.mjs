import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldWorkController } from './fieldWorkController.mjs';
import { createFieldWorkPolling } from './fieldWorkPolling.mjs';
const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8')).result;
function setup({ fail = false } = {}) {
  let reads = 0, failNext = false;
  const client = { async prepare(kind, c) { return Object.freeze({ requestKind: kind, requestId: c.requestId, workId: null, command: structuredClone(c), digest: 'a'.repeat(64) }); },
    async send(p) { return { requestId: p.requestId, workId: fixture.workId, outcome: 'accepted', reasonCode: null, cursor: { epoch: 2, seq: 20 }, lineVersion: null, fence: null }; },
    async queryOutcome() { throw new Error('no'); },
    async readSnapshotV2() { reads++; if (failNext) throw new Error('offline'); return structuredClone(fixture); } };
  const controller = createFieldWorkController({ client, allocateRequestId: () => 'req-1' });
  return { controller, reads: () => reads, failNext: () => { failNext = true; }, recover: () => { failNext = false; } };
}
const watch = controller => { const seen = []; controller.subscribe(() => seen.push(controller.getSnapshot().status)); return seen; };

test('a background re-read keeps the work "ready" the whole time (nothing the person is using flickers disabled) and still takes the new view', async () => {
  const h = setup(); h.controller.setPlate('0'); await h.controller.create();
  const seen = watch(h.controller), before = h.reads();
  await h.controller.refresh({ background: true });
  assert.equal(h.reads(), before + 1);
  assert.deepEqual([...new Set(seen)], ['ready'], 'status never left ready');
});
test('an ordinary refresh (a person asked) still shows loading and its failure shows the error', async () => {
  const h = setup(); h.controller.setPlate('0'); await h.controller.create();
  const seen = watch(h.controller); await h.controller.refresh(); assert.ok(seen.includes('loading'));
  h.failNext(); await assert.rejects(h.controller.refresh());
  assert.equal(h.controller.getSnapshot().status, 'error'); assert.equal(h.controller.getSnapshot().readFailed, false);
});
// DT3 2026-10-12: with the connection gone one failed poll replaced the whole live page. The held verified view stays, ready,
// marked readFailed, through any number of failed background tries; the first successful read clears the mark.
test('a failed background re-read keeps the held view ready and says the read failed, until a read succeeds', async () => {
  const h = setup(); h.controller.setPlate('0'); await h.controller.create(); const held = h.controller.getSnapshot().view;
  const seen = watch(h.controller); h.failNext();
  await assert.rejects(h.controller.refresh({ background: true }));
  assert.equal(h.controller.getSnapshot().status, 'ready'); assert.equal(h.controller.getSnapshot().readFailed, true);
  assert.strictEqual(h.controller.getSnapshot().view, held);
  await assert.rejects(h.controller.refresh({ background: true }));
  assert.deepEqual([...new Set(seen)], ['ready'], 'never loading or error while the view is held');
  assert.equal(h.controller.getSnapshot().readFailed, true);
  h.recover(); await h.controller.refresh({ background: true });
  assert.equal(h.controller.getSnapshot().status, 'ready'); assert.equal(h.controller.getSnapshot().readFailed, false);
});
test('the poller asks for background re-reads', async () => {
  const calls = []; let flush;
  const controller = { getSnapshot: () => ({ status: 'ready', workId: fixture.workId, view: {} }), subscribe: () => () => {}, refresh: arg => { calls.push(arg); return Promise.resolve(); } };
  const clock = { setTimeout: (fn) => { flush = fn; return 1; }, clearTimeout() {} };
  const polling = createFieldWorkPolling({ controller, clock }); polling.setActive(true); flush(); await Promise.resolve(); await Promise.resolve();
  assert.deepEqual(calls, [{ background: true }]);
});
