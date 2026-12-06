import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { applyDemoMassEntry, demoMassSnapshot } from './demoMassAllocation.mjs';
const modules = new URL('../node_modules/', import.meta.url).pathname;
const compiled = await build({ entryPoints: [new URL('./MassAllocationEditor.jsx', import.meta.url).pathname], bundle: true, write: false, format: 'esm', jsx: 'automatic', loader: { '.css': 'empty' }, plugins: [{ name: 'shared-react', setup(b) {
  b.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, a => ({ path: 'file://' + modules + (a.path === 'react' ? 'react/index.js' : 'react/jsx-runtime.js'), external: true }));
  b.onResolve({ filter: /^react-dom$/ }, () => ({ path: 'file://' + modules + 'react-dom/index.js', external: true }));
} }] });
const { MassAllocationEditor } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const source = { id: 'test-visit', callNumber: 1, callDate: '2026-10-04', plate: { number: '4' }, items: [{ name: '銅A', weights: [10], readingIds: ['source-reading'] }] };
const render = (visit = source, props = {}) => renderToStaticMarkup(React.createElement(MassAllocationEditor, { visit, edit: { sourceReadingId: 'source-reading', kind: 'recoverable' }, save() {}, close() {}, ...props }));

test('material allocation is distinct from garbage and does not prefill a fake amount', () => {
  const html = render();
  assert.ok(html.includes('原実称')); assert.ok(html.includes('材料を分ける'));
  assert.ok(html.includes('分出先の品目を選ぶ')); assert.ok(html.includes('value=""'));
  assert.match(html, /disabled=""[^>]*>この割り当てを記録/);
  assert.ok(!html.includes('source-reading'));
});
test('an existing allocation opens its own amount and fixed original target', () => {
  const visit = applyDemoMassEntry(source, { sourceReadingId: 'source-reading', eventId: 'event-1', entryId: 'entry-1', kind: 'recoverable', amountRaw: '0.5', targetName: '真鍮A（付物無）', targetReadingId: 'derived-1', expectedSnapshot: demoMassSnapshot(source) });
  const html = render(visit, { edit: { sourceReadingId: 'source-reading', entryId: 'entry-1' } });
  assert.ok(html.includes('value="0.5"')); assert.ok(html.includes('真鍮A（付物無）'));
  assert.ok(html.includes('この割り当てを修正'));
});
test('readonly source remains visible but the new allocation cannot be committed', () => {
  const html = render(source, { readOnlyReason: '閲覧のみ' });
  assert.ok(html.includes('閲覧のみ')); assert.ok(html.includes('原実称'));
  assert.match(html, /disabled=""[^>]*>この割り当てを記録/);
  assert.ok(html.indexOf('c-navbar-right') < html.indexOf('b-editor-cancel'));
});
