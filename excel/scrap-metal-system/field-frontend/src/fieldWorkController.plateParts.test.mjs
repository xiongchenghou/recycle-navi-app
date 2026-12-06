import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldWorkController } from './fieldWorkController.mjs';
const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8'));
const workId = fixture.result.workId;
function setup() {
  const prepared = []; let ids = 0;
  const client = { async prepare(kind, command) { const v = Object.freeze({ requestKind: kind, requestId: command.requestId, workId: null, command: structuredClone(command), digest: 'a'.repeat(64) }); prepared.push(v); return v; },
    async send(v) { return { requestId: v.requestId, workId, outcome: 'accepted', reasonCode: null, cursor: { epoch: 2, seq: 20 }, lineVersion: null, fence: null }; },
    async queryOutcome() { throw new Error('no'); }, async readSnapshotV2() { return structuredClone(fixture.result); } };
  return { controller: createFieldWorkController({ client, allocateRequestId: () => `req-${++ids}` }), prepared };
}

test('region, class number and kana chosen on the arrival screen travel in the create; a blank part stays null', async () => {
  const h = setup(); h.controller.setPlate('1234'); h.controller.setPlateParts({ region: '福岡', kind: '500', kana: '' });
  assert.deepEqual(h.controller.getSnapshot().plateParts, { region: '福岡', kind: '500', kana: '' });
  await h.controller.create();
  assert.deepEqual(h.prepared[0].command.plate, { number: '1234', region: '福岡', class: '500', kana: null });
});
test('plate parts default to blank (all null) and cannot change once the create is in flight or the work is known', async () => {
  const h = setup(); h.controller.setPlate('0'); await h.controller.create();
  assert.deepEqual(h.prepared[0].command.plate, { number: '0', region: null, class: null, kana: null });
  h.controller.setPlateParts({ region: '東京', kind: '300', kana: 'あ' });
  assert.notEqual(h.controller.getSnapshot().plateParts.region, '東京');
});
test('a new work starts with blank plate parts again', async () => {
  const h = setup(); h.controller.setPlateParts({ region: '福岡', kind: '500', kana: 'あ' }); h.controller.setPlate('7'); await h.controller.create();
  h.controller.newWork();
  assert.deepEqual(h.controller.getSnapshot().plateParts, { region: '', kind: '', kana: '' });
});
