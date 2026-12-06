import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldWorkController } from './fieldWorkController.mjs';

const fixture = JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json', import.meta.url), 'utf8'));
const summary = () => ({ ...structuredClone(fixture.result.kernel.result.summary), workId: fixture.result.workId });
const client = () => ({ prepare: async () => { throw new Error('no write expected'); }, send: async () => { throw new Error('no write expected'); },
  queryOutcome: async () => { throw new Error('no write expected'); }, readSnapshotV2: async () => structuredClone(fixture.result) });

// Durable (persistent) mode refuses to create work through the legacy memory sequence, but a terminal must still be able
// to open an already existing work from the list: that is the only way a reloaded page gets back to its journalled drafts.
test('opening an existing work has its own guard; creating or starting new work stays behind canStartNewWork', async () => {
  const controller = createFieldWorkController({ client: client(), canStartNewWork: () => false, canOpenWork: () => true });
  await controller.openWork(summary());
  assert.equal(controller.getSnapshot().status, 'ready');
  assert.equal(controller.getSnapshot().workId, fixture.result.workId);
  assert.throws(() => controller.newWork(), { code: 'FIELD_WORK_BUSY' });
  // With a work bound, create() only re-reads it; the client above throws on any write, so nothing was created.
  await controller.create();
  assert.equal(controller.getSnapshot().workId, fixture.result.workId);
});

test('without its own guard, opening a work follows canStartNewWork exactly as before', async () => {
  const controller = createFieldWorkController({ client: client(), canStartNewWork: () => false });
  await assert.rejects(controller.openWork(summary()), { code: 'FIELD_WORK_BUSY' });
  assert.equal(controller.getSnapshot().workId, null);
});

test('a closed opening guard blocks opening a work even when new work is allowed', async () => {
  const controller = createFieldWorkController({ client: client(), canStartNewWork: () => true, canOpenWork: () => false });
  await assert.rejects(controller.openWork(summary()), { code: 'FIELD_WORK_BUSY' });
});
