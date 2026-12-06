import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
const runtime = new URL('../node_modules/', import.meta.url).pathname;
const built = await build({ entryPoints: [new URL('./FieldArrivalEntry.jsx', import.meta.url).pathname], bundle: true, write: false, format: 'esm', jsx: 'automatic', loader: { '.css': 'empty' },
  plugins: [{ name: 'react-runtime', setup(b) { b.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, a => ({ path: 'file://' + runtime + (a.path === 'react' ? 'react/index.js' : 'react/jsx-runtime.js'), external: true })); } }] });
const { FieldArrivalEntry } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
const state = (over = {}) => ({ status: 'idle', plate: '', plateParts: { region: '', kind: '', kana: '' }, error: '', view: null, workId: null, ...over });
const controller = s => ({ getSnapshot: () => s, subscribe: () => () => {}, setPlate() {}, setPlateParts() {}, create() {} });
const draw = (s, props = {}) => renderToStaticMarkup(React.createElement(FieldArrivalEntry, { controller: controller(s), locale: 'ja', onBack() {}, ...props }));

test('the arrival screen is one screen: number keypad, plate preview, and region / class / kana choices together', () => {
  const html = draw(state());
  assert.ok(html.includes('data-arrival-entry="true"'));
  assert.ok(html.includes('data-arrival-v1'));
  assert.ok(['地域','分類番号','かな'].every(label => html.includes(label)));
  assert.ok(html.includes('id="t4-kp"'), 'the draft number keypad');
  assert.ok(html.includes('class="t4-pvw"'), 'the draft plate preview');
});
const openTag = html => html.match(/<button[^>]*data-arrival-open="true"[^>]*>/)[0];
test('the open button is disabled until a 1–4 digit number is typed (0 = no car is valid)', () => {
  assert.match(openTag(draw(state())), /disabled/);
  assert.doesNotMatch(openTag(draw(state({ plate: '0' }))), /disabled/);
  assert.doesNotMatch(openTag(draw(state({ plate: '1234' }))), /disabled/);
});
test('while creating the button is busy and cannot be pressed twice', () => {
  assert.match(openTag(draw(state({ plate: '12', status: 'creating' }))), /disabled/);
});
test('a failed create keeps the typed plate and says so in staff wording', () => {
  const html = draw(state({ plate: '12', status: 'error', error: 'FIELD_CREATE_PREPARE_FAILED' }));
  assert.ok(html.includes('作業を開けませんでした。入力は残っています。'));
  assert.ok(html.includes('value="12"'));
});
test('no vehicle-feature button and no standing explanation on the arrival screen', () => {
  const html = draw(state());
  assert.ok(!html.includes('車の特徴'));
});
