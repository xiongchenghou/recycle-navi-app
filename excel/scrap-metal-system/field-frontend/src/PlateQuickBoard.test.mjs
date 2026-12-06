import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';

const modules = new URL('../node_modules/', import.meta.url).pathname;
const compiled = await build({ entryPoints: [new URL('./PlateQuickBoard.jsx', import.meta.url).pathname], bundle: true, write: false, format: 'esm', jsx: 'automatic', loader: { '.css': 'empty' }, plugins: [{ name: 'shared-react', setup(b) {
  b.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, a => ({ path: 'file://' + modules + (a.path === 'react' ? 'react/index.js' : 'react/jsx-runtime.js'), external: true }));
  b.onResolve({ filter: /^react-dom$/ }, () => ({ path: 'file://' + modules + 'react-dom/index.js', external: true }));
} }] });
const { PlateQuickBoard } = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const render = plate => renderToStaticMarkup(React.createElement(PlateQuickBoard, { plate, setField() {}, openFeature() {} }));

test('V15 supplement board shows all three original choices on one screen', () => {
  const html = render({ number: '4', region: '', kind: '', kana: '' });
  assert.equal((html.match(/data-plate-choice="region"/g) || []).length, 11);
  assert.equal((html.match(/data-plate-choice="kind"/g) || []).length, 15);
  assert.equal((html.match(/data-plate-choice="kana"/g) || []).length, 42);
  assert.ok(html.includes('全国・検索')); assert.ok(html.includes('その他の番号'));
});

test('confirmed values are marked separately without inventing fixture digits', () => {
  const html = render({ number: '0', region: '横浜', kind: '400', kana: 'た' });
  assert.equal((html.match(/aria-pressed="true"/g) || []).length, 3);
  assert.ok(!html.includes('5678')); assert.ok(!html.includes('顧客'));
});

test('blank values remain unselected, with one-vehicle undo unavailable initially', () => {
  const html = render({ number: '88', region: '', kind: '', kana: '' });
  assert.ok(!html.includes('aria-pressed="true"'));
  assert.match(html, /disabled=""[^>]*>一つ戻す/);
  assert.ok(html.includes('車の特徴'));
});
