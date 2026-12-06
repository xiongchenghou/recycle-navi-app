import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldPairingSession } from './fieldPairingSession.mjs';
import { createFieldWorkConnection } from './fieldWorkConnection.mjs';
import { createFieldPersistentComposition } from './fieldPersistentComposition.mjs';
import { createFieldKernelClient } from './fieldKernelClient.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';

const fixtureText = readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8')
  .replaceAll('line A', 'line-A').replaceAll('reading A', 'reading-A').replaceAll('reading B', 'reading-B').replaceAll('reading C', 'reading-C').replaceAll('reading D', 'reading-D');
const fixture = JSON.parse(fixtureText).result;
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const receipt = () => ({ wireVersion: 'field-join/1', terminalId: id(2), deviceKey: `fd_${id(3)}`, terminalLabel: '', credential: `field1.${'A'.repeat(43)}`,
  qualification: { wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL', principalId: id(2), deviceKey: `fd_${id(3)}`, qualificationId: id(4),
    shiftId: id(5), purpose: 'FIELD', mode: 'TEST', credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } });
const makeLocks = () => { const held = new Set(); return { request: async (name, options, callback) => {
  if (held.has(name)) return callback(null); held.add(name);
  try { return await callback({ name, mode: options.mode }); } finally { held.delete(name); } } }; };
const tick = () => new Promise(resolve => setImmediate(resolve));
const json = body => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });

// A page that has no row for a reading another device wrote: it is taken from the view only after one quiet re-read of the work.
function startPage({ idb, server, persistent = false }) {
  let session, reads = 0;
  const composition = createFieldPersistentComposition({ apiBaseUrl: 'https://example.test/api', indexedDB: idb, keyRange: idb.keyRange, locks: makeLocks(), getPairingSession: () => session,
    createClient: ({ session: r, clientSessionKey }) => {
      const kernel = createFieldKernelClient({ baseUrl: 'https://example.test', session: r, clientSessionKey, fetchImpl: async url => { throw new Error(`unexpected route ${url}`); } });
      return { ...kernel, async readSnapshotV2(command) {
        reads++; const hold = server.hold; server.hold = null; if (hold) await hold;
        return structuredClone(server.views?.[command?.workId] ?? server.view);
      }, async readWorks() { return { items: [], nextToken: null }; } };
    } });
  session = createFieldPairingSession({ ports: { join: async () => receipt(), qualification: async r => r.qualification, leave: async () => {} },
    qualificationStore: composition.qualificationStore, allocateClientSessionKey: () => 'private-key', createWorkClient: composition.createWorkClient });
  const connection = createFieldWorkConnection({ session, ...(persistent ? { getRecoveryContext: composition.getRecoveryContext } : {}) });
  return { session, connection, persistent, reads: () => reads };
}
async function open(page) {
  await page.session.pair('123456');
  await page.connection.getController().openWork(fixture.kernel.result.summary);
  if (page.persistent) await page.connection.restoreReadings();
}
// The server gains reading-N on line-A after the page read the work (written by another device).
function addRemoteReading(view) {
  const k = view.kernel.result, line = k.state.lines['line-A'];
  view.atCursor.seq++; k.cursor.seq = k.state.seq = k.summary.seq = view.atCursor.seq;
  line.readings['reading-N'] = { inputs: { itemId: '9007199254740993', unitCode: 'kg', weight: '55', deductionWeight: '2' },
    recorded: { readingId: 'reading-N', value: 53, unitCode: 'kg', source: 'small' }, createdByRequestId: 'synthetic-append-N' };
  line.version++; view.fieldState.sourceStates[0].rawLineVersion = line.version;
  view.readingSources.push({ ...structuredClone(view.readingSources[0]), readingId: 'reading-N' }); // gross 55 − 2 = 53, as the source says
  for (const r of view.readingSources) r.currentLineVersion = line.version;
}

test('a reading written elsewhere after this page read the work is adopted once the work is re-read, with the exact CAS values', async () => {
  const server = { view: structuredClone(fixture) }, page = startPage({ idb: makeIdbDouble(), server });
  await open(page);
  addRemoteReading(server.view);
  assert.equal(page.connection.getController().getSnapshot().view.kernel.result.state.lines['line-A'].readings['reading-N'], undefined, 'the held view predates it');
  const before = page.reads();
  const row = await page.connection.adoptReading('line-A', 'reading-N');
  assert.equal(page.reads(), before + 1, 'one quiet re-read');
  const s = row.getSnapshot();
  assert.equal(s.status, 'recorded'); assert.equal(s.lineId, 'line-A'); assert.equal(s.readingId, 'reading-N');
  assert.deepEqual(s.draft, { itemId: '9007199254740993', unitCode: 'kg', weight: '55', deductionWeight: '2' });
  assert.equal(page.connection.getController().getSnapshot().status, 'ready', 'the re-read did not blank the page');
  assert.strictEqual(await page.connection.adoptReading('line-A', 'reading-N'), row, 'adopting again returns the same row');
});

// 内場（PC）が書き戻した（本地三方全測 10-19 #9）: 手元の行は古い値のままなので、次の修正は CAS で必ず断られていた。
// 落ち着いた記録済みの行は読み直して値を比べ、違えば姿から取り込み直す。同じなら同じ行のまま。
test('a held recorded row whose values were corrected elsewhere is taken again from a fresh read, with the corrected values', async () => {
  const server = { view: structuredClone(fixture) }, page = startPage({ idb: makeIdbDouble(), server });
  await open(page);
  addRemoteReading(server.view);
  const row = await page.connection.adoptReading('line-A', 'reading-N');
  const k = server.view.kernel.result, line = k.state.lines['line-A'];
  server.view.atCursor.seq++; k.cursor.seq = k.state.seq = k.summary.seq = server.view.atCursor.seq;
  line.readings['reading-N'].inputs = { ...line.readings['reading-N'].inputs, weight: '60' };
  line.version++; line.fence += 2; server.view.fieldState.sourceStates[0].rawLineVersion = line.version;
  for (const r of server.view.readingSources) r.currentLineVersion = line.version;
  const again = await page.connection.adoptReading('line-A', 'reading-N');
  assert.notStrictEqual(again, row, 'the stale row is replaced');
  assert.equal(again.getSnapshot().draft.weight, '60');
  assert.equal(page.connection.getReadingDrafts().filter(d => d.state.readingId === 'reading-N').length, 1, 'only the fresh row is held');
  assert.strictEqual(await page.connection.adoptReading('line-A', 'reading-N'), again, 'unchanged since: the same row');
});

// 上の取り込み直しは「落ち着いた」行だけ。書きかけ・修正中の行は姿と値が違って当然なので、外すと外場の入力が消える（A 査読 #983）。
function officeCorrects(view, weight) {
  const k = view.kernel.result, line = k.state.lines['line-A'];
  view.atCursor.seq++; k.cursor.seq = k.state.seq = k.summary.seq = view.atCursor.seq;
  line.readings['reading-N'].inputs = { ...line.readings['reading-N'].inputs, weight };
  line.version++; line.fence += 2; view.fieldState.sourceStates[0].rawLineVersion = line.version;
  for (const r of view.readingSources) r.currentLineVersion = line.version;
}

test('a held row with a write in flight is never replaced, even when the office has changed its values', async () => {
  const server = { view: structuredClone(fixture) }, page = startPage({ idb: makeIdbDouble(), server });
  await open(page);
  addRemoteReading(server.view);
  const row = await page.connection.adoptReading('line-A', 'reading-N');
  officeCorrects(server.view, '60');
  // The screen's quiet re-read is on the wire when the correction starts: the work stays ready while the row's write waits on it.
  let release; server.hold = new Promise(resolve => { release = resolve; });
  const quiet = page.connection.getController().refresh({ background: true });
  const starting = page.connection.beginCorrection(row, page.connection.getReadingController()).then(() => 'started', error => error.code);
  await tick();
  assert.equal(row.hasPending(), true); assert.equal(row.getSnapshot().status, 'recorded');
  assert.equal(page.connection.getController().getSnapshot().status, 'ready');
  const adopting = page.connection.adoptReading('line-A', 'reading-N');
  release(); await quiet; await starting;
  assert.strictEqual(await adopting, row, 'the row with a write in flight stays');
  assert.equal(page.connection.getReadingDrafts().filter(d => d.state.readingId === 'reading-N').length, 1);
});

test('a held row being corrected keeps its typed values, even when the office has changed the reading', async () => {
  const server = { view: structuredClone(fixture) }, page = startPage({ idb: makeIdbDouble(), server });
  await open(page);
  addRemoteReading(server.view);
  const row = await page.connection.adoptReading('line-A', 'reading-N');
  await page.connection.beginCorrection(row, page.connection.getReadingController());
  await row.setInput('deductionWeight', '3');
  assert.equal(row.getSnapshot().correcting, true); assert.equal(row.hasPending(), false);
  officeCorrects(server.view, '60');
  assert.strictEqual(await page.connection.adoptReading('line-A', 'reading-N'), row);
  assert.equal(row.getSnapshot().correcting, true);
  assert.equal(row.getSnapshot().draft.deductionWeight, '3', 'what the field typed is still there');
});

test('an unknown or unrecorded reading is not adopted, and a journalled page never adopts', async () => {
  const server = { view: structuredClone(fixture) }, page = startPage({ idb: makeIdbDouble(), server });
  await open(page);
  await assert.rejects(page.connection.adoptReading('line-A', 'reading-Z'), { code: 'FIELD_READING_UNAVAILABLE' });
  await assert.rejects(page.connection.adoptReading('line-A', 'reading C'), { code: 'FIELD_READING_UNAVAILABLE' });
  const durable = startPage({ idb: makeIdbDouble(), server, persistent: true });
  await open(durable);
  await assert.rejects(durable.connection.adoptReading('line-A', 'reading-A'), { code: 'FIELD_READING_UNAVAILABLE' });
});

// 核が採用済みの行は取り込まない。姿の解読が「UNADOPTED でない ⇔ pendingContext あり」を強制し、adopt は pendingContext ありを断るので、
// adopt の coreGate 照合（nogate）単独はここまで届かない等価な守り —— 届くのはこの振る舞いそのものを固定する所まで。
test('a reading whose source is already adopted by the core is not taken again from the view', async () => {
  const server = { view: structuredClone(fixture) }, page = startPage({ idb: makeIdbDouble(), server });
  await open(page);
  addRemoteReading(server.view);
  server.view.fieldState.sourceStates[0].coreGate = 'ADOPTED';
  await assert.rejects(page.connection.adoptReading('line-A', 'reading-N'), { code: 'FIELD_READING_UNAVAILABLE' });
});

test('an adopted row refuses a second adoption while it holds a reading (busy), and stays on its reading', async () => {
  const server = { view: structuredClone(fixture) }, page = startPage({ idb: makeIdbDouble(), server });
  await open(page);
  addRemoteReading(server.view);
  const row = await page.connection.adoptReading('line-A', 'reading-N');
  await assert.rejects(row.adopt({ lineId: 'line-A', readingId: 'reading-A' }), { code: 'FIELD_READING_BUSY' });
  assert.equal(row.getSnapshot().readingId, 'reading-N');
});

// 再読みの間に別の作業へ切り替わった（同じ id の行を持つ作業でも）: 元の作業の行として取り込まない。
// 再読み後の照合（norecheckff）と取り込み後の照合（nobound）は互いの二重の守り —— 片方だけ外しても、もう片方がここで止める。
test('switching to another work while the work is re-read never adopts the row into the wrong work', async () => {
  const other = id(9), server = { view: structuredClone(fixture), views: {} }, page = startPage({ idb: makeIdbDouble(), server });
  await open(page);
  addRemoteReading(server.view);
  const twin = structuredClone(server.view);
  twin.workId = twin.kernel.result.workId = twin.kernel.result.summary.workId = twin.kernel.result.state.workId = other;
  server.views[other] = twin;
  let release; server.hold = new Promise(resolve => { release = resolve; });
  const adopting = page.connection.adoptReading('line-A', 'reading-N').then(() => 'adopted', error => error.code);
  await tick();
  await page.connection.getController().openWork(twin.kernel.result.summary);
  assert.equal(page.connection.getController().getSnapshot().workId, other);
  release(); await tick();
  assert.equal(await adopting, 'FIELD_READING_UNAVAILABLE');
  assert.equal(page.connection.getController().getSnapshot().workId, other, 'the switch stands');
});
