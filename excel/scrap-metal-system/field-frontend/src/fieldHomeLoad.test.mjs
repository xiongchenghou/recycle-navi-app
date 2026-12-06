import test from 'node:test';
import assert from 'node:assert/strict';
import { homeLoadAction } from './fieldHomeLoad.mjs';

test('the home reads the list by itself: first page when nothing was read, further pages until complete', () => {
  assert.equal(homeLoadAction({ status: 'idle', complete: false, error: null }), 'loadFirst');
  assert.equal(homeLoadAction({ status: 'partial', complete: false, error: null }), 'loadMore');
});
test('it never starts a read while one runs, once the list is complete, or after a failure (a failure waits for a tap)', () => {
  assert.equal(homeLoadAction({ status: 'loading', complete: false, error: null }), null);
  assert.equal(homeLoadAction({ status: 'ready', complete: true, error: null }), null);
  assert.equal(homeLoadAction({ status: 'error', complete: false, error: { code: 'FIELD_WORK_LIST_FAILED' } }), null);
});
