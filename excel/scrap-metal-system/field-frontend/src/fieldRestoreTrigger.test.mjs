import test from 'node:test';
import assert from 'node:assert/strict';
import { createFieldRestoreTrigger } from './fieldRestoreTrigger.mjs';

const ready = workId => ({ status: 'ready', workId });
const tick = () => new Promise(resolve => setImmediate(resolve));

test('restores once per work, only when that work is ready', async () => {
  let calls = 0;
  const trigger = createFieldRestoreTrigger({ restoreReadings: async () => { calls++; } });
  trigger({ status: 'loading', workId: 'w1' });
  trigger({ status: 'ready', workId: null });
  assert.equal(calls, 0);
  trigger(ready('w1')); trigger(ready('w1')); trigger(ready('w1'));
  assert.equal(calls, 1);
  trigger(ready('w2'));
  assert.equal(calls, 2);
  trigger(ready('w1')); // back to an already-restored work: its drafts are live now, not recovered again
  assert.equal(calls, 2);
});

test('a refused restore is retried once its backoff has passed, and reports the failure then the recovery', async () => {
  const errors = [], events = [];
  let attempts = 0, clock = 0;
  const trigger = createFieldRestoreTrigger({ restoreReadings: async () => { if (++attempts === 1) throw Object.assign(new Error('x'), { code: 'FIELD_READING_RECOVERY_REQUIRED' }); },
    onError: error => errors.push(error.code), onSuccess: () => events.push('ok'), now: () => clock });
  trigger(ready('w1')); await tick();
  assert.deepEqual(errors, ['FIELD_READING_RECOVERY_REQUIRED']);
  trigger(ready('w1')); await tick();
  assert.equal(attempts, 1, 'a retry before the backoff has passed is not attempted');
  clock = 1000;
  trigger(ready('w1')); await tick();
  assert.equal(attempts, 2);
  assert.deepEqual(events, ['ok'], 'a successful retry tells the page the failure is over');
});

test('repeated failures back off exponentially up to a ceiling, so polling cannot turn a refusal into a retry storm', async () => {
  let attempts = 0, clock = 0;
  const trigger = createFieldRestoreTrigger({ restoreReadings: async () => { attempts++; throw new Error('x'); }, now: () => clock });
  const gaps = [];
  for (let i = 0; i < 8; i++) {
    const before = attempts;
    for (let t = 0; attempts === before && t < 100000; t += 500) { clock += 500; trigger(ready('w1')); await tick(); }
    gaps.push(clock);
  }
  const deltas = gaps.slice(1).map((v, i) => v - gaps[i]);
  assert.deepEqual(deltas.slice(0, 5), [1000, 2000, 4000, 8000, 16000]);
  assert.ok(Math.max(...deltas) <= 30500, 'ceiling 30 s');
});

test('a connection without restore support is a quiet no-op', () => {
  const trigger = createFieldRestoreTrigger({});
  assert.doesNotThrow(() => trigger(ready('w1')));
});

test('a synchronous throw from restoreReadings is contained too', async () => {
  const errors = [];
  const trigger = createFieldRestoreTrigger({ restoreReadings() { throw Object.assign(new Error('x'), { code: 'FIELD_READING_UNAVAILABLE' }); }, onError: e => errors.push(e.code) });
  assert.doesNotThrow(() => trigger(ready('w1')));
  assert.deepEqual(errors, ['FIELD_READING_UNAVAILABLE']);
});
