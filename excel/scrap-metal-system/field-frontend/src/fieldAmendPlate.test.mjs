import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizeFieldProducerEnvelope, producerBusinessArray } from './fieldProducerCommand.mjs';
import { decodeFieldProducerReply } from './fieldProducerReply.mjs';
import { createFieldWorkController } from './fieldWorkController.mjs';
import { createFieldSubmitController } from './fieldSubmitController.mjs';
import { createFieldSubmitJournalLane } from './fieldSubmitJournalLane.mjs';
import { FIELD_WORK_ROW } from './fieldRecoveryJournal.mjs';

// 補改車牌 (amendPlate): backend PR #762. 大王's ruling after using the device: from the detail page the person must be able to go
// back to 「車番・車牌」 and correct the car number and plate. Work-level, no lease/fence; it travels the 送出 lane and recovery.
const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8')).result;
const W = fixture.workId;
const amend = (plate, extra = {}) => ({ requestId: 'amend-1', workId: W, epoch: 2, expectedWorkSeq: 20, clientSeq: 7, type: 'amendPlate', payload: { plate }, ...extra });
const envelope = command => ({ wireVersion: 'field-producer/1', deviceKey: 'device-1', clientSessionKey: 'session-1', command });
const full = { number: '1234', region: '相模', class: '300', kana: 'さ' };

test('amendPlate is a work-level producer command; canonical = [workId, epoch, expectedWorkSeq, clientSeq, "amendPlate", [number, region, class, kana]] with blanks as ""', () => {
  assert.deepEqual(normalizeFieldProducerEnvelope(envelope(amend(full))).command, amend(full));
  assert.deepEqual(producerBusinessArray(amend(full)), [W, 2, 20, 7, 'amendPlate', ['1234', '相模', '300', 'さ']]);
  assert.deepEqual(producerBusinessArray(amend({ number: '0', region: null, class: null, kana: null })), [W, 2, 20, 7, 'amendPlate', ['0', '', '', '']]);
  assert.deepEqual(producerBusinessArray(amend({ number: '88', region: null, class: '30A', kana: null })), [W, 2, 20, 7, 'amendPlate', ['88', '', '30A', '']]);
});
test('amendPlate refuses what the server refuses (INVALID_PLATE) before anything is sent', () => {
  const bad = [{ ...full, number: '12345' }, { ...full, number: '12a' }, { ...full, number: 12 },
    { ...full, class: 'A1' }, { ...full, class: '3000' }, { ...full, class: '3B' }, { ...full, kana: 'ん' }, { ...full, kana: 'さし' },
    { ...full, region: '相模相模相模相模相模相模相' }, { ...full, region: '' }, { ...full, region: 'a b' }, { number: '1', region: null, class: null }];
  for (const plate of bad) assert.throws(() => producerBusinessArray(amend(plate)), TypeError, JSON.stringify(plate));
  assert.doesNotThrow(() => producerBusinessArray(amend({ ...full, number: '' })), 'empty number = not yet entered (10-26 ruling 134)');
  assert.throws(() => normalizeFieldProducerEnvelope(envelope(amend(full, { lineId: 'x' }))), TypeError, 'no line identity');
  assert.throws(() => normalizeFieldProducerEnvelope(envelope({ ...amend(full), payload: { plate: full, pendingContext: null } })), TypeError);
});
const ack = (patch = {}) => ({ action: 'amendPlate', requestId: 'amend-1', workId: W, outcome: 'accepted', reasonCode: null, changed: true, cursor: { epoch: 2, seq: 21 },
  affectedLines: [], recordedSources: [], tombstones: null, fieldState: { fieldPart: { status: 'weighing', version: 2, changedAtCursor: { epoch: 2, seq: 21 } }, sourceStates: [] }, ...patch });
const decode = result => decodeFieldProducerReply({ wireVersion: 'field-producer/1', kind: 'write', result, digestVersion: 'sw-digest/2', digest: 'a'.repeat(64) },
  { action: 'amendPlate', requestId: 'amend-1', workId: W, digest: 'a'.repeat(64) });
test('the reply decoder takes amendPlate answers: changed (field part weighing, or still complete once the office took it), unchanged (moves nothing) and each refusal', () => {
  assert.equal(decode(ack()).changed, true);
  assert.equal(decode(ack({ changed: false, fieldState: { fieldPart: { status: 'complete', version: 3, changedAtCursor: { epoch: 2, seq: 20 } }, sourceStates: [] }, cursor: { epoch: 2, seq: 20 } })).changed, false);
  // 内場が取った後は送信済みのまま（裁定 176 ①）。ここで断ると車番は直っているのに平板が「送信不明」で止まる
  assert.equal(decode(ack({ fieldState: { fieldPart: { status: 'complete', version: 2, changedAtCursor: { epoch: 2, seq: 20 } }, sourceStates: [] } })).changed, true);
  assert.throws(() => decode(ack({ affectedLines: [{ lineId: 'l', lineVersion: 1, fence: 1 }] })), TypeError, 'no line is touched');
  for (const reasonCode of ['STALE_EPOCH', 'VERSION_CONFLICT', 'WORK_NOT_EDITABLE', 'FIELD_TERMINAL_REQUIRED', 'WORK_HAS_ASSOCIATIONS', 'COUNTER_EXHAUSTED', 'CLIENT_SEQUENCE_CONFLICT'])
    assert.equal(decode({ ...ack(), outcome: 'rejected', reasonCode, changed: false, cursor: null, fieldState: null }).reasonCode, reasonCode);
});

async function setup(options = {}) {
  let view = structuredClone(fixture), ids = 0, seq = 40, reads = 0;
  const sent = [], queried = [];
  view.fieldState.fieldPart = { status: options.partStatus ?? 'weighing', version: 1, changedAtCursor: { epoch: 2, seq: 1 } };
  const answer = p => {
    if (options.reject) return { action: 'amendPlate', requestId: p.requestId, workId: p.workId, outcome: 'rejected', reasonCode: options.reject, changed: false, cursor: null, affectedLines: [], recordedSources: [], tombstones: null, fieldState: null };
    const k = view.kernel.result, next = p.command.payload.plate, changed = ['number', 'region', 'class', 'kana'].some(key => k.summary.plate[key] !== next[key]);
    if (changed) {
      view.atCursor.seq++; k.cursor.seq = k.state.seq = k.summary.seq = view.atCursor.seq; k.summary.plate = structuredClone(next);
      if (!options.takenByOffice && view.fieldState.fieldPart.status === 'complete') view.fieldState.fieldPart = { status: 'weighing', version: view.fieldState.fieldPart.version + 1, changedAtCursor: { ...view.atCursor } };
    }
    return { action: 'amendPlate', requestId: p.requestId, workId: p.workId, outcome: 'accepted', reasonCode: null, changed, cursor: { ...view.atCursor }, affectedLines: [], recordedSources: [], tombstones: null, fieldState: structuredClone(view.fieldState) };
  };
  const client = {
    async prepare(kind, command) { return Object.freeze({ requestKind: kind, requestId: command.requestId, workId: command.workId, digest: 'a'.repeat(64), command: structuredClone(command) }); },
    async send(p) { sent.push(p); return options.send ? options.send(p, answer) : answer(p); },
    async queryOutcome(p) { queried.push(p); return answer(p); },
    async readSnapshotV2() { reads++; return structuredClone(view); },
  };
  const work = createFieldWorkController({ client }); await work.openWork(view.kernel.result.summary);
  const controller = createFieldSubmitController({ client, workController: work, allocateId: () => `amend-${++ids}`, allocateClientSeq: () => seq++ });
  return { controller, work, sent, queried, view: () => view, reads: () => reads };
}
const P = { number: '1234', region: '相模', class: '300', kana: 'さ' };
test('amendPlate sends one work-level command with the seq it just read and ends "amended"; the view then shows the new plate', async () => {
  const h = await setup();
  await h.controller.amendPlate(P);
  assert.equal(h.sent.length, 1);
  assert.deepEqual(h.sent[0].command, { requestId: 'amend-1', workId: W, epoch: 2, expectedWorkSeq: fixture.kernel.result.state.seq, clientSeq: 40, type: 'amendPlate', payload: { plate: P } });
  assert.deepEqual(h.controller.getSnapshot(), { status: 'amended', error: '', action: 'amendPlate', changed: true });
  assert.deepEqual(h.work.getSnapshot().view.kernel.result.summary.plate, P);
});
test('a sent work whose plate is amended is weighing again (it has to be sent again)', async () => {
  const h = await setup({ partStatus: 'complete' });
  await h.controller.amendPlate(P);
  assert.equal(h.work.getSnapshot().view.fieldState.fieldPart.status, 'weighing');
});
test('after the office took a sent work the plate is amended without reopening it: nothing to send again (ruling 176 1)', async () => {
  const h = await setup({ partStatus: 'complete', takenByOffice: true });
  await h.controller.amendPlate(P);
  assert.deepEqual(h.controller.getSnapshot(), { status: 'amended', error: '', action: 'amendPlate', changed: true });
  assert.equal(h.work.getSnapshot().view.fieldState.fieldPart.status, 'complete');
});
test('a lost answer is only queried, never sent twice, and the query settles it', async () => {
  let first = true;
  const h = await setup({ send: (p, answer) => { if (first) { first = false; throw new Error('lost'); } return answer(p); } });
  await assert.rejects(h.controller.amendPlate(P), { code: 'FIELD_SUBMIT_UNKNOWN' });
  assert.equal(h.controller.getSnapshot().status, 'unknown'); assert.equal(h.controller.getSnapshot().action, 'amendPlate');
  await assert.rejects(h.controller.amendPlate(P), { code: 'FIELD_SUBMIT_BUSY' });
  await h.controller.queryPending();
  assert.equal(h.controller.getSnapshot().status, 'amended'); assert.equal(h.sent.length, 1);
});
for (const reason of ['VERSION_CONFLICT', 'STALE_EPOCH'])
  test(`a refusal for a moved work (${reason}) reads the work again before it is reported`, async () => {
    const h = await setup({ reject: reason }), before = h.reads();
    await assert.rejects(h.controller.amendPlate(P), { code: `FIELD_${reason}` });
    assert.ok(h.reads() > before + 1, 'read again after the refusal (one read before sending, one after)');
    assert.deepEqual(h.controller.getSnapshot(), { status: 'rejected', error: `FIELD_${reason}`, action: 'amendPlate', changed: null });
  });
test('a refusal by the office (WORK_HAS_ASSOCIATIONS) is reported with its reason; nothing changed', async () => {
  const h = await setup({ reject: 'WORK_HAS_ASSOCIATIONS' });
  await assert.rejects(h.controller.amendPlate(P), { code: 'FIELD_WORK_HAS_ASSOCIATIONS' });
  assert.equal(h.controller.getSnapshot().status, 'rejected'); assert.equal(h.controller.hasPending(), false);
  assert.deepEqual(h.work.getSnapshot().view.kernel.result.summary.plate, fixture.kernel.result.summary.plate);
});
test('the journal lane of the work-level request takes amendPlate (the same row and recovery as 送出)', async () => {
  const calls = [];
  const journal = Object.fromEntries(['read', 'create', 'commitPrepared', 'markResolved', 'settle', 'releaseUnsent', 'markDispatching', 'readDispatch', 'releaseRejected']
    .map(k => [k, async (...args) => { calls.push(k); return k === 'read' ? null : k === 'create' ? { revision: 1, original: null } : {}; }]));
  const lane = createFieldSubmitJournalLane({ journal, identity: { workId: W, lineId: FIELD_WORK_ROW, readingId: FIELD_WORK_ROW } });
  const prepared = { requestKind: 'producer', requestId: 'amend-1', workId: W, digest: 'a'.repeat(64), command: amend(full) };
  await lane.beforeSend(prepared);
  assert.ok(calls.includes('commitPrepared'));
});

import { liveNotice } from './fieldLivePresentation.mjs';
import { createPlateDraft, plateFromDraft, samePlate } from './fieldPlateDraft.mjs';
test('the detail page names an unsettled plate correction as such (not as 送出), with the same 結果を確認', () => {
  const work = { status: 'ready', workId: W };
  assert.deepEqual(liveNotice({ work, submit: { status: 'unknown', action: 'amendPlate' } }), { kind: 'plateUnknown', tone: 'warning', action: 'querySubmit', scope: { kind: 'work', workId: W } });
  assert.equal(liveNotice({ work, submit: { status: 'blocked', action: 'amendPlate' } }).kind, 'plateUnverified');
  assert.equal(liveNotice({ work, submit: { status: 'unknown', action: 'markFieldPartCompleted' } }).kind, 'submitUnknown');
  assert.notEqual(liveNotice({ work, submit: { status: 'rejected', action: 'amendPlate', error: 'FIELD_WORK_HAS_ASSOCIATIONS' } }).kind, 'submitFailed', 'a refused plate is told on the plate page, not as a failed send');
});
test('the plate draft starts from the visit plate; blanks are null on the wire; an empty number keeps the visit number; unchanged is detected', () => {
  const d = createPlateDraft({ number: '12', region: '相模', class: null, kana: 'さ' });
  assert.deepEqual(plateFromDraft(d.getSnapshot(), '12'), { number: '12', region: '相模', class: null, kana: 'さ' });
  assert.equal(samePlate(plateFromDraft(d.getSnapshot(), '12'), { number: '12', region: '相模', class: null, kana: 'さ' }), true);
  d.setPlate(''); d.setPlateParts({ ...d.getSnapshot().plateParts, kind: '300' });
  assert.deepEqual(plateFromDraft(d.getSnapshot(), '12'), { number: '12', region: '相模', class: '300', kana: 'さ' });
  d.setPlate('12345'); assert.equal(d.getSnapshot().plate, '', 'never more than 4 digits');
});
