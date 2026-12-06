import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
const runtime = new URL('../node_modules/', import.meta.url).pathname;
const built = await build({ entryPoints: [new URL('./FieldConnectedHome.jsx', import.meta.url).pathname], bundle: true, write: false, format: 'esm', jsx: 'automatic', loader: { '.css': 'empty' },
  plugins: [{ name: 'react-runtime', setup(b) { b.onResolve({ filter: /^react(?:\/jsx-runtime)?$/ }, a => ({ path: 'file://' + runtime + (a.path === 'react' ? 'react/index.js' : 'react/jsx-runtime.js'), external: true })); } }] });
const { FieldConnectedHome } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));

const item = (n, lifecycle = 'open') => ({ workId: `w${n}`, callDate: '2026-10-05', callNumber: n, plate: { number: '1234', region: '福岡', class: '500', kana: 'あ' }, lifecycle, epoch: 1, seq: 0, vehicleHint: null });
const controller = state => ({ getSnapshot: () => state, subscribe: () => () => {}, loadFirst() {}, loadMore() {} });
const draw = (state, props = {}) => renderToStaticMarkup(React.createElement(FieldConnectedHome, { controller: controller(state), locale: 'ja', onOpenWork() {}, onCreate() {}, ...props }));

test('the connected home is the approved car board: one car per open work, final works hidden, no list/open buttons', () => {
  const html = draw({ status: 'ready', complete: true, error: null, items: [item(1), item(2, 'reviewing'), item(3, 'final')] });
  assert.ok(html.includes('data-home-t4'));
  assert.ok(html.includes('data-field-home="true"'));
  assert.deepEqual([...html.matchAll(/data-visit-id="([^"]+)"/g)].map(m => m[1]), ['w1', 'w2'], 'open and office-held works are cars; the final one is not');
  assert.ok(!html.includes('作業一覧を取得') && !html.includes('作業を表示'));
});
test('a failed read says so in staff wording and offers one retry tap; nothing is retried silently', () => {
  const html = draw({ status: 'error', complete: false, error: { code: 'FIELD_WORK_LIST_FAILED' }, items: [] });
  assert.ok(html.includes('作業一覧を取得できません。'));
  assert.ok(html.includes('data-home-retry="true"'));
  assert.ok(!draw({ status: 'ready', complete: true, error: null, items: [] }).includes('data-home-retry'));
});
test('the cars show no delete cross without a native deletion controller and no cancelled-visits recovery chip', () => {
  const html = draw({ status: 'ready', complete: true, error: null, items: [item(1)] });
  assert.ok(!html.includes('data-visit-remove'));
  assert.ok(!html.includes('c-p10-recover'));
});
test('the wording follows the connection language', () => {
  const html = draw({ status: 'error', complete: false, error: { code: 'x' }, items: [] }, { locale: 'zh' });
  assert.ok(html.includes('无法取得作业列表。'));
});
test('the home always says which shift this terminal records into: テスト (orange) or 営業 (blue); nothing before it is known', () => {
  const ready = { status: 'ready', complete: true, error: null, items: [item(1)] };
  const test_ = draw(ready, { shiftMode: 'TEST' }), live = draw(ready, { shiftMode: 'LIVE' }), none = draw(ready);
  assert.ok(test_.includes('data-shift-mode="TEST"') && test_.includes('>テスト用<') && !test_.includes('>営業用<'));
  assert.ok(live.includes('data-shift-mode="LIVE"') && live.includes('>営業用<') && !live.includes('>テスト用<'));
  assert.ok(!none.includes('data-shift-mode'));
  assert.ok(draw({ status: 'ready', complete: true, error: null, items: [] }, { shiftMode: 'TEST' }).includes('data-shift-mode="TEST"'));
});

test('unconfirmed card evidence exposes a four-language retry outlet without reading during render',()=>{
 const list={status:'ready',complete:true,error:null,items:[item(1)]};
 const cards={getSnapshot:()=>({byWork:{w1:{status:'error'}}}),subscribe:()=>()=>{},load(){throw Error('render must not read');},retry(){}};
 // Car placement depends on measured canvas geometry, so card labels/open targets are checked in the browser test.
 for(const [locale,word] of Object.entries({ja:'一部の作業の状態を確認できません',zh:'无法确认部分作业的状态',en:'Some work statuses could not be confirmed',vi:'Chưa xác nhận được trạng thái một số công việc'})){
  const html=draw(list,{controller:{...controller(list),getCardStatusController:()=>cards},locale,onSendWork(){}});
  assert.ok(html.includes(word));assert.ok(html.includes('data-home-status-retry="true"'));assert.ok(!html.includes('data-send-visit='));
 }
});
test('🔴 通信が切れたら新しい車は作らない（大王 10-19：その車は内場が伝票を作る）', () => {
  const ready = { status: 'ready', complete: true, error: null, items: [item(1)] };
  const on = draw(ready);
  assert.ok(!/data-home-new="true"[^>]*disabled/.test(on) && !/disabled=""[^>]*data-home-new/.test(on), '対照: つながっていれば押せる');
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: false }, configurable: true });
  try {
    const off = draw(ready), zh = draw(ready, { locale: 'zh' });
    assert.match(off, /data-home-new="true"[^>]*disabled=""|disabled=""[^>]*data-home-new="true"/);
    assert.ok(off.includes('通信が切れています。新しい車は内場で伝票を作ります（口頭で伝えてください）'));
    assert.ok(zh.includes('网络断了。新来的车由内场开单（请口头告诉内场）'));
  } finally {
    if (saved) Object.defineProperty(globalThis, 'navigator', saved); else delete globalThis.navigator;
  }
});
