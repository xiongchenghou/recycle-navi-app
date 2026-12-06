import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import { translate } from './i18n.mjs';
import { messages } from './messages.mjs';
const modules = new URL('../node_modules/', import.meta.url).pathname;
const built = await build({ entryPoints:[new URL('./ReadingEditor.jsx', import.meta.url).pathname], bundle:true, write:false, format:'esm', jsx:'automatic', loader:{'.css':'empty'}, plugins:[{name:'existing-react',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:'file://'+modules+(a.path==='react'?'react/index.js':'react/jsx-runtime.js'),external:true}));b.onResolve({filter:/^react-dom$/},()=>({path:'file://'+modules+'react-dom/index.js',external:true}));}}] });
const { ReadingEditor } = await import('data:text/javascript;base64,' + Buffer.from(built.outputFiles[0].text).toString('base64'));
const render = (edit, props={}) => renderToStaticMarkup(React.createElement(ReadingEditor,{design:'b',visit:{callNumber:1,callDate:'2026-10-04',plate:{number:'8359'},items:[{name:'銅A',weights:[55,12],deductions:[2,1]}]}, edit:{sourceName:'銅A',index:0,originalWeight:55,...edit}, save(){},close(){},...props}));
test('B deduction entry opens the original reading and deduction target directly',()=>{
  const html=render({target:'deduction'});
  assert.match(html,/value="2"/); assert.ok(html.includes('粉塵・ゴミの控除'));
  assert.ok(html.includes('55.0')); assert.ok(!html.includes('value="55"'));
});
test('B item target opens the catalog without a duplicate intermediate correction step',()=>{
  const html=render({choose:true}); assert.ok(html.includes('正しい品目を選ぶ')); assert.ok(html.includes('鉄くず'));
  assert.ok(!html.includes('id="corrected-weight"'));
});
test('cancel is in the right toolbar and readonly saving stays disabled',()=>{
  const html=render({}, {readOnlyReason:'内場対応中です。外場は閲覧のみです。'});
  assert.ok(html.indexOf('c-navbar-right')<html.indexOf('b-editor-cancel'));
  assert.ok(html.includes('tabindex="-1"')); assert.match(html,/disabled=""[^>]*>.*修正を保存/s);
});
test('all new B interface labels have the three non-Japanese field translations',()=>{
  const keys=['重量を入力','実称を修正','控除を入力','入力なし','品目を追加','重量から入力','数量','計量を選ぶ','実称合計','数量を入力'];
  for (const locale of ['zh','en','vi']) for (const key of keys) {
    assert.ok(messages[key]?.[locale],`${locale}: ${key}`);
    assert.equal(translate(key,locale),messages[key][locale]);
  }
});
