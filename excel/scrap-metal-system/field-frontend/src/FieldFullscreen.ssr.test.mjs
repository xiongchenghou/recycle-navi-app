import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';

const runtime = new URL('../node_modules/', import.meta.url).pathname;
const result = await build({ entryPoints: [new URL('./FieldConnectionEntry.jsx', import.meta.url).pathname], bundle: true, write: false,
  format: 'esm', jsx: 'automatic', loader: { '.css': 'empty' }, plugins: [{ name: 'existing-react', setup(b) {
    b.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, args => ({ path: 'file://' + runtime + (args.path === 'react' ? 'react/index.js' : 'react/jsx-runtime.js'), external: true }));
  } }] });
const { FieldConnectionEntry } = await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
function entry(status = 'paired', error = '', locale = 'en') {
  const snapshot = Object.freeze({ status, error, revision: 0 });
  const noWrite = () => assert.fail('rendering fullscreen controls must not invoke business operations');
  const session = { pair: noWrite, leave: noWrite, abandonPairing: noWrite, subscribe: () => () => {}, getSnapshot: () => snapshot };
  const work = Object.freeze({ status: 'idle', error: '', workId: null, view: null, plate: '' });
  const list = Object.freeze({ status: 'ready', items: [], complete: true, error: null });
  const workConnection = { getController: () => ({ subscribe: () => () => {}, getSnapshot: () => work, create: noWrite }),
    getWorkListController: () => ({ subscribe: () => () => {}, getSnapshot: () => list, loadFirst: noWrite }) };
  return renderToStaticMarkup(React.createElement(FieldConnectionEntry, { connection: { mode: 'real' }, session, workConnection, initialLocale: locale }));
}
function withDocument(doc, run) {
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'document');
  Object.defineProperty(globalThis, 'document', { configurable: true, value: doc });
  try { return run(); } finally {
    if (prior) Object.defineProperty(globalThis, 'document', prior); else delete globalThis.document;
  }
}
function supportedDocument(active = false) {
  const doc = { fullscreenEnabled: true, documentElement: { requestFullscreen() { assert.fail('SSR must not enter fullscreen'); } },
    exitFullscreen() { assert.fail('SSR must not exit fullscreen'); } };
  doc.fullscreenElement = active ? doc.documentElement : null;
  return doc;
}

test('the ordinary connection menu offers fullscreen in each supported business language without disabling new work', () => {
  const copy = { ja: '全画面にする', zh: '进入全屏', en: 'Enter fullscreen', vi: 'Mở toàn màn hình' };
  withDocument(supportedDocument(), () => {
    for (const [locale, label] of Object.entries(copy)) {
      const html = entry('paired', '', locale);
      assert.match(html, /data-connection-menu="true"/);
      const button = html.match(/<button\b[^>]*data-field-fullscreen="true"[^>]*>[\s\S]*?<\/button>/)?.[0];
      assert.ok(button?.includes(label), 'fullscreen entry must be reachable in the existing menu');
      assert.doesNotMatch(button, /disabled=""/);
      assert.doesNotMatch(html.match(/<button\b[^>]*data-home-new="true"[^>]*>/)?.[0] || '', /disabled=""/);
    }
  });
});

test('qualification, leave, unknown pairing and idle pairing retain a reachable exit when fullscreen is active', () => {
  withDocument(supportedDocument(true), () => {
    for (const [status, error] of [['error', 'FIELD_QUALIFICATION_FAILED'], ['error', 'FIELD_LEAVE_FAILED'], ['error', 'FIELD_PAIRING_UNKNOWN'], ['leaving', ''], ['idle', '']]) {
      const html = entry(status, error);
      assert.doesNotMatch(html, /data-connection-menu="true"/);
      const button = html.match(/<button\b[^>]*data-field-fullscreen="true"[^>]*>[\s\S]*?<\/button>/)?.[0];
      assert.ok(button?.includes('Exit fullscreen'), `${status}/${error}: exit must survive the business menu disappearing`);
      assert.doesNotMatch(button, /disabled=""/);
    }
  });
});

test('SSR and unsupported browsers keep the business home available when fullscreen is disabled', () => {
  for (const doc of [undefined, { fullscreenEnabled: false, documentElement: {}, fullscreenElement: null }]) withDocument(doc, () => {
    const html = entry();
    assert.match(html, /data-field-home="true"/);
    const fullscreen = html.match(/<button\b[^>]*data-field-fullscreen="true"[^>]*>/)?.[0];
    assert.ok(fullscreen, 'unsupported fullscreen must not hide the existing business menu');
    assert.match(fullscreen, /disabled=""/);
    const create = html.match(/<button\b[^>]*data-home-new="true"[^>]*>/)?.[0];
    assert.ok(create, 'new work remains available');
    assert.doesNotMatch(create, /disabled=""/);
  });
});
