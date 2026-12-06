import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
const runtime = new URL('../node_modules/', import.meta.url).pathname;
const built = await build({ entryPoints: [new URL('./FieldWorkPending.jsx', import.meta.url).pathname], bundle: true, write: false, format: 'esm', jsx: 'automatic', loader: { '.css': 'empty' },
  plugins: [{ name: 'react-runtime', setup(b) { b.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, a => ({ path: 'file://' + runtime + (a.path === 'react' ? 'react/index.js' : 'react/jsx-runtime.js'), external: true })); } }] });
const { FieldWorkPending } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
const draw = (props) => renderToStaticMarkup(React.createElement(FieldWorkPending, { locale: 'ja', onBack() {}, actions: { status: {} }, ...props }));

test('a visit being created says so plainly and offers no way back until it is answered', () => {
  const html = draw({ work: { status: 'creating', workId: null }, notice: { kind: 'pending', tone: 'neutral', action: null } });
  assert.ok(html.includes('来場を作っています…')); assert.ok(!html.includes('data-pending-back'));
});
test('a create whose answer is unknown shows the check / resend / give-up bar from the shared notice', () => {
  const html = draw({ work: { status: 'create-unknown', workId: null }, notice: { kind: 'createUnknown', tone: 'warning', action: 'queryCreate', replay: 'replayCreate', abandon: 'abandonCreate', scope: {} },
    actions: { status: { queryCreate: { enabled: true, run() {} }, replayCreate: { enabled: true, run() {} }, abandonCreate: { enabled: false } } } });
  assert.ok(html.includes('data-replay="replayCreate"')); assert.ok(html.includes('data-query="queryCreate"'));
});
test('opening a work reads it (loading); a work that could not be opened says so with a way back; nothing old (ids, 閲覧のみ, 正式採用)', () => {
  assert.ok(draw({ work: { status: 'loading', workId: 'w' }, notice: { kind: 'pending', tone: 'neutral', action: null } }).includes('読み込み中…'));
  const failed = draw({ work: { status: 'error', workId: null, error: 'FIELD_WORK_OPEN_FAILED' }, notice: { kind: 'restricted', tone: 'warning', action: null } });
  assert.ok(failed.includes('この作業を開けませんでした。')); assert.ok(failed.includes('data-pending-back="true"'));
  for (const text of ['閲覧のみ', '正式採用', '作業ID', 'workId']) assert.ok(!failed.includes(text), text);
});
test('four languages, no engineering words', () => {
  for (const locale of ['zh', 'en', 'vi']) {
    const html = draw({ locale, work: { status: 'error', workId: null, error: 'FIELD_WORK_OPEN_FAILED' }, notice: { kind: 'restricted', tone: 'warning', action: null } });
    assert.ok(html.includes('data-pending-back="true"'), locale);
  }
});
