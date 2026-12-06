import test from 'node:test';
import assert from 'node:assert/strict';
import { shouldIgnoreEntryTransitionClick } from './fieldEntryNavigation.mjs';

test('a following pointer click cannot activate the newly opened detail screen', () => {
  assert.equal(shouldIgnoreEntryTransitionClick(1, 1400, 1100), true);
  assert.equal(shouldIgnoreEntryTransitionClick(2, 1400, 1200), true);
});

test('normal pointer interaction resumes at the transition boundary', () => {
  assert.equal(shouldIgnoreEntryTransitionClick(1, 1400, 1400), false);
  assert.equal(shouldIgnoreEntryTransitionClick(1, 1400, 1500), false);
});

test('keyboard activation and a page with no transition remain available', () => {
  assert.equal(shouldIgnoreEntryTransitionClick(0, 1400, 1100), false);
  assert.equal(shouldIgnoreEntryTransitionClick(1, 0, 1100), false);
});

test('a new first pointer press on the detail screen can open the next draft immediately', () => {
  // A blanket transition timeout swallowed a deliberate click on a different
  // unfinished reading. The new screen observed its own down/up, not a stray click.
  assert.equal(shouldIgnoreEntryTransitionClick(1, 1400, 1100, true), false);
});

test('a repeated click remains guarded even when its second press lands on the new screen', () => {
  assert.equal(shouldIgnoreEntryTransitionClick(2, 1400, 1200, true), true);
  assert.equal(shouldIgnoreEntryTransitionClick(3, 1400, 1200, true), true);
  assert.equal(shouldIgnoreEntryTransitionClick(1, 1400, 1200, false), true);
});
