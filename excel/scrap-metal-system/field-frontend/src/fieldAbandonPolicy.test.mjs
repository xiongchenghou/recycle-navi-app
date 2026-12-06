import test from 'node:test';
import assert from 'node:assert/strict';
import { ABANDON_MIN_UNKNOWN_QUERIES, ABANDON_MIN_AGE_MS, createAbandonTracker } from './fieldAbandonPolicy.mjs';

const unknown = reasonCode => ({ outcome: 'unknown', reasonCode });
const accepted = { outcome: 'accepted', reasonCode: null };

test('the defaults are two consecutive unknown answers and five minutes', () => {
  assert.equal(ABANDON_MIN_UNKNOWN_QUERIES, 2);
  assert.equal(ABANDON_MIN_AGE_MS, 5 * 60 * 1000);
});

test('giving up becomes possible only after enough consecutive unknown/expired answers AND enough time since the send', () => {
  let clock = 0;
  const t = createAbandonTracker({ policy: { minUnknownQueries: 2, minAgeMs: 300000 }, now: () => clock });
  t.markDispatched('k', 0);
  assert.equal(t.eligible('k'), false);
  t.noteQuery('k', unknown('RESULT_UNKNOWN')); assert.equal(t.eligible('k'), false);
  clock = 400000; assert.equal(t.eligible('k'), false, 'one answer is not enough, however old');
  t.noteQuery('k', unknown('RESULT_EXPIRED')); assert.equal(t.eligible('k'), true);
  clock = 100000; assert.equal(t.eligible('k'), false, 'two answers are not enough while the request is young');
});

test('any other answer or a new send resets the count, and unrelated requests are independent', () => {
  const t = createAbandonTracker({ policy: { minUnknownQueries: 2, minAgeMs: 0 }, now: () => 1e9 });
  t.markDispatched('a', 0); t.markDispatched('b', 0);
  t.noteQuery('a', unknown('RESULT_UNKNOWN')); t.noteQuery('a', unknown('RESULT_UNKNOWN')); assert.equal(t.eligible('a'), true);
  assert.equal(t.eligible('b'), false);
  t.noteQuery('a', accepted); assert.equal(t.eligible('a'), false);
  t.noteQuery('a', unknown('RESULT_UNKNOWN')); t.noteQuery('a', unknown('RESULT_UNKNOWN')); t.markDispatched('a', 1); assert.equal(t.eligible('a'), false);
});

test('a temporary-unavailable answer is not a "cannot tell" answer and does not count', () => {
  const t = createAbandonTracker({ policy: { minUnknownQueries: 1, minAgeMs: 0 }, now: () => 1 });
  t.markDispatched('k', 0); t.noteQuery('k', unknown('TEMPORARILY_UNAVAILABLE')); assert.equal(t.eligible('k'), false);
});

test('a temporary outage between two cannot-tell answers neither counts nor resets them', () => {
  const t = createAbandonTracker({ policy: { minUnknownQueries: 2, minAgeMs: 0 }, now: () => 1 });
  t.markDispatched('k', 0);
  t.noteQuery('k', unknown('RESULT_UNKNOWN'));
  t.noteQuery('k', unknown('TEMPORARILY_UNAVAILABLE'));
  assert.equal(t.unknownCount('k'), 1);
  t.noteQuery('k', unknown('RESULT_EXPIRED'));
  assert.equal(t.unknownCount('k'), 2);
  assert.equal(t.eligible('k'), true);
});

test('the age condition is met exactly at the minimum age', () => {
  let clock = 299999;
  const t = createAbandonTracker({ policy: { minUnknownQueries: 1, minAgeMs: 300000 }, now: () => clock });
  t.markDispatched('k', 0); t.noteQuery('k', unknown('RESULT_UNKNOWN'));
  assert.equal(t.eligible('k'), false);
  clock = 300000; assert.equal(t.eligible('k'), true);
});

test('a request whose send time is unknown (recovered without a time) is old enough', () => {
  const t = createAbandonTracker({ policy: { minUnknownQueries: 1, minAgeMs: 300000 }, now: () => 1000 });
  t.noteQuery('k', unknown('RESULT_UNKNOWN'));
  assert.equal(t.eligible('k'), true);
});

test('each policy value can be configured on its own; the other keeps its default', () => {
  const few = createAbandonTracker({ policy: { minUnknownQueries: 1 }, now: () => ABANDON_MIN_AGE_MS });
  few.markDispatched('k', 0); few.noteQuery('k', unknown('RESULT_UNKNOWN'));
  assert.equal(few.eligible('k'), true, 'one answer is enough when configured so');
  const quick = createAbandonTracker({ policy: { minAgeMs: 1000 }, now: () => 1000 });
  quick.markDispatched('k', 0); quick.noteQuery('k', unknown('RESULT_UNKNOWN'));
  assert.equal(quick.eligible('k'), false, 'still needs the default two answers');
  quick.noteQuery('k', unknown('RESULT_UNKNOWN'));
  assert.equal(quick.eligible('k'), true, 'one second is old enough when configured so');
});
