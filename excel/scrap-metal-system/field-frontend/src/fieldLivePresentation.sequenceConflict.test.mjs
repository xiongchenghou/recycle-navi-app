import test from 'node:test';
import assert from 'node:assert/strict';
import { liveNotice } from './fieldLivePresentation.mjs';
import { liveCopy } from './FieldLiveCopy.mjs';

// The server refuses a request whose client sequence this terminal credential already used (the page lost its journal but
// the terminal's credential is still valid). Retrying cannot help and a blind retry would loop: the operator is told to exit
// this qualification and connect again, which issues a new terminal credential with a fresh sequence space.
test('a client-sequence conflict is its own explicit notice, not a generic restriction and not a retry', () => {
  const notice = liveNotice({ reading: { status: 'blocked', error: 'FIELD_CLIENT_SEQUENCE_CONFLICT' }, work: { status: 'ready', workId: 'w' } });
  assert.equal(notice.kind, 'sequenceConflict');
  assert.equal(notice.action, null);
  assert.equal(notice.tone, 'warning');
});

test('every language explains the conflict and the way out', () => {
  const seen = new Set();
  for (const locale of ['ja', 'zh', 'en', 'vi']) {
    const text = liveCopy[locale].sequenceConflict;
    assert.ok(typeof text === 'string' && text.length > 20, locale); seen.add(text);
  }
  assert.equal(seen.size, 4);
});

// Persistent recovery is an opt-in build flag. A page without it must not promise that a reload brings the input back.
test('the unfinished-input notice only promises recovery on a durable page', () => {
  const volatile = liveNotice({ reading: { status: 'ready', lineId: 'l', pendingCount: 0, draft: { weight: '55.' } }, work: { status: 'ready', workId: 'w' } });
  const durable = liveNotice({ durable: true, reading: { status: 'ready', lineId: 'l', pendingCount: 0, draft: { weight: '55.' } }, work: { status: 'ready', workId: 'w' } });
  assert.equal(volatile.kind, 'draft'); assert.equal(durable.kind, 'draftDurable');
  for (const locale of ['ja', 'zh', 'en', 'vi']) {
    assert.notEqual(liveCopy[locale].draft, liveCopy[locale].draftDurable, locale);
    assert.ok(!/戻り|恢复|come back|khôi phục/.test(liveCopy[locale].draft), `${locale}: the volatile text must not promise recovery`);
  }
  assert.ok(liveCopy.ja.draft.includes('消えます'));
});

import { liveNotice as liveNoticeResume } from './fieldLivePresentation.mjs';
test('a restored draft that can be continued says so and offers the one button; without the capability the old restricted notice stays', () => {
  const reading = { status: 'blocked', error: 'FIELD_READING_RECOVERY_REQUIRED', lineId: 'l', readingId: 'r' }, work = { status: 'ready', workId: 'w' };
  const notice = liveNoticeResume({ session: {}, work, reading, resumable: true });
  assert.equal(notice.kind, 'resumeDraft'); assert.equal(notice.action, 'resumeReading');
  assert.deepEqual(notice.scope, { kind: 'reading', workId: 'w', lineId: 'l', readingId: 'r' });
  assert.equal(liveNoticeResume({ session: {}, work, reading, resumable: false }).kind, 'restricted');
});
test('a refusal because the office holds the line says "the office is working on it", not the generic "cannot enter now"', () => {
  for (const error of ['FIELD_LEASE_HELD', 'FIELD_LEASE_REQUIRED']) {
    const notice = liveNoticeResume({ session: {}, work: { status: 'ready', workId: 'w' }, reading: { status: 'blocked', error, lineId: 'l', readingId: 'r' } });
    assert.equal(notice.kind, 'officeBusy', error); assert.equal(notice.action, null);
  }
  assert.equal(liveNoticeResume({ session: {}, work: { status: 'ready', workId: 'w' }, reading: { status: 'blocked', error: 'FIELD_SOMETHING', lineId: 'l', readingId: 'r' } }).kind, 'restricted');
});

import { pageAfterQuery } from './fieldLivePresentation.mjs';
test('after a query settles a lost answer, a recorded reading goes back to the detail page; anything else stays', () => {
  assert.equal(pageAfterQuery({ status: 'recorded' }), 'detail');
  for (const status of ['ready', 'unknown', 'blocked', 'creating', 'syncing']) assert.equal(pageAfterQuery({ status }), null, status);
  assert.equal(pageAfterQuery(null), null);
});
