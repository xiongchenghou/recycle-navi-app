import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
const modules=new URL('../node_modules/',import.meta.url).pathname;
const built=await build({stdin:{contents:"export {FieldWorkflowHeader} from './FieldWorkflowHeader.jsx';export {FieldStartChoice} from './FieldStartChoice.jsx';",resolveDir:new URL('.',import.meta.url).pathname},bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'existing-react',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:'file://'+modules+(a.path==='react'?'react/index.js':'react/jsx-runtime.js'),external:true}));b.onResolve({filter:/^react-dom$/},()=>({path:'file://'+modules+'react-dom/index.js',external:true}));}}]});
const {FieldWorkflowHeader,FieldStartChoice}=await (async()=>{try{return await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));}catch(error){throw new Error(`SSR module load failed: ${error.message}`);}})();
const visit={id:'own-visit',callNumber:7,callDate:'2026-10-04',plate:{number:'88'},status:'現場作業中',feature:'白いトラック・入口側'};
test('compact toolbar keeps original arrival/date and plate, not sketch fixture values',()=>{
 const html=renderToStaticMarkup(React.createElement(FieldWorkflowHeader,{visit,back:{label:'作業一覧へ戻る',onClick(){}}}));
 assert.ok(html.includes('2026-10-04'));assert.ok(html.includes('・・88'));
 assert.ok(!html.includes('83-59'));assert.ok(!html.includes('c-identity'));
 assert.ok(html.includes('操作メニュー'));assert.ok(html.includes('白いトラック・入口側'));
});
test('secondary operations remain available behind the menu without running during render',()=>{
 let calls=0;const action=()=>calls++;
 const html=renderToStaticMarkup(React.createElement(FieldWorkflowHeader,{visit,back:{label:'戻る',onClick:action},newArrival:action,history:action,cancel:action,settings:action,cancelDisabled:true}));
 assert.equal(calls,0);assert.ok(html.includes('計量・修正履歴'));assert.ok(html.includes('新しい来場'));assert.ok(html.includes('メニューを開く'));
 assert.match(html,/<button type="button" disabled="">取り消し/);
 assert.ok(!html.includes('内場へ送る'));
});
test('first-name and first-weight choices retain both routes without creating business records',()=>{
 let calls=0;const html=renderToStaticMarkup(React.createElement(FieldStartChoice,{choose(){calls++;}}));
 assert.equal(calls,0);assert.equal((html.match(/<button/g)||[]).length,2);
 assert.ok(html.includes('品目から入力'));assert.ok(html.includes('重量から入力'));
});
test('readonly entrance blocks both new input choices',()=>{
 const html=renderToStaticMarkup(React.createElement(FieldStartChoice,{readOnly:true,choose(){throw new Error('must not run');}}));
 assert.equal((html.match(/disabled=""/g)||[]).length,2);
});
