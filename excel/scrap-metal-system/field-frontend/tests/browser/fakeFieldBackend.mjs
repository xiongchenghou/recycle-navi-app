import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { createFieldKernelClient } from '../../src/fieldKernelClient.mjs';
import { calculateFieldFiveMeasurement } from '../../src/fieldFiveMeasurement.mjs';

// Wire-level stand-in for the field backend, served through Playwright route interception.
// It speaks the real routes (pairing, shared-work list/snapshot/line/lease, catalog) and reuses the committed
// acceptance snapshot, so the page under test runs its real clients, journal and qualification store.
const fixture = JSON.parse(readFileSync(new URL('../../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8'));
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
export const FAKE_FIELD_ORIGIN = 'https://field-api.test';
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'content-type,x-field-key,accept',
  'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Cache-Control': 'no-store' };
// The fixed-terminal entry (field-enter/1・D 草稿 v1 10-20): a fresh tablet opens on ⑤ 未登録 and goes to ⑥ before typing a code.
export async function openCodePad(page) { const to = page.locator('[data-entry-to-code]'); await to.waitFor(); await to.click(); }
let LATENCY_MS = 0; export const setFakeLatency = ms => { LATENCY_MS = ms; };
const reply = async (route, body, status = 200) => { if (LATENCY_MS) await new Promise(r => setTimeout(r, LATENCY_MS)); return route.fulfill({ status, headers: { ...cors, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); };

export function createFakeFieldBackend({ pairingCode = '123456', startCreated = true, loseFirstCreate = false, loseFirstJoin = false, unknownQueries = false, catalogItems = null, extraCars = 0, extraPlates = null, discardEligible = true, mode = 'TEST' } = {}) {
  let loseLine = false, loseWrite = false, loseLease = false, listPlate = null, offline = false;
  const offlineAttempts = [], amendCalls = [], finished = new Set();
  let created = startCreated, loseNext = loseFirstCreate, lostCreate = null, loseJoin = loseFirstJoin;
  const receipt = { wireVersion: 'field-join/1', terminalId: id(2), deviceKey: `fd_${id(3)}`, terminalLabel: '',
    credential: `field1.${'A'.repeat(43)}`, qualification: { wireVersion: 'field-qualification/1', principalKind: 'FIELD_TERMINAL',
      principalId: id(2), deviceKey: `fd_${id(3)}`, qualificationId: id(4), shiftId: id(5), purpose: 'FIELD', mode,
      credentialRevision: 1, terminalState: 'ACTIVE', shiftState: 'OPEN', expiresAtMs: null } };
  const whole = structuredClone(fixture.result);
  whole.kernel.result.state.lines = {}; whole.kernel.result.leases = []; whole.fieldState.sourceStates = []; whole.readingSources = [];
  const requests = [], unhandled = [], replies = new Map(), applyCounts = new Map();
  let forceStale = false, refuseWrite = null; // requestId -> stored reply (a replay gets it back, nothing is applied twice)
  const digestOf = (kind, command, clientSessionKey) => createFieldKernelClient({ baseUrl: 'https://digest.test', session: receipt, clientSessionKey,
    fetchImpl: async () => { throw new Error('digest only'); } }).prepare(kind, command).then(p => p.digest);

  function apply(kind, c) {
    const k = whole.kernel.result; whole.atCursor.seq++; k.cursor.seq = k.state.seq = k.summary.seq = whole.atCursor.seq;
    if (kind === 'lease') { k.leases = k.leases.filter(r => r.lineId !== c.lineId); k.leases.push({ lineId: c.lineId, held: true, holderRef: '現場', expiresAtMs: k.leaseAsOfMs + 60000 }); }
    else if (c.type === 'appendReading') {
      k.state.lines[c.lineId] = { lineId: c.lineId, version: 1, fence: 1, readings: { [c.readingId]: { inputs: { ...c.payload.inputs }, recorded: null, createdByRequestId: c.requestId } } };
      k.leases.push({ lineId: c.lineId, held: false, holderRef: null, expiresAtMs: null });
      whole.fieldState.sourceStates.push({ lineId: c.lineId, rawLineVersion: 1, latestSourceVersion: null, rawDirty: true, pendingContext: null, coreGate: 'UNADOPTED' });
      whole.readingSources.push({ lineId: c.lineId, readingId: c.readingId, currentLineVersion: 1, sourceStatus: 'UNRECORDED', recordedSource: null });
    } else if (c.type === 'inputChanged') {
      const line = k.state.lines[c.lineId]; line.version++; line.readings[c.readingId].inputs[c.payload.field] = c.payload.value;
      whole.fieldState.sourceStates.find(r => r.lineId === c.lineId).rawLineVersion = line.version;
      whole.readingSources.find(r => r.lineId === c.lineId && r.readingId === c.readingId).currentLineVersion = line.version;
    }
    whole.readingSources.sort((a, b) => a.lineId.localeCompare(b.lineId) || a.readingId.localeCompare(b.readingId));
    const line = k.state.lines[c.lineId];
    return { requestId: c.requestId, workId: whole.workId, outcome: 'accepted', reasonCode: null, cursor: { ...whole.atCursor },
      lineVersion: line.version, fence: line.fence, ...(kind === 'lease' ? { lease: { held: true, holderRef: '現場', expiresAtMs: k.leaseAsOfMs + 60000 } } : {}) };
  }

  async function handle(route) {
    const request = route.request(), url = new URL(request.url()), path = url.pathname.replace(/^\/api\/field-agent\//, '');
    // A dropped connection: the request never reaches the server (nothing is applied or stored).
    if (offline) { offlineAttempts.push(path); return route.abort('internetdisconnected'); }
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const body = request.postData() ? JSON.parse(request.postData()) : null;
    requests.push({ method: request.method(), path, body });
    // The entry routes answer like FieldEntryService: no key here (401), the shift code opens with the same field-join/1 receipt,
    // anything else is not a code (404). A lost answer is lost the same way as a lost join (a terminal may have been issued).
    if (path === 'enter') return reply(route, { error: { code: 'NOT_REGISTERED' } }, 401);
    if (path === 'code' && loseJoin) { loseJoin = false; return route.abort(); }
    if (path === 'code') return body.code === pairingCode
      ? reply(route, { wireVersion: 'field-enter/1', state: 'OPEN', codeKind: null, join: receipt, terminalKey: null, terminalName: null, todayOnly: true })
      : reply(route, { error: { code: 'NOT_AUTHORIZED' } }, 404);
    if (path === 'join' && loseJoin) { loseJoin = false; return route.abort(); } // the terminal is issued, the answer is lost
    if (path === 'join') return body.code === pairingCode ? reply(route, receipt) : reply(route, { error: 'bad code' }, 403);
    if (path === 'qualification') return reply(route, receipt.qualification);
    if (path === 'leave') return route.fulfill({ status: 204, headers: cors });
    if (path === 'shared-work/create') {
      const command = { requestId: body.requestId, plate: body.plate, vehicleHint: body.vehicleHint };
      if (replies.has(command.requestId)) return reply(route, replies.get(command.requestId));
      created = true;
      whole.kernel.result.summary.plate = structuredClone(body.plate); listPlate = structuredClone(body.plate); // the real server's view carries the plate the work was created with
      const digest = await digestOf('createWork', command, body.clientSessionKey);
      // The server did create the work, but the answer never reaches the terminal (a lost ACK).
      if (loseNext) { loseNext = false; lostCreate = { command, digest }; replies.set(command.requestId, { wireVersion: 'sw-wire/1', kind: 'createWork', digestVersion: 'sw-digest/2', digest, result: { requestId: command.requestId,
        workId: whole.workId, outcome: 'accepted', reasonCode: null, cursor: { ...whole.atCursor }, lineVersion: null, fence: null } }); return route.abort(); }
      const createReply = { wireVersion: 'sw-wire/1', kind: 'createWork', digestVersion: 'sw-digest/2', digest, result: { requestId: command.requestId,
        workId: whole.workId, outcome: 'accepted', reasonCode: null, cursor: { ...whole.atCursor }, lineVersion: null, fence: null } };
      replies.set(command.requestId, createReply); return reply(route, createReply);
    }
    // Producer query (a lost business-write answer): the stored write envelope if the server processed it, else the six-key unknown.
    if (path === 'shared-work/business-query') {
      const stored = !unknownQueries && replies.get(body.requestId);
      const reply_ = stored ?? { requestId: body.requestId, workId: body.workId ?? null, outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', digestVersion: null, digest: null };
      return reply(route, { wireVersion: 'field-producer/1', kind: 'query', result: { requestKind: 'producer', reply: reply_ } });
    }
    if (path === 'shared-work/query' && unknownQueries) {
      // The server can never tell what happened to the request: it keeps answering unknown.
      return reply(route, { wireVersion: 'sw-wire/1', kind: 'query', digestVersion: null, digest: null, result: { requestKind: body.requestKind,
        reply: { requestId: body.requestId, workId: body.workId ?? null, outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', cursor: null, lineVersion: null, fence: null,
          ...(body.requestKind === 'lease' ? { lease: null } : {}) } } });
    }
    // An original-key query for a line / lease request: the stored answer when the server processed it, else "cannot tell".
    if (path === 'shared-work/query' && body.requestKind !== 'createWork') {
      const stored = replies.get(body.requestId);
      if (stored) return reply(route, { wireVersion: 'sw-wire/1', kind: 'query', digestVersion: stored.digestVersion, digest: stored.digest, result: { requestKind: body.requestKind, reply: stored.result } });
      return reply(route, { wireVersion: 'sw-wire/1', kind: 'query', digestVersion: null, digest: null, result: { requestKind: body.requestKind,
        reply: { requestId: body.requestId, workId: body.workId ?? null, outcome: 'unknown', reasonCode: 'RESULT_UNKNOWN', cursor: null, lineVersion: null, fence: null,
          ...(body.requestKind === 'lease' ? { lease: null } : {}) } } });
    }
    if (path === 'shared-work/query') {
      assert(lostCreate && lostCreate.command.requestId === body.requestId, 'query for an unknown create request');
      return reply(route, { wireVersion: 'sw-wire/1', kind: 'query', digestVersion: 'sw-digest/2', digest: lostCreate.digest, result: { requestKind: 'createWork',
        reply: { requestId: body.requestId, workId: whole.workId, outcome: 'accepted', reasonCode: null, cursor: { ...whole.atCursor }, lineVersion: null, fence: null } } });
    }
    if (path === 'shared-work/list') return reply(route, { wireVersion: 'sw-wire/1', kind: 'list', result: { items: !created ? [] : [
      { workId: whole.workId, callDate: '2026-10-05', callNumber: 1, plate: listPlate || { number: '0', region: null, class: null, kana: null },
        vehicleHint: null, lifecycle: 'open', epoch: whole.atCursor.epoch, seq: whole.atCursor.seq },
      ...Array.from({ length: extraCars }, (_, i) => ({ workId: `00000000-0000-4000-8000-${String(900 + i).padStart(12, '0')}`, callDate: '2026-10-05', callNumber: i + 2,
        plate: extraPlates?.[i] || { number: String(1000 + i * 7).slice(-4), region: ['相模', '横浜', '湘南'][i % 3], class: String(300 + (i % 5) * 100), kana: ['さ', 'あ', 'て'][i % 3] }, vehicleHint: null, lifecycle: 'open', epoch: fixture.result.atCursor.epoch, seq: fixture.result.atCursor.seq }))]
      // Like the real list (lifecycle <> 'final'): a work ended elsewhere (PC / an administrator) is no longer listed.
      .filter(item => !finished.has(item.workId)).sort((a, b) => (a.workId < b.workId ? -1 : 1)), nextToken: null } });
    // Arrival deletion (V147) eligibility: eligible by default; a reason code string refuses, null leaves the route unhandled.
    if (path === 'shared-work/discard-eligibility' && discardEligible !== null) return reply(route, { wireVersion: 'field-discard-eligibility/1', workId: body.workId,
      atCursor: { ...(body.workId === whole.workId ? whole.atCursor : fixture.result.atCursor) }, eligible: discardEligible === true, reasonCode: discardEligible === true ? null : discardEligible });
    // An extra car (extraCars) answers with an empty open work of its own, so its home card can be verified too.
    if (path === 'shared-work/business-snapshot-v2' && body?.workId && body.workId !== whole.workId && /-0{9}9\d\d$/.test(body.workId)) {
      const other = structuredClone(fixture.result); other.kernel.result.state.lines = {}; other.kernel.result.leases = []; other.fieldState.sourceStates = []; other.readingSources = [];
      other.workId = other.kernel.result.workId = other.kernel.result.state.workId = other.kernel.result.summary.workId = body.workId;
      if (finished.has(body.workId)) { other.atCursor.seq++; const k = other.kernel.result; k.cursor.seq = k.state.seq = k.summary.seq = other.atCursor.seq; k.state.lifecycle = k.summary.lifecycle = 'final'; }
      return reply(route, { wireVersion: fixture.wireVersion, kind: fixture.kind, result: other });
    }
    if (path === 'shared-work/business-snapshot-v2') return reply(route, { wireVersion: fixture.wireVersion, kind: fixture.kind, result: whole });
    // Like #782: the translated names (and namesRevision) only when the terminal asks with names=true.
    if (path === 'catalog' && catalogItems && url.searchParams.get('names') !== 'true') return reply(route, { wireVersion: 'field-catalog/1', kind: 'catalog', result: {
      items: catalogItems.map(item => Object.fromEntries(Object.entries(item).filter(([key]) => !['nameEn', 'nameVi', 'nameZh', 'namesRevision'].includes(key)))), nextToken: null } });
    if (path === 'catalog') return reply(route, { wireVersion: 'field-catalog/1', kind: 'catalog', result: { items: catalogItems || [
      { productId: '101', name: 'アルミ', categoryId: null, category: null, unitCode: 'kg', unitState: 'RESOLVED', defaultWeightDeductionRaw: '0', masterRevision: 'a'.repeat(64) }], nextToken: null } });
    // completeReading: the server records the reading's exact decimals as an authoritative small-scale source
    // (recorded_sources) and the view carries them from then on; the terminal's reply check re-reads the same values.
    if (path === 'shared-work/business-write' && body.command?.type === 'markFieldPartCompleted') {
      // 送出: only flips the field part (idempotent); a stale expectedWorkSeq (or a forced one) is refused with VERSION_CONFLICT.
      const c = body.command, k = whole.kernel.result;
      if (replies.has(c.requestId)) return reply(route, replies.get(c.requestId));
      const digest = await digestOf('producer', c, body.clientSessionKey);
      const wrap = result => ({ wireVersion: 'field-producer/1', kind: 'write', digestVersion: 'sw-digest/2', digest, result });
      if (forceStale || c.expectedWorkSeq !== k.state.seq) {
        forceStale = false;
        return reply(route, wrap({ action: c.type, requestId: c.requestId, workId: whole.workId, outcome: 'rejected', reasonCode: 'VERSION_CONFLICT', changed: false, cursor: null, affectedLines: [], recordedSources: [], tombstones: null, fieldState: null }));
      }
      const was = whole.fieldState.fieldPart.status === 'complete';
      if (!was) {
        whole.atCursor.seq++; k.cursor.seq = k.state.seq = k.summary.seq = whole.atCursor.seq;
        whole.fieldState.fieldPart = { status: 'complete', version: whole.fieldState.fieldPart.version + 1, changedAtCursor: { ...whole.atCursor } };
      }
      const done = wrap({ action: c.type, requestId: c.requestId, workId: whole.workId, outcome: 'accepted', reasonCode: null, changed: !was, cursor: { ...whole.atCursor }, affectedLines: [], recordedSources: [], tombstones: null, fieldState: structuredClone(whole.fieldState) });
      replies.set(c.requestId, done); return reply(route, done);
    }
    // 補改車牌 (amendPlate, backend PR #762): work level, no lease/fence. A changed plate moves the seq and, on a sent work, puts the
    // field part back to weighing (version + 1: it has to be sent again); the same plate changes nothing (changed=false).
    if (path === 'shared-work/business-write' && body.command?.type === 'amendPlate') {
      const c = body.command, k = whole.kernel.result;
      if (replies.has(c.requestId)) return reply(route, replies.get(c.requestId));
      const digest = await digestOf('producer', c, body.clientSessionKey);
      const wrap = result => ({ wireVersion: 'field-producer/1', kind: 'write', digestVersion: 'sw-digest/2', digest, result });
      const refused = reasonCode => wrap({ action: c.type, requestId: c.requestId, workId: whole.workId, outcome: 'rejected', reasonCode, changed: false, cursor: null, affectedLines: [], recordedSources: [], tombstones: null, fieldState: null });
      if (refuseWrite) { const r = refused(refuseWrite); refuseWrite = null; replies.set(c.requestId, r); return reply(route, r); }
      if (forceStale || c.expectedWorkSeq !== k.state.seq) { forceStale = false; const r = refused('VERSION_CONFLICT'); replies.set(c.requestId, r); return reply(route, r); }
      amendCalls.push(structuredClone(c.payload.plate));
      const before = k.summary.plate, next = structuredClone(c.payload.plate);
      const changed = ['number', 'region', 'class', 'kana'].some(key => (before[key] ?? null) !== (next[key] ?? null));
      if (changed) {
        whole.atCursor.seq++; k.cursor.seq = k.state.seq = k.summary.seq = whole.atCursor.seq;
        k.summary.plate = next; listPlate = structuredClone(next);
        if (whole.fieldState.fieldPart.status === 'complete') whole.fieldState.fieldPart = { status: 'weighing', version: whole.fieldState.fieldPart.version + 1, changedAtCursor: { ...whole.atCursor } };
      }
      const done = wrap({ action: c.type, requestId: c.requestId, workId: whole.workId, outcome: 'accepted', reasonCode: null, changed, cursor: { ...whole.atCursor }, affectedLines: [], recordedSources: [], tombstones: null, fieldState: structuredClone(whole.fieldState) });
      replies.set(c.requestId, done);
      if (loseWrite) { loseWrite = false; return route.abort(); }
      return reply(route, done);
    }
    // After 送出 the real server takes a new reading only through reopenFieldPartOnNewGoods (one request: the reading with its item,
    // the field part back to weighing); a plain appendReading is refused (RECONCILIATION_REQUIRED).
    if (path === 'shared-work/business-write' && body.command?.type === 'reopenFieldPartOnNewGoods') {
      const c = body.command, k = whole.kernel.result;
      if (replies.has(c.requestId)) return reply(route, replies.get(c.requestId));
      const digest = await digestOf('producer', c, body.clientSessionKey);
      const wrap = result => ({ wireVersion: 'field-producer/1', kind: 'write', digestVersion: 'sw-digest/2', digest, result });
      if (refuseWrite || c.expectedWorkSeq !== k.state.seq) { const reasonCode = refuseWrite || 'VERSION_CONFLICT'; refuseWrite = null;
        return reply(route, wrap({ action: c.type, requestId: c.requestId, workId: whole.workId, outcome: 'rejected', reasonCode, changed: false, cursor: null, affectedLines: [], recordedSources: [], tombstones: null, fieldState: null })); }
      applyCounts.set(c.requestId, (applyCounts.get(c.requestId) || 0) + 1);
      const result = apply('line', { requestId: c.requestId, workId: c.workId, epoch: c.epoch, lineId: c.lineId, readingId: c.readingId, expectedVersion: null, fence: null,
        clientSeq: c.clientSeq, type: 'appendReading', payload: { inputs: c.payload.inputs, source: 'small', createLine: true } });
      whole.fieldState.fieldPart = { status: 'weighing', version: whole.fieldState.fieldPart.version + 1, changedAtCursor: { ...whole.atCursor } };
      const done = wrap({ action: c.type, requestId: c.requestId, workId: whole.workId, outcome: 'accepted', reasonCode: null, changed: true, cursor: { ...whole.atCursor },
        affectedLines: [{ lineId: c.lineId, lineVersion: result.lineVersion, fence: result.fence }], recordedSources: [], tombstones: null, fieldState: structuredClone(whole.fieldState) });
      replies.set(c.requestId, done); return reply(route, done);
    }
    if (path === 'shared-work/business-write') {
      const c = body.command, k = whole.kernel.result, line = k.state.lines[c.lineId], reading = line?.readings[c.readingId];
      assert(['completeReading', 'correctReading', 'removeReading'].includes(c.type) && reading, 'fake backend: complete / correct / remove on a known reading');
      if (replies.has(c.requestId)) return reply(route, replies.get(c.requestId));
      if (refuseWrite && c.type === 'removeReading') {
        // The office adopted / locked the line meanwhile: the write is refused with the server's reason and nothing changes.
        const reasonCode = refuseWrite; refuseWrite = null;
        const refused = { wireVersion: 'field-producer/1', kind: 'write', digestVersion: 'sw-digest/2', digest: await digestOf('producer', c, body.clientSessionKey), result: { action: c.type, requestId: c.requestId, workId: whole.workId,
          outcome: 'rejected', reasonCode, changed: false, cursor: null, affectedLines: [], recordedSources: [], tombstones: null, fieldState: null } };
        replies.set(c.requestId, refused); return reply(route, refused);
      }
      if (c.type === 'removeReading') {
        // The reading goes; a tombstone stays so the terminal can verify the deletion in the whole view.
        whole.atCursor.seq++; k.cursor.seq = k.state.seq = k.summary.seq = whole.atCursor.seq; line.version++;
        delete line.readings[c.readingId]; k.state.deletedReadingIds.push(c.readingId);
        whole.readingSources = whole.readingSources.filter(r => !(r.lineId === c.lineId && r.readingId === c.readingId));
        whole.fieldState.sourceStates.find(r => r.lineId === c.lineId).rawLineVersion = line.version;
        const removal = { wireVersion: 'field-producer/1', kind: 'write', digestVersion: 'sw-digest/2', digest: await digestOf('producer', c, body.clientSessionKey), result: { action: c.type, requestId: c.requestId, workId: whole.workId,
          outcome: 'accepted', reasonCode: null, changed: true, cursor: { ...whole.atCursor }, affectedLines: [{ lineId: c.lineId, lineVersion: line.version, fence: line.fence }],
          recordedSources: [], tombstones: { lineId: null, readingId: c.readingId, removedReadingsCount: 1 }, fieldState: structuredClone(whole.fieldState) } };
        replies.set(c.requestId, removal); return reply(route, removal);
      }
      if (c.type === 'correctReading') reading.inputs = { ...c.payload.inputs };
      whole.atCursor.seq++; k.cursor.seq = k.state.seq = k.summary.seq = whole.atCursor.seq; line.version++;
      const grossDecimal = reading.inputs.weight, deductionDecimal = reading.inputs.deductionWeight || '0', unitCode = reading.inputs.unitCode;
      // Five measurements (tare / impurity rate present): the server keeps their exact decimals as measurement v2.
      const canon = v => { const t = String(v || '0'), [w, f = ''] = (t.startsWith('.') ? '0' + t : t).split('.'); const whole = w.replace(/^0+(?=\d)/, ''), frac = f.replace(/0+$/, ''); return frac ? `${whole}.${frac}` : whole; };
      const five = Object.hasOwn(reading.inputs, 'tareWeight') || Object.hasOwn(reading.inputs, 'dustRate');
      const fiveDecimals = five ? { measurementVersion: 2, grossDecimal: canon(grossDecimal), deductionDecimal: canon(deductionDecimal), tareDecimal: canon(reading.inputs.tareWeight), dustRateDecimal: canon(reading.inputs.dustRate) } : null;
      const fiveNet = five ? Number(calculateFieldFiveMeasurement({ weight: fiveDecimals.grossDecimal, tareWeight: fiveDecimals.tareDecimal, dustRate: fiveDecimals.dustRateDecimal, deductionWeight: fiveDecimals.deductionDecimal, unitCode }).netDecimal) : null;
      reading.recorded = { readingId: c.readingId, value: five ? fiveNet : Number(grossDecimal) - Number(deductionDecimal), unitCode, source: 'small' };
      const sourceVersion = whole.atCursor.seq;
      Object.assign(whole.readingSources.find(r => r.lineId === c.lineId && r.readingId === c.readingId), { currentLineVersion: line.version, sourceStatus: 'AUTHORITATIVE',
        recordedSource: { sourceVersion, sourceEpoch: whole.atCursor.epoch, sourceLineId: c.lineId, sourceLineVersion: line.version, productId: reading.inputs.itemId,
          source: 'small', unitCode, masterRevision: c.payload.masterRevision, grossDecimal, deductionDecimal, ...(fiveDecimals || {}) } });
      Object.assign(whole.fieldState.sourceStates.find(r => r.lineId === c.lineId), { rawLineVersion: line.version, latestSourceVersion: sourceVersion, rawDirty: false });
      const digest = await digestOf('producer', c, body.clientSessionKey);
      const producerReply = { wireVersion: 'field-producer/1', kind: 'write', digestVersion: 'sw-digest/2', digest, result: { action: c.type, requestId: c.requestId, workId: whole.workId,
        outcome: 'accepted', reasonCode: null, changed: true, cursor: { ...whole.atCursor }, affectedLines: [{ lineId: c.lineId, lineVersion: line.version, fence: line.fence }],
        recordedSources: [{ readingId: c.readingId, sourceVersion, grossDecimal, deductionDecimal, unitCode, ...(fiveDecimals || {}) }], tombstones: null, fieldState: structuredClone(whole.fieldState) } };
      replies.set(c.requestId, producerReply);
      // Applied by the server, but the answer never reaches the terminal.
      if (loseWrite) { loseWrite = false; return route.abort(); }
      return reply(route, producerReply);
    }
    if (path === 'shared-work/line' || path === 'shared-work/lease') {
      const kind = path.endsWith('lease') ? 'lease' : 'line';
      const leaseKeys = ['requestId', 'workId', 'epoch', 'lineId', 'expectedVersion', 'fence', 'clientSeq', 'action'];
      const command = kind === 'lease' ? Object.fromEntries(leaseKeys.map(k => [k, body[k]])) : body.command;
      if (replies.has(command.requestId)) return reply(route, replies.get(command.requestId));
      if (kind === 'line' && command.type === 'appendReading' && whole.fieldState.fieldPart.status === 'complete') {
        const refused = { wireVersion: 'sw-wire/1', kind, digestVersion: 'sw-digest/2', digest: await digestOf(kind, command, body.clientSessionKey),
          result: { requestId: command.requestId, workId: whole.workId, outcome: 'rejected', reasonCode: 'RECONCILIATION_REQUIRED', cursor: null, lineVersion: null, fence: null } };
        replies.set(command.requestId, refused); return reply(route, refused);
      }
      // Offline at the lease: the request never reaches the server (nothing applied, nothing stored).
      if (loseLease && kind === 'lease') { loseLease = false; return route.abort(); }
      applyCounts.set(command.requestId, (applyCounts.get(command.requestId) || 0) + 1);
      const result = apply(kind, command), digest = await digestOf(kind, command, body.clientSessionKey);
      replies.set(command.requestId, { wireVersion: 'sw-wire/1', kind, digestVersion: 'sw-digest/2', digest, result });
      // Applied by the server, but the answer never reaches the terminal.
      if (loseLine && kind === 'line') { loseLine = false; return route.abort(); }
      return reply(route, { wireVersion: 'sw-wire/1', kind, digestVersion: 'sw-digest/2', digest, result });
    }
    unhandled.push(path);
    return reply(route, { error: 'unhandled in fake backend' }, 501);
  }

  // Applies the first durable request of a reading to the fake server state and returns what the journal needs to hold the
  // same request (used where the UI cannot yet write durably; see refresh-restore.mjs).
  function seedReading({ lineId, readingId, inputs, requestId, mirror = true }) {
    const keep = mirror ? null : structuredClone(whole);
    const command = { requestId, workId: whole.workId, epoch: whole.atCursor.epoch, lineId, readingId, expectedVersion: null, fence: null,
      clientSeq: 0, type: 'appendReading', payload: { inputs, source: 'small', createLine: true } };
    const result = apply('line', command), seeded = structuredClone(whole);
    if (keep) { for (const k of Object.keys(whole)) delete whole[k]; Object.assign(whole, keep); }
    return { command, result, whole: seeded };
  }

  // The office adopts a line: the field can no longer correct it (the pending-revision path is separate).
  const adoptLine = lineId => { const s = whole.fieldState.sourceStates.find(r => r.lineId === lineId); s.coreGate = 'EDITABLE_PENDING';
    s.pendingContext = { sourceId: lineId, activeAdoptionId: '00000000-0000-4000-8000-0000000000a1', pendingRevisionId: '00000000-0000-4000-8000-0000000000a2', pendingRawVersion: s.rawLineVersion,
      baseCoreSlipVersion: 0, bindingId: '00000000-0000-4000-8000-0000000000a3', bindingVersion: 1 };
    whole.atCursor.seq++; const k = whole.kernel.result; k.cursor.seq = k.state.seq = k.summary.seq = whole.atCursor.seq; };
  // The terminal pressed 送出 (markFieldPartCompleted): the server only records it; it still takes writes (T3 ①).
  // Someone completed the field part: like the server, the cursor moves with it (a changed part at the old cursor is an invalid view).
  const markComplete = () => { const k = whole.kernel.result; whole.atCursor.seq++; k.cursor.seq = k.state.seq = k.summary.seq = whole.atCursor.seq;
    whole.fieldState.fieldPart = { status: 'complete', version: whole.fieldState.fieldPart.version + 1, changedAtCursor: { ...whole.atCursor } }; };
  // The PC or an administrator ends a work (lifecycle final; e.g. the coming forced delete): it leaves the list and its view is final.
  const finishWork = workId => {
    finished.add(workId);
    if (workId === whole.workId) { whole.atCursor.seq++; const k = whole.kernel.result; k.cursor.seq = k.state.seq = k.summary.seq = whole.atCursor.seq; k.state.lifecycle = k.summary.lifecycle = 'final'; }
  };
  return { receipt, whole, requests, offlineAttempts, amendCalls, finishWork, setOffline: value => { offline = value === true; }, adoptLine, markComplete, applyCounts, forceStale: () => { forceStale = true; }, refuseNextWrite: reason => { refuseWrite = reason; }, unhandled, pairingCode, seedReading, loseNextLine: () => { loseLine = true; }, loseNextWrite: () => { loseWrite = true; }, loseNextLease: () => { loseLease = true; },
    install: page => page.route(`${FAKE_FIELD_ORIGIN}/**`, handle) };
}
