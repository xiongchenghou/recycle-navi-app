import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
const runtime = new URL('../node_modules/', import.meta.url).pathname;
const built = await build({ entryPoints: [new URL('./FieldArrivalEntry.jsx', import.meta.url).pathname], bundle: true, write: false, format: 'esm', jsx: 'automatic', loader: { '.css': 'empty' },
  plugins: [{ name: 'react-runtime', setup(b) { b.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, a => ({ path: 'file://' + runtime + (a.path === 'react' ? 'react/index.js' : 'react/jsx-runtime.js'), external: true })); } }] });
const { FieldArrivalEntry } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
// Compare the rendered choices against the PC source, not a copied FIELD list.
// PC fallback rankings change independently (for example, 200 is no longer common).
const pcBuilt = await build({ entryPoints: [new URL('../../frontend/src/utils/plateSearch.ts', import.meta.url).pathname], bundle: true, write: false, format: 'esm' });
const { rankPlateSuggestions } = await import('data:text/javascript;base64,' + Buffer.from(pcBuilt.outputFiles[0].text).toString('base64'));
const renderedClasses = html => [...html.matchAll(/<button\b[^>]*data-plate-choice="kind"[^>]*>([^<]*)<\/button>/g)].map(match => match[1]);
const draw = (over = {}, props = {}) => {
  const state = { status: 'idle', plate: '', plateParts: { region: '', kind: '', kana: '' }, error: '', view: null, workId: null, ...over };
  return renderToStaticMarkup(React.createElement(FieldArrivalEntry, {
    controller: { getSnapshot: () => state, subscribe: () => () => {}, setPlate() {}, setPlateParts() {}, create() {} }, locale: 'ja', onBack() {}, ...props,
  }));
};

test('T4 plate create has four independently sized panels, without the old nested scrolling board', () => {
  const html = draw();
  for (const part of ['number', 'region', 'kind', 'kana']) assert.ok(html.includes(`data-arrival-panel="${part}"`), part);
  assert.ok(!html.includes('c-arrival-plate-scroll'));
  assert.ok(!html.includes('c-plate-quick-dialog'));
});
test('T4 displays the missing plate parts explicitly and the fixed 25 class numbers in ascending order (v19, 大王 2026-10-11)', () => {
  const html = draw();
  assert.ok(html.includes('地域 未入力'));
  assert.ok(html.includes('分類 未入力'));
  assert.ok(html.includes('かな未入力'));
  const fixed = ['100','130','300','301','302','330','400','401','403','405','430','431','432','433','480','481','483','484','502','503','530','580','581','583','584'];
  assert.deepEqual(renderedClasses(html), fixed, 'the 25 numbers, ascending, 302 included');
  assert.deepEqual([...renderedClasses(html)].sort((a, b) => Number(a) - Number(b)), renderedClasses(html));
  assert.ok(html.includes('あ行') && html.includes('わ行'));
});
test('T4 first class character only permits digits; a full class disables every key but ⌫', () => {
  const tag = (html, key) => html.match(new RegExp(`<button[^>]*data-class-key="${key}"[^>]*>`))[0];
  // The keypad starts on digits; 英字 (letters) needs a first digit and an unfilled number.
  assert.match(tag(draw(), 'E'), /disabled/);
  assert.doesNotMatch(tag(draw({ plateParts: { region: '', kind: '3', kana: '' } }), 'E'), /disabled/);
  assert.equal((draw().match(/data-class-key="A"/g) || []).length, 0, 'letters stay out of the way until 英字 is pressed');
  const full = draw({ plateParts: { region: '', kind: '30A', kana: '' } });
  assert.match(tag(full, '7'), /disabled/); assert.match(tag(full, 'E'), /disabled/); assert.doesNotMatch(tag(full, 'B'), /disabled/);
});
test('T4 region choices use qualified suggestions when passed, not a separate FIELD common list', () => {
  const plateSuggestions = { regions: ['富士山', '相模', '富士山'], classes: ['3AA', '300', '3AA'] };
  const html = draw({}, { plateSuggestions });
  const regions = [...html.matchAll(/<button\b[^>]*data-plate-choice="region"[^>]*>([^<]*)<\/button>/g)].map(m => m[1]);
  assert.deepEqual(regions, rankPlateSuggestions(plateSuggestions, { classes: 18, regions: 20 }).regions);
  assert.equal((html.match(/>富士山<\/button>/g) || []).length, 1);
  assert.ok(!html.includes('>3AA</button>'), 'class numbers are the fixed 25, not a ranking');
});
test('T4 clears and all-regions controls are translated in each interface language', () => {
  // The draft's own wording tables (T4Words.mjs).
  for (const [locale, clear, search] of [['ja', 'クリア', '地域名で検索…'], ['zh', '清除', '按地域名搜索…'], ['en', 'Clear', 'Search region…'], ['vi', 'Xóa', 'Tìm khu vực…']]) {
    const html = draw({}, { locale });
    assert.ok(html.includes(clear), locale); assert.ok(html.includes(search), locale);
    assert.ok(!html.includes('補足は後から変更できます'));
  }
});
test('v18 plate preview replaces the second number box and includes the lower return / create subtitle', () => {
  const html = draw({ plate: '1234', plateParts: { region: '品川', kind: '300', kana: 'さ' } });
  assert.match(html, /id="arrival-number" type="hidden"/);
  assert.ok(html.includes('data-return-arrivals="true"'));
  assert.ok(html.includes('<small>来場一覧に車が出ます</small>'));
  assert.ok(html.includes('車番・車牌ともに入力済み'));
  assert.match(html, /<div class="t4-b" id="t4-pvB"[^>]*><span class="t4-k">さ<\/span>1234<\/div>/);
  assert.ok(!html.includes('12-34'));
  assert.match(html, /data-class-key="1"/);
  assert.ok(html.indexOf('data-class-key="1"') < html.indexOf('data-class-key="7"'));
});
test('v18 lower return and create remain guarded during the original unknown create; subtitle is four-language', () => {
  for (const [locale, hint] of [['ja', '来場一覧に車が出ます'], ['zh', '车会出现在来场一览'], ['en', 'Shows up in Arrivals'], ['vi', 'Xe sẽ hiện trong danh sách']]) {
    const html = draw({ plate: '1234', status: 'create-unknown', pending: { requestId: 'original-key' } }, { locale });
    assert.match(html.match(/<button[^>]*data-return-arrivals="true"[^>]*>/)[0], /disabled/);
    assert.match(html.match(/<button[^>]*data-arrival-open="true"[^>]*>/)[0], /disabled/);
    assert.ok(html.includes(`<small>${hint}</small>`), locale);
  }
});
// 外場通信不良＝内場が全単を受け持つ（10-19）: while the connection is gone the new-car page cannot make a car or change a plate.
// The keys, the plate choices and 来場を作る are disabled and the hint says to tell the office in person; going back stays open.
test('offline: create page freezes every key and 来場を作る, says so in four languages, and keeps the way back', () => {
  const tag = (html, attr) => html.match(new RegExp(`<button[^>]*${attr}[^>]*>`))[0];
  const ready = { plate: '1234', plateParts: { region: '品川', kind: '300', kana: 'さ' } };
  const online = draw(ready);
  assert.doesNotMatch(tag(online, 'data-arrival-open="true"'), /disabled/, '対照: online the full plate can make a car');
  assert.doesNotMatch(tag(online, 'data-number-key="7"'), /disabled/);
  assert.ok(!online.includes('data-arrival-offline'));
  for (const [locale, copy] of [['ja', '通信が切れています。新しい車は内場で伝票を作ります（口頭で伝えてください）'], ['zh', '网络断了。新来的车由内场开单（请口头告诉内场）'],
    ['en', 'Connection lost. The office makes the slip for new cars (tell them in person)'], ['vi', 'Mất kết nối. Văn phòng sẽ lập phiếu cho xe mới (hãy báo trực tiếp)']]) {
    const html = draw(ready, { locale, offline: true });
    assert.match(tag(html, 'data-arrival-open="true"'), /disabled/, locale);
    for (const key of ['7', '0', 'C', 'B', 'Z']) assert.match(tag(html, `data-number-key="${key}"`), /disabled/, `${locale} ${key}`);
    assert.match(tag(html, 'data-class-key="1"'), /disabled/);
    assert.match(tag(html, 'data-arrival-clear="kana"'), /disabled/);
    assert.match(html, new RegExp(`data-arrival-offline="true"[^>]*>${copy.replace(/[()（）.]/g, '\\$&')}`), locale);
    assert.match(html, /id="t4-plateHint" role="status"/);
    assert.doesNotMatch(tag(html, 'data-return-arrivals="true"'), /disabled/, 'going back is not a write');
    assert.doesNotMatch(tag(html, 'data-back-home="true"'), /disabled/);
  }
});
test('offline: plate correction cannot save (明細へ戻る disabled) but can leave', () => {
  const amend = { number: '1234', save() {}, onHome() {}, onDetail() {}, plateOk: true, detailOk: true };
  const state = { plate: '1234', plateParts: { region: '品川', kind: '300', kana: 'さ' } };
  assert.doesNotMatch(draw(state, { amend }).match(/<button[^>]*data-amend-save="true"[^>]*>/)[0], /disabled/, '対照');
  const html = draw(state, { amend, offline: true });
  assert.match(html.match(/<button[^>]*data-amend-save="true"[^>]*>/)[0], /disabled/);
  assert.doesNotMatch(html.match(/<button[^>]*data-return-arrivals="true"[^>]*>/)[0], /disabled/);
  assert.ok(html.includes('data-arrival-offline="true"'));
});
