import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
const modules=new URL('../node_modules/',import.meta.url).pathname;
const built=await build({entryPoints:[new URL('./TouchScreens.jsx',import.meta.url).pathname],bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'existing-react',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:'file://'+modules+(a.path==='react'?'react/index.js':'react/jsx-runtime.js'),external:true}));b.onResolve({filter:/^react-dom$/},()=>({path:'file://'+modules+'react-dom/index.js',external:true}));}}]});
const {FieldDraftList,DetailRow}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
test('pending rows show raw missing fields instead of zero or a fake item; each row targets its exact ID',()=>{
 let calls=0;
 const html=renderToStaticMarkup(React.createElement(FieldDraftList,{drafts:[{id:'a',name:'',weight:'44',deduction:''},{id:'b',name:'鉄くず',weight:'',deduction:''}],open(){calls++;}}));
 assert.ok(html.includes('data-draft-id="a"'));
 assert.ok(html.includes('data-draft-id="b"'));
 assert.ok(html.includes('品目未選択'));assert.ok(html.includes('重量未入力'));
 assert.ok(html.includes('44'));assert.ok(!html.includes('0.0'));assert.equal(calls,0);
});
test('readonly drafts retain exact input without edit affordances',()=>{
 const html=renderToStaticMarkup(React.createElement(FieldDraftList,{drafts:[{id:'a',name:'銅A',weight:'55.',deduction:'2'}],readOnly:true,open(){throw Error('render must not mutate');}}));
 assert.ok(html.includes('55.'));assert.ok(html.includes('2'));
 assert.equal((html.match(/disabled=""/g)||[]).length,2);
});
test('pending rows expose clear item and weight actions without showing internal request IDs',()=>{
 const html=renderToStaticMarkup(React.createElement(FieldDraftList,{drafts:[{id:'d56dbd13-private',name:'鉄くず',weight:'',deduction:''}],open(){},discard(){}}));
 assert.ok(html.includes('data-draft-id="d56dbd13-private"'));
 assert.ok(html.includes('重量を入れる'));
 assert.ok(html.includes('品目を選ぶ'));
 assert.ok(!html.replace(/data-draft-id="[^"]*"/g,'').includes('d56dbd13'));
});
test('each pending row has a visible ordinal and separate cancellation action',()=>{
 const html=renderToStaticMarkup(React.createElement(FieldDraftList,{drafts:[{id:'a',name:'',weight:'44',deduction:''},{id:'b',name:'鉄くず',weight:'',deduction:''}],open(){},discard(){}}));
 assert.match(html,/class="c-row-number"[^>]*>1<\/span>/);
 assert.match(html,/class="c-row-number"[^>]*>2<\/span>/);
 assert.equal((html.match(/class="c-draft-cancel"/g)||[]).length,2);
});
test('recorded field rows show an ordinal while retaining correction and deletion actions',()=>{
 const html=renderToStaticMarkup(React.createElement(DetailRow,{row:{name:'鉄くず',weights:[74]},number:3,variant:'split',open(){},remove(){}}));
 assert.match(html,/class="c-row-number"[^>]*>3<\/span>/);
 assert.ok(html.includes('74.0'));
 assert.ok(html.includes('を修正'));
 assert.ok(html.includes('を削除'));
});
