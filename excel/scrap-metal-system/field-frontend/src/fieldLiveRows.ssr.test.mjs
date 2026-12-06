import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
const runtime=new URL('../node_modules/',import.meta.url).pathname;
const built=await build({entryPoints:[new URL('./FieldLiveCompact.jsx',import.meta.url).pathname],bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'react-runtime',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:'file://'+runtime+(a.path==='react'?'react/index.js':'react/jsx-runtime.js'),external:true}));}}]});
const {FieldLiveCompact,FieldSendDialog}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const base={identity:{workId:'work-A',callNumber:3,callDate:'2026-10-05',plate:{number:'12-34'}},reading:{status:'ready',lineId:null,readingId:null,canEdit:false,canRecord:false,draft:{itemId:'',weight:'',unitCode:'',deductionWeight:''}},
 capabilities:{},catalog:{status:'idle',items:[],complete:false},page:'detail',rows:[],actions:{status:{}}};
const draw=(notice,locale='ja',extra={})=>renderToStaticMarkup(React.createElement(FieldLiveCompact,{...base,locale,notice,...extra}));

import {liveCopy} from './FieldLiveCopy.mjs';
const scope=n=>({workId:'work-A',lineId:`l${n}`,readingId:`r${n}`});
const rec=(n,name,gross,deduction,net)=>({scope:scope(n),key:`k${n}`,ordinal:n,productId:`p${n}`,name,recorded:true,needsReview:false,
 raw:{itemId:`p${n}`,unitCode:'kg',weight:gross,deductionWeight:''},original:{gross,deduction,unit:'kg',masterRevision:'m',sourceVersion:1},net:{value:net,unit:'kg'}});
const dra=(n,weight)=>({scope:scope(n),key:`k${n}`,ordinal:n,productId:null,name:'',recorded:false,needsReview:false,raw:{itemId:'',unitCode:'',weight,deductionWeight:'0'}});
const ok={kind:'ready',tone:'neutral',action:null};
const draw2=(rows,extra={})=>renderToStaticMarkup(React.createElement(FieldLiveCompact,{...base,locale:'ja',notice:ok,rows,rowCapabilities:{},...extra}));

test('cards read like the approved detail: 実称 value and unit, a 控除 cell only when above zero, 正味 only with it, no raw debugging text, no ids',()=>{
 const html=draw2([rec(1,'アルミ','12.5','0','12.5'),rec(2,'鉄','13.0','2.0','11.0'),dra(3,'74')]);
 assert.ok(html.includes('アルミ'));assert.ok(html.includes('<strong>12.5</strong>'));
 assert.equal((html.match(/b-fifth-deduct/g)||[]).length,1);assert.ok(html.includes('<b>2.0</b>'));
 assert.ok(html.includes('品目を選ぶ'));
 for(const text of ['原入力','控除 0','workId','lineId','productId','⋯'])assert.ok(!html.includes(text),text);
});
test('a totals line sums the recorded kg rows exactly and is absent when nothing is recorded',()=>{
 const html=draw2([rec(1,'アルミ','12.5','0','12.5'),rec(2,'鉄','13.0','2.0','11.0')]);
 assert.ok(html.includes('data-live-totals="true"'));assert.ok(html.includes('<strong>25.5</strong>'));assert.ok(html.includes('<strong>23.5</strong>'));
 assert.ok(!draw2([dra(1,'74')]).includes('data-live-totals'));
});
test('the table total names recorded weight, never implying the unrecorded draft is included',()=>{
 for(const [locale,label] of Object.entries({ja:'記録済み重量',zh:'已记录重量',en:'Recorded weight',vi:'Khối lượng đã ghi'})){
  const html=draw2([rec(1,'鉄','12.5','0','12.5'),dra(2,'74')],{locale,layout:'table'});
  const total=html.match(/<p class="live-totals"[^>]*>[\s\S]*?<\/p>/)?.[0];
  assert.ok(total?.includes(label),locale);
  assert.ok(total.includes('<strong>12.5</strong>'));
  assert.ok(!total.includes('74'),'draft stays excluded from the recorded total');
  const empty=draw2([dra(2,'74')],{locale,layout:'table'}).match(/<p class="live-totals"[^>]*>[\s\S]*?<\/p>/)?.[0];
  assert.ok(empty.includes(label)&&empty.includes('<strong>0.0</strong>'),locale);
 }
});
test('identifiers appear only when the build asks for them',()=>{
 assert.ok(draw2([rec(1,'鉄','1','0','1')],{showIds:true}).includes('workId'));
});
test('on the detail page the back arrow goes home; elsewhere it returns to the detail',()=>{
 let home=0,nav=[];const actions={status:{},home:()=>home++,navigate:p=>nav.push(p)};
 const tree=React.createElement(FieldLiveCompact,{...base,locale:'ja',notice:ok,actions});
 const html=renderToStaticMarkup(tree);assert.ok(html.includes('data-back-home="true"'));
 assert.ok(!renderToStaticMarkup(React.createElement(FieldLiveCompact,{...base,page:'catalog',locale:'ja',notice:ok,actions})).includes('data-back-home'));
});

test('a correctable recorded row shows 修正; on the weight page a correction sends with 修正を送る and can be dropped with 修正をやめる',()=>{
 const row=rec(1,'鉄','13.0','2.0','11.0');
 const html=draw2([row],{rowCapabilities:{k1:{correct:true}}});assert.ok(html.includes('>修正</button>'));
 assert.ok(!draw2([row],{rowCapabilities:{k1:{correct:false}}}).includes('>修正</button>'),'hidden when not correctable');
 const reading={status:'ready',lineId:'l1',readingId:'r1',canEdit:true,canRecord:true,correcting:true,draft:{itemId:'p1',unitCode:'kg',weight:'15',deductionWeight:'2.0'}};
 const page=draw2([row],{page:'weight',reading,capabilities:{input:true,record:true}});
 assert.ok(page.includes('修正を送る'));assert.ok(page.includes('修正をやめる'));assert.ok(!page.includes('この計量を記録'));
});

const catalogState={status:'ready',complete:true,error:null,items:[{productId:'101',name:'アルミサッシ',categoryId:'C1',category:'アルミ',unitCode:'kg',masterRevision:'m'},{productId:'102',name:'銅線',categoryId:'C2',category:'銅',unitCode:'kg',masterRevision:'m'}]};
test('the catalog page is a quick pick: search box, category chips, big tiles; no standing explanation and no manual "read" button once loaded',()=>{
 const html=draw2([],{page:'catalog',catalog:catalogState,capabilities:{selectProduct:true}});
 assert.ok(html.includes('data-catalog-search="true"'));
 assert.ok(html.includes('アルミサッシ')&&html.includes('銅線'));
 assert.ok(!html.includes('既定扣重は自動適用しません'),'no standing note');
 assert.ok(!html.includes('live-catalog-note'),'a complete, healthy list shows no note row');
});
test('an unloaded or failed catalog says so in one line with its single button',()=>{
 const idle=draw2([],{page:'catalog',catalog:{status:'idle',items:[],complete:false,error:null},capabilities:{selectProduct:true}});
 assert.ok(idle.includes('live-catalog-note'));
 const failed=draw2([],{page:'catalog',catalog:{status:'error',items:[],complete:false,error:{code:'x'}},capabilities:{selectProduct:true}});
 assert.ok(failed.includes('品目の一覧が最新でない可能性があります。前回読み込んだ一覧を表示しています。'));
});

test('the weight page matches the approved touch page: reading number badge, one footer of two record buttons (next is the primary), no mirrored text box',()=>{
 const row=rec(1,'鉄','13.0','2.0','11.0'),cur=dra(2,'74');
 const reading={status:'ready',lineId:'l2',readingId:'r2',canEdit:true,canRecord:true,correcting:false,draft:{itemId:'p1',unitCode:'kg',weight:'74',deductionWeight:'0'}};
 const html=draw2([row,cur],{page:'weight',reading,capabilities:{input:true,record:true,next:true}});
 assert.ok(html.includes('data-reading-number="2"'));assert.ok(html.includes('2 回目'));
 assert.ok(html.includes('記録して次の計量')&&html.includes('記録する'));
 assert.match(html,/<button[^>]*data-record-next="true"[^>]*>|<button[^>]*class="b-record-continue"[^>]*data-record-next/);
 assert.ok(!html.includes('明細へ戻る</button></nav>'),'the footer no longer carries a plain back button (the title bar arrow leaves)');
 const noRecord=draw2([row,cur],{page:'weight',reading:{...reading,canRecord:false},capabilities:{input:true,record:false}});
 assert.match(noRecord,/<button[^>]*data-record-next="true"[^>]*disabled/);
});
test('a correction keeps its own two buttons and never offers "record and next"',()=>{
 const reading={status:'ready',lineId:'l1',readingId:'r1',canEdit:true,canRecord:true,correcting:true,draft:{itemId:'p1',unitCode:'kg',weight:'15',deductionWeight:'2.0'}};
 const html=draw2([rec(1,'鉄','13.0','2.0','11.0')],{page:'weight',reading,capabilities:{input:true,record:true}});
 assert.ok(html.includes('修正を送る')&&html.includes('修正をやめる'));assert.ok(!html.includes('記録して次の計量'));
});

test('the detail page offers 内場へ送信 as the primary action when the work can be sent, and shows the sent badge after',()=>{
 const rows=[rec(1,'鉄','13.0','2.0','11.0')],actions={status:{},sendToOffice(){}};
 const html=draw2(rows,{capabilities:{sendOffice:true},actions});
 assert.match(html,/<button[^>]*data-send-office="true"[^>]*>確定<\/button>/);
 assert.ok(!/data-send-office="true"[^>]*disabled/.test(html));
 assert.match(draw2(rows,{capabilities:{sendOffice:false},actions}),/data-send-office="true"[^>]*disabled/);
 assert.ok(!draw2(rows,{capabilities:{sendOffice:true}}).includes('data-send-office'),'no send button when the connection has no send action');
 assert.ok(!html.includes('data-sent-badge'));
 const sent=draw2(rows,{capabilities:{sendOffice:true},actions,sent:true});
 assert.ok(sent.includes('data-sent-badge="true"')&&sent.includes('内場へ送信済み'));
});
test('the in-page confirmation says what happens in one sentence; with empty rows it says they are not sent; no native dialog',()=>{
 const t=liveCopy.ja,plain=renderToStaticMarkup(React.createElement(FieldSendDialog,{t,empty:false,onConfirm(){},onCancel(){}}));
 assert.ok(plain.includes('内場へ送りますか？')&&plain.includes('内場に送ります。'));
 assert.ok(plain.includes('data-send-confirm="true"')&&plain.includes('data-send-cancel="true"')&&plain.includes('role="alertdialog"'));
 const empty=renderToStaticMarkup(React.createElement(FieldSendDialog,{t,empty:true,onConfirm(){},onCancel(){}}));
 assert.ok(empty.includes('空の行は内場へ送られません')&&empty.includes('このまま送る')&&empty.includes('戻って入力'));
});

test('the weight page shows the item card (name + one tap to change it) below the readout, as in the approved demo; with no item it offers to choose one',()=>{
 const cat={status:'ready',complete:true,error:null,items:[{productId:'p1',name:'アルミサッシ',categoryId:'C1',category:'アルミ',unitCode:'kg',masterRevision:'m'}]};
 const reading={status:'ready',lineId:'l2',readingId:'r2',canEdit:true,canRecord:true,correcting:false,draft:{itemId:'p1',unitCode:'kg',weight:'5',deductionWeight:'0'}};
 const html=draw2([dra(1,'5')],{page:'weight',reading,catalog:cat,capabilities:{input:true,record:true,next:true,selectProduct:true}});
 assert.match(html,/<strong class="live-item-name"[^>]*>アルミサッシ<\/strong>/);
 assert.match(html,/class="c-weight-pick"[^>]*>品目を変える<\/button>/);
 assert.ok(html.indexOf('live-item-name')>html.indexOf('c-entry-value'),'the item card sits below the readout');
 const none=draw2([dra(1,'5')],{page:'weight',reading:{...reading,draft:{...reading.draft,itemId:''}},catalog:cat,capabilities:{input:true,record:true,selectProduct:true}});
 assert.match(none,/class="c-weight-pick"[^>]*>品目を選ぶ<\/button>/);assert.ok(!none.includes('live-item-name'));
});

test('deleting a reading asks in the page: one sentence, a danger button, a way back; never a native dialog',()=>{
 for(const locale of ['ja','zh','en','vi']){
  const html=draw2([rec(1,'鉄','13.0','2.0','11.0')],{locale,removeConfirm:{onConfirm(){},onCancel(){}}});
  assert.ok(html.includes('data-remove-dialog="true"'),locale);assert.ok(html.includes('data-remove-confirm="true"')&&html.includes('data-remove-cancel="true"'),locale);
  assert.ok(html.includes(liveCopy[locale].removeBody),`${locale}: the sentence`);
 }
 assert.ok(!draw2([rec(1,'鉄','13.0','2.0','11.0')]).includes('data-remove-dialog'));
});
