import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldWorkController } from './fieldWorkController.mjs';
const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8')).result;

// 2026-10-25 本番 8606（Q 調べ）: 新しい行の appendReading が通った直後、読取は「書いた後の姿」を読み直してから借り（acquire）を取る。
// その読み直しが、書く前に出ていた一覧の背景読み（毎秒）に相乗りして古い姿を受け取り、FIELD_READING_SNAPSHOT_FAILED で止まった。
// 借りも重量も送られず、行は画面にだけ残った。人（呼び手）が頼んだ読み直しは、頼んだ後に始まった読みでしか済ませない。
test('an ordinary refresh never settles on a background read that was already in flight: it reads again after it', async () => {
  let reads = 0; const pending = [];
  const client = { async prepare(kind, c) { return Object.freeze({ requestKind: kind, requestId: c.requestId, workId: null, command: structuredClone(c), digest: 'a'.repeat(64) }); },
    async send(p) { return { requestId: p.requestId, workId: fixture.workId, outcome: 'accepted', reasonCode: null, cursor: { epoch: 2, seq: 20 }, lineVersion: null, fence: null }; },
    async queryOutcome() { throw new Error('no'); },
    readSnapshotV2() { reads++; if (!pending.hold) return Promise.resolve(structuredClone(fixture)); return new Promise(r => pending.push(() => r(structuredClone(fixture)))); } };
  const controller = createFieldWorkController({ client, allocateRequestId: () => 'req-1' });
  controller.setPlate('0'); await controller.create();
  const before = reads;
  pending.hold = true;
  const background = controller.refresh({ background: true }); // 書く前に出た背景読み（返事はまだ）
  const tick = () => new Promise(r => setImmediate(r));
  await tick(); assert.equal(pending.length, 1, 'the background read is on the wire');
  pending.hold = false;
  let settled = false;
  const ordinary = controller.refresh().then(() => { settled = true; }); // 書いた後の読み直し
  await tick(); await tick();
  assert.equal(settled, false, 'must not settle on the read that began before it');
  pending.shift()(); await background; await ordinary;
  assert.equal(reads, before + 2, 'the ordinary refresh issued its own read after the background one');
});
