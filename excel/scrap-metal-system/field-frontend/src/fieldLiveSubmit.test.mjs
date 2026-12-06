import test from 'node:test';
import assert from 'node:assert/strict';
import { liveNotice } from './fieldLivePresentation.mjs';
import { liveCopy } from './FieldLiveCopy.mjs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';

const base = { session: { status: 'paired', error: null }, work: { status: 'ready', workId: 'w' }, reading: { status: 'recorded', lineId: 'l', readingId: 'r' }, removal: { status: 'idle' } };
const note = submit => liveNotice({ ...base, submit });

test('a send that cannot be confirmed asks to check the result, never to send again', () => {
  const n = note({ status: 'unknown', error: 'FIELD_SUBMIT_UNKNOWN' });
  assert.equal(n.kind, 'submitUnknown'); assert.equal(n.action, 'querySubmit'); assert.deepEqual(n.scope, { kind: 'work', workId: 'w' });
});
test('a refused send says why in staff words: the work moved (VERSION_CONFLICT) vs anything else', () => {
  assert.equal(note({ status: 'rejected', error: 'FIELD_VERSION_CONFLICT' }).kind, 'submitStale');
  assert.equal(note({ status: 'rejected', error: 'FIELD_SUBMIT_NOT_SENT' }).kind, 'submitFailed');
  assert.equal(note({ status: 'rejected', error: 'FIELD_WORK_NOT_EDITABLE' }).kind, 'submitFailed');
});
test('a send that arrived but whose view is not confirmed offers a re-read; a send in flight is just "checking"; idle/sent show nothing', () => {
  assert.equal(note({ status: 'blocked', error: 'FIELD_SUBMIT_SNAPSHOT_FAILED' }).kind, 'submitUnverified');
  assert.equal(note({ status: 'blocked', error: 'FIELD_SUBMIT_SNAPSHOT_FAILED' }).action, 'querySubmit');
  assert.equal(note({ status: 'blocked', error: 'FIELD_SUBMIT_PERSISTENCE_FAILED' }).action, 'querySubmit');
  assert.equal(note({ status: 'sending', error: '' }).kind, 'pending');
  assert.equal(note({ status: 'sent', error: '' }).kind, 'ready');
  assert.equal(note({ status: 'idle', error: '' }).kind, 'ready');
});
test('every send message exists in all four languages and none claims a signature or a confirmation by the office', () => {
  for (const locale of ['ja', 'zh', 'en', 'vi']) {
    const t = liveCopy[locale];
    for (const key of ['submitUnknown', 'submitStale', 'submitFailed', 'submitUnverified', 'querySubmit', 'sendOffice', 'sentBadge', 'sendTitle', 'sendBody', 'sendBodyEmpty', 'sendDo', 'sendDoEmpty', 'sendBack', 'sendBackEmpty'])
      assert.ok(typeof t[key] === 'string' && t[key].length > 1, `${locale}.${key}`);
    for (const key of ['submitUnknown', 'submitStale', 'submitFailed', 'submitUnverified', 'sentBadge', 'sendBody']) assert.ok(!/署名|签名|signed|chữ ký|確認済|confirmed by/i.test(t[key]), `${locale}.${key} must not imply a signature/confirmation`);
  }
});

test('the real confirmation renders sending actions, an explicit return and the destination in all four languages', async () => {
  const runtime = new URL('../node_modules/', import.meta.url).pathname;
  const built = await build({ entryPoints: [new URL('./FieldLiveCompact.jsx', import.meta.url).pathname], bundle: true, write: false, format: 'esm', jsx: 'automatic', loader: { '.css': 'empty' },
    plugins: [{ name: 'react-runtime', setup(b) { b.onResolve({ filter: new RegExp('^react(?:/jsx-runtime)?$') }, a => ({ path: 'file://' + runtime + (a.path === 'react' ? 'react/index.js' : 'react/jsx-runtime.js'), external: true })); } }] });
  const { FieldSendDialog } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
  for (const [locale, title, send, sendEmpty, back, backEmpty] of [
    ['ja', '内場へ送りますか？', '送る', 'このまま送る', '戻る', '戻って入力'],
    ['zh', '发送给内场吗？', '发送', '就这样发送', '返回', '返回继续录入'],
    ['en', 'Send to office?', 'Send', 'Send anyway', 'Back', 'Back to enter'],
    ['vi', 'Gửi văn phòng?', 'Gửi', 'Vẫn gửi', 'Quay lại', 'Quay lại nhập'],
  ]) for (const empty of [false, true]) {
    const html = renderToStaticMarkup(React.createElement(FieldSendDialog, { t: liveCopy[locale], empty, onConfirm() {}, onCancel() {} }));
    assert.ok(html.includes('<h2 id="live-send-title">' + title + '</h2>'), locale + ': destination');
    assert.ok(html.includes('data-send-confirm="true">' + (empty ? sendEmpty : send) + '</button>'), locale + ': send action');
    assert.ok(html.includes('data-send-cancel="true">' + (empty ? backEmpty : back) + '</button>'), locale + ': explicit return');
    assert.ok(html.includes('role="alertdialog"') && html.includes('aria-modal="true"'), locale + ': second confirmation is retained');
  }
});

// The office adopted a line (or changed its slip) after the field read it: the server then answers STALE_BINDING /
// RECONCILIATION_REQUIRED (re-read, then try again) or CORE_LOCKED (the slip is printed: ask the office). Neither is a success and
// neither is fatal. Tested with doubles: the backend rule that makes CORE_LOCKED reachable is not merged yet.
const reading = error => ({ status: 'blocked', lineId: 'l', readingId: 'r', error });
const removal = error => ({ status: 'rejected', lineId: 'l', readingId: 'r', error });
test('a stale or reconciling answer asks for a re-read, whichever request it came from', () => {
  for (const error of ['FIELD_STALE_BINDING', 'FIELD_RECONCILIATION_REQUIRED', 'FIELD_READING_RECONCILIATION_REQUIRED']) {
    const a = liveNotice({ ...base, reading: reading(error) }), b = liveNotice({ ...base, removal: removal(error) });
    for (const n of [a, b]) { assert.equal(n.kind, 'adoptedChanged', error); assert.equal(n.action, 'rereadWork'); assert.deepEqual(n.scope, { kind: 'work', workId: 'w' }); }
  }
});
test('a printed (locked) slip says so and offers no retry', () => {
  for (const n of [liveNotice({ ...base, reading: reading('FIELD_CORE_LOCKED') }), liveNotice({ ...base, removal: removal('FIELD_CORE_LOCKED') })]) { assert.equal(n.kind, 'coreLocked'); assert.equal(n.action, null); }
});
test('a refused deletion for any other reason is not silent', () => {
  const n = liveNotice({ ...base, removal: removal('FIELD_WORK_NOT_EDITABLE') });
  assert.equal(n.kind, 'removalFailed'); assert.equal(n.action, null);
});
test('the three messages exist in four languages, name no ids, and never promise a signature or office confirmation', () => {
  for (const locale of ['ja', 'zh', 'en', 'vi']) for (const key of ['adoptedChanged', 'coreLocked', 'removalFailed', 'rereadWork']) {
    const v = liveCopy[locale][key]; assert.ok(typeof v === 'string' && v.length > 1, `${locale}.${key}`);
    assert.ok(!/署名|签名|signed|chữ ký|workId|lineId/i.test(v), `${locale}.${key}`);
  }
});
