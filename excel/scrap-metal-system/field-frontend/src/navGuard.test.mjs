import test from 'node:test';
import assert from 'node:assert/strict';
import { NAV_SETTLE_MS, settledPress } from './navGuard.mjs';

// I2 (round-2 review) + fix round 1: per control, mount-based. The second tap of a double tap can only land on a
// control that has just appeared under the finger; that control ignores pointer activation for ~400 ms.
test('a control that has just appeared ignores a pointer press until it has been on screen ~400 ms', () => {
  assert.equal(settledPress({ detail: 1, at: 1180, shownAt: 1000 }), false);
  assert.equal(settledPress({ detail: 1, at: 1000 + NAV_SETTLE_MS - 1, shownAt: 1000 }), false);
  assert.equal(settledPress({ detail: 1, at: 1000 + NAV_SETTLE_MS, shownAt: 1000 }), true);
});

test('keyboard activation (Enter / Space, detail 0) is never held back', () => {
  assert.equal(settledPress({ detail: 0, at: 1001, shownAt: 1000 }), true);
});

test('before the control has been placed at all, a pointer press is ignored', () => {
  assert.equal(settledPress({ detail: 1, at: 5000, shownAt: Infinity }), false);
});

test('per control: pressing one control does not hold back another that was already on screen', () => {
  const a = { shownAt: 0 }, b = { shownAt: 0 };
  assert.equal(settledPress({ detail: 1, at: 5000, shownAt: a.shownAt }), true);
  assert.equal(settledPress({ detail: 1, at: 5100, shownAt: b.shownAt }), true);
});
