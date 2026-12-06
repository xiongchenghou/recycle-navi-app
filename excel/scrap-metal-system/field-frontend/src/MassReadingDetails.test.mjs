import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { applyDemoMassEntry, demoMassSnapshot } from './demoMassAllocation.mjs';

const modules = new URL('../node_modules/', import.meta.url).pathname;
async function component(name) {
  const built = await build({ entryPoints: [new URL(`./${name}.jsx`, import.meta.url).pathname], bundle: true, write: false, format: 'esm', jsx: 'automatic', loader: { '.css': 'empty' }, plugins: [{ name: 'react', setup(b) {
    b.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, a => ({ path: 'file://' + modules + (a.path === 'react' ? 'react/index.js' : 'react/jsx-runtime.js'), external: true }));
    b.onResolve({ filter: /^react-dom$/ }, () => ({ path: 'file://' + modules + 'react-dom/index.js', external: true }));
  } }] });
  return (await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64')))[name];
}
const MassReadingDetails = await component('MassReadingDetails'), FieldMassTotals = await component('FieldMassTotals');
const source = () => ({ id: 'visit-local', items: [{ name: '銅A', weights: [10], readingIds: ['original-copper'] }] });
const allocate = visit => applyDemoMassEntry(visit, { sourceReadingId: 'original-copper', entryId: 'entry-brass', eventId: 'event-brass', kind: 'recoverable', amountRaw: '0.5', targetReadingId: 'derived-brass', targetName: '真鍮A（付物無）', expectedSnapshot: demoMassSnapshot(visit) });
const render = (Component, props) => renderToStaticMarkup(React.createElement(Component, props));

test('material actions are explicit and never execute during rendering', () => {
  let calls = 0;
  const html = render(MassReadingDetails, { visit: source(), readingId: 'original-copper', open() { calls++; } });
  assert.equal(calls, 0); assert.ok(html.includes('ゴミ控除を追加')); assert.ok(html.includes('材料を分ける'));
  assert.ok(!html.includes('0.0'));
});
test('a derived child exposes its own link without displaying private IDs or a second measured row', () => {
  const html = render(MassReadingDetails, { visit: allocate(source()), readingId: 'original-copper', open() {} });
  assert.match(html, /data-derived-reading-id="derived-brass" data-derived-measured="false"/);
  assert.ok(html.includes('真鍮A')); assert.ok(html.includes('9.5')); assert.ok(html.includes('10'));
  assert.ok(!html.replace(/data-[\w-]+="[^"]*"/g, '').includes('derived-brass'));
  assert.equal((html.match(/data-allocation-entry=/g) || []).length, 1);
});
test('read-only material remains visible but all entry modification controls are disabled', () => {
  const html = render(MassReadingDetails, { visit: allocate(source()), readingId: 'original-copper', open() {}, readOnly: true });
  assert.ok(html.includes('9.5')); assert.ok(!html.includes('ゴミ控除を追加'));
  assert.match(html, /button type="button" disabled=""/);
});
test('header identifies gross, deduction and net separately, including a real fifteen-reading aggregate', () => {
  const visit = { items: Array.from({ length: 15 }, (_, i) => ({ name: '銅A', weights: [100 + (i + 1) / 10], deductions: [i === 14 ? 0.5 : 0] })) };
  const html = render(FieldMassTotals, { visit });
  assert.match(html, /data-weight-kind="gross"[^>]*>1,512\.0/);
  assert.match(html, /data-weight-kind="deduction">0.5/);
  assert.match(html, /data-weight-kind="net">1,511\.5/);
});
test('counted goods remain separate and do not gain a kilogram net', () => {
  const html = render(FieldMassTotals, { visit: { items: [{ name: 'タイヤ小（12-13インチ）', weights: [3] }] } });
  assert.ok(html.includes('本')); assert.ok(!html.includes('data-weight-kind="net"')); assert.ok(!html.includes('kg'));
});
