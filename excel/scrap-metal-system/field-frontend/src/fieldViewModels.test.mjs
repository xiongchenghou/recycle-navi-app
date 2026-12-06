import test from 'node:test';
import assert from 'node:assert/strict';
import { workSummariesToVisits } from './fieldViewModels.mjs';
import { visitState, bubbleLines } from './visitState.mjs';
import { truckCargo } from './bubblePresentation.mjs';

const item = (n, lifecycle = 'open', plate = {}) => ({ workId: `w${n}`, callDate: '2026-10-05', callNumber: n,
  plate: { number: '1234', region: '福岡', class: '500', kana: 'あ', ...plate }, lifecycle, epoch: 1, seq: 9, vehicleHint: null });
const card=(fieldPartStatus='weighing')=>({status:'ready',atCursor:{epoch:1,seq:9},lifecycle:'open',fieldPartStatus,fieldPartVersion:2});

test('an unread open card is unknown rather than falsely working or sendable, even with a local cargo cache',()=>{
 const [v]=workSummariesToVisits([item(1)],{cargoByWork:{w1:[{name:'鉄',value:74,unit:'kg'}]}});
 assert.equal(bubbleLines(v,'field','2026-10-05').state,'状態確認中');assert.equal(v.sendable,false);
});

test('a work summary becomes a card for the existing P10 home: id is the work id, plate fields renamed, no reading totals', () => {
  const [v] = workSummariesToVisits([item(7)]);
  assert.equal(v.id, 'w7');
  assert.equal(v.callNumber, 7);
  assert.deepEqual(v.plate, { number: '1234', region: '福岡', kind: '500', kana: 'あ' });
  assert.equal(v.status, '現場作業中');
  assert.deepEqual(v.items, []);
  assert.equal(v.archived, false);
});
test('a missing plate part is an empty string, never the text "null"', () => {
  const [v] = workSummariesToVisits([item(1, 'open', { number: null, region: null, class: null, kana: null })]);
  assert.deepEqual(v.plate, { number: '', region: '', kind: '', kana: '' });
});
test('lifecycles map to the card states: reviewing = office has it (read only), final = done (home hides it)', () => {
  const [open, reviewing, final] = workSummariesToVisits([item(1, 'open'), item(2, 'reviewing'), item(3, 'final')]);
  assert.equal(open.status, '現場作業中');
  assert.equal(reviewing.status, '内場待ち'); assert.equal(reviewing.officeStarted, true);
  assert.equal(final.status, '現場完了');
});
test('the card never claims "新規" or "未入力" for a work whose readings the list does not carry', () => {
  const [v] = workSummariesToVisits([item(1)]);
  assert.equal(visitState(v, 'field').label, '状態確認中');
  assert.equal(bubbleLines(v, 'field', '2026-10-05').state, '状態確認中');
  assert.equal(truckCargo(v, true).hidden, true);
});
test('a demo visit keeps its old card text (the adapter flag is the only switch)', () => {
  const demo = { id: 'a', status: '現場作業中', plate: {}, items: [] };
  assert.equal(visitState(demo, 'field').label, '新規');
  assert.notEqual(truckCargo(demo, true).hidden, true);
});
test('input is not mutated and an empty or missing list gives an empty array', () => {
  const list = Object.freeze([Object.freeze(item(1))]);
  assert.equal(workSummariesToVisits(list).length, 1);
  assert.deepEqual(workSummariesToVisits(undefined), []);
});

test('a verified completed field part shows the sent stage without an inferred item count; office takeover stays distinct', () => {
  const [sentVisit, openVisit, reviewing] = workSummariesToVisits([item(1), item(2), item(3, 'reviewing')], { cardStates:{w1:card('complete'),w2:card()} });
  assert.equal(sentVisit.status, '内場待ち'); assert.equal(sentVisit.officeStarted, false);
  assert.equal(visitState(sentVisit, 'field').label, '内場へ送信済み');
  assert.equal(bubbleLines(sentVisit, 'field', '2026-10-05').state, '内場へ送信済み');
  assert.equal(visitState(sentVisit,'office').label,'未対応 · 受付待ち','FIELD-only stage copy does not change office behavior');
  assert.equal(openVisit.status, '現場作業中');
  assert.equal(reviewing.officeStarted, true, 'the office taking it over is still its own state');
});
const cargo = [{ name: '鉄くず', value: 74, unit: 'kg' }];
test('only an open work this terminal knows has a recorded row can be sent from its car; a sent or office-held one cannot', () => {
  const cargoByWork = { w1: cargo, w2: cargo, w3: cargo, w4: cargo };
  const [open, sent, reviewing, final] = workSummariesToVisits([item(1), item(2), item(3, 'reviewing'), item(4, 'final')], { cardStates:{w1:card(),w2:card('complete')}, cargoByWork });
  assert.equal(open.sendable, true); assert.equal(sent.sendable, false); assert.equal(reviewing.sendable, false); assert.equal(final.sendable, false);
});
test('a work with no known recorded row offers no 内場へ送信, and its card carries the known cargo only when there is one', () => {
  const [unknown, known] = workSummariesToVisits([item(1), item(2)], { cardStates:{w1:card(),w2:card()}, cargoByWork: { w2: cargo } });
  assert.equal(unknown.sendable, false); assert.deepEqual(unknown.localCargo, []); assert.equal(known.sendable, true);
  assert.deepEqual(known.localCargo, cargo); assert.equal(known.items.length, 1);
});

test('a local unrecorded draft keeps its marker but does not rename the verified field phase; sent and office-held works have no marker', () => {
  const flags = { w1: 1, w2: 1, w3: 1 };
  const [open, sent, reviewing, plain] = workSummariesToVisits([item(1), item(2), item(3, 'reviewing'), item(4)], { cardStates:{w1:card(),w2:card('complete'),w4:card()}, inProgressByWork: flags });
  assert.equal(open.inProgress, true); assert.equal(sent.inProgress, false); assert.equal(reviewing.inProgress, false); assert.equal(plain.inProgress, false);
  assert.equal(bubbleLines(open, 'field', '2026-10-05').state, '現場作業中');
  assert.notEqual(bubbleLines(plain, 'field', '2026-10-05').state, '入力中');
});
