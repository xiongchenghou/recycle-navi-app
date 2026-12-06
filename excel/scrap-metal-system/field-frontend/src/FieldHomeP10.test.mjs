import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';

const modules = new URL('../node_modules/', import.meta.url).pathname;
// SSR has no browser preference store; avoid Node's experimental getter.
const storageDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
Object.defineProperty(globalThis, 'localStorage', { value: undefined, configurable: true });
after(() => { if (storageDescriptor) Object.defineProperty(globalThis, 'localStorage', storageDescriptor); else delete globalThis.localStorage; });
async function component(file) {
  const entry = file === './TouchScreens.jsx' ? { stdin: { contents: "export { TouchField } from './TouchScreens.jsx'; export { BubbleSizeProvider } from './BubbleSize.jsx';", resolveDir: new URL('.', import.meta.url).pathname } } : { entryPoints: [new URL(file, import.meta.url).pathname] };
  const result = await build({ ...entry, bundle: true, write: false, format: 'esm', jsx: 'automatic', loader: { '.css': 'empty' }, plugins: [{ name: 'shared-react', setup(b) {
    b.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, a => ({ path: 'file://' + modules + (a.path === 'react' ? 'react/index.js' : 'react/jsx-runtime.js'), external: true }));
    b.onResolve({ filter: /^react-dom$/ }, () => ({ path: 'file://' + modules + 'react-dom/index.js', external: true }));
  } }] });
  return await import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
}
const { TouchField, BubbleSizeProvider } = await component('./TouchScreens.jsx');
const { VehicleEntry } = await component('./VehicleEntry.jsx');
const visit = (id, status = '現場作業中', extra = {}) => ({ id, callDate: '2026-10-04', callNumber: 1, plate: { region: '', kind: '', kana: '', number: '0' }, items: [], status, ...extra });
function home(bubbles, recovery) {
  return renderToStaticMarkup(React.createElement(BubbleSizeProvider, null, React.createElement(TouchField, { bubbles, active: bubbles[0] || visit('empty'), activeId: bubbles[0]?.id || '', recovery, item: '', weight: '', select() {}, create() {}, canRemoveBubble() { return false; } })));
}
function plate(initialField, number) {
  return renderToStaticMarkup(React.createElement(VehicleEntry, { initialField, initialPlate: { region: '', kind: '', kana: '', number }, isNew: initialField === 'number', bubbles: [visit('original')], activeId: 'original', close() {}, save() {} }));
}

// These are real component render contracts, not pointer/React scheduling tests.
test('field home has one queue while retaining working and waiting visits', () => {
  const html = home([visit('one'), visit('two', '内場待ち')]);
  assert.equal((html.match(/data-drop-zone=/g) || []).length, 1);
  assert.ok(/class="c-zone-count c-num">2</.test(html));
});
test('archived and completed visits do not inflate the active home count', () => {
  const source = [visit('one'), visit('two', '内場待ち'), visit('three', '要修正'), visit('archived', '現場作業中', { archived: true }), visit('done', '現場完了')];
  const before = JSON.stringify(source);
  assert.ok(/class="c-zone-count c-num">3</.test(home(source)));
  assert.equal(JSON.stringify(source), before);
});
test('missing recovery callback stays visibly disabled rather than offering fake restore', () => {
  const html = home([visit('one')], { count: 2, enabled: false });
  assert.ok(/class="c-p10-recover" disabled=""/.test(html));
  assert.ok(/class="c-p10-recovery-note"/.test(html));
});
test('an empty field queue still exposes intake without creating a visit', () => {
  const html = home([]);
  assert.ok(/class="c-zone-count c-num">0</.test(html));
  assert.ok(html.includes('新しい来場'));
  assert.ok(!html.includes('data-visit-id='));
});
test('new number intake exposes all original plate choices and retains zero', () => {
  const html = plate('number', '0');
  for (const [key, count] of [['region', 11], ['kind', 15], ['kana', 42]]) assert.equal((html.match(new RegExp('data-plate-choice="' + key + '"', 'g')) || []).length, count);
  assert.ok(/id="visit-number"[^>]*value="0"/.test(html));
});
test('editing supplements shares the original number field without losing picker choices', () => {
  const html = plate('details', '8359');
  assert.ok(/id="visit-number"[^>]*value="8359"/.test(html));
  assert.equal((html.match(/data-plate-choice=/g) || []).length, 68);
});
