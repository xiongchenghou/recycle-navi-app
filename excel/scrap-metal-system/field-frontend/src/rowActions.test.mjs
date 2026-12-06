import test from 'node:test';
import assert from 'node:assert/strict';
import { detailRowAction } from './rowActions.mjs';

test('one weighing, editable → edit direct', () => {
  assert.equal(detailRowAction({ weights: [12] }, false), 'edit');
});
test('several weighings, editable → choose which 回目 (C3, unchanged)', () => {
  assert.equal(detailRowAction({ weights: [12, 3] }, false), 'choose');
});
test('read-only collapses both shapes to readonly (no delete column, no edit affordance)', () => {
  assert.equal(detailRowAction({ weights: [12] }, true), 'readonly');
  assert.equal(detailRowAction({ weights: [12, 3] }, true), 'readonly');
});
test('missing readOnly argument defaults to editable', () => {
  assert.equal(detailRowAction({ weights: [5] }), 'edit');
});
