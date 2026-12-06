import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
const runtime=new URL('../node_modules/',import.meta.url).pathname;
const built=await build({entryPoints:[new URL('./FieldLiveCompact.jsx',import.meta.url).pathname],bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'react-runtime',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:'file://'+runtime+(a.path==='react'?'react/index.js':'react/jsx-runtime.js'),external:true}));}}]});
const {FieldLiveCompact}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
import {liveNotice} from './fieldLivePresentation.mjs';
const base={identity:{workId:'work-A',callNumber:3,callDate:'2026-10-05',plate:{number:'12-34'}},reading:{status:'ready',lineId:null,readingId:null,canEdit:false,canRecord:false,draft:{itemId:'',weight:'',unitCode:'',deductionWeight:''}},
 capabilities:{},catalog:{status:'idle',items:[],complete:false},page:'detail',rows:[],actions:{status:{}}};
const draw=(notice,locale='ja',extra={})=>renderToStaticMarkup(React.createElement(FieldLiveCompact,{...base,locale,notice,...extra}));
const standing=['記録は正式単の採用・PCへの取込み完了を意味しません','小秤の原入力。正式単への採用・精算とは別です','記録済み修正は接続待ち','続きの入力は接続待ち','車牌の後補入力は接続待ち'];

test('nothing standing is shown while all is well: no explanations, no boundary notes, no "not connected yet" gaps',()=>{
 for(const kind of ['ready','draftDurable']){
  const html=draw({kind,tone:'neutral',action:null});
  for(const text of standing)assert.ok(!html.includes(text),`${kind}: ${text}`);
  assert.ok(!html.includes('class="live-state"'),`${kind}: no status bar`);
 }
 assert.ok(!draw({kind:'ready',tone:'neutral',action:null},'ja',{page:'plate'}).includes('車牌の後補入力は接続待ち'));
});
test('a status bar appears only for something abnormal or unsaved, in staff wording',()=>{
 const unsaved=draw({kind:'draft',tone:'neutral',action:null});
 assert.ok(unsaved.includes('入力中の内容はこの画面にだけあります。更新したり閉じたりすると消えます。'));
 const unknown=draw({kind:'readingUnknown',tone:'warning',action:'queryReading',scope:{}},'ja',{actions:{status:{queryReading:{enabled:true,run(){}}}}});
 assert.ok(unknown.includes('この計量が届いたか、まだ確認できていません。'));assert.ok(unknown.includes('結果を確認'));
 assert.ok(draw({kind:'qualification',tone:'warning',action:null}).includes('この端末の接続を確認できません。'));
 assert.ok(draw({kind:'pending',tone:'neutral',action:null}).includes('確認しています…'));
});
test('the title bar carries a small connection mark that turns yellow or red only when something is wrong',()=>{
 assert.match(draw({kind:'ready',tone:'neutral',action:null}),/data-conn-dot="ok"[^>]*>[^<]*<i[^>]*><\/i>接続中/);
 assert.match(draw({kind:'readingUnknown',tone:'warning',action:'queryReading',scope:{}}),/data-conn-dot="check"/);
 assert.match(draw({kind:'qualification',tone:'warning',action:null}),/data-conn-dot="down"/);
});
test('an entry that is not connected yet is hidden, not shown disabled with an excuse',()=>{
 const rows=[{scope:{workId:'work-A',lineId:'l',readingId:'r'},key:'k',ordinal:1,productId:'p',name:'鉄くず',raw:{itemId:'p',unitCode:'kg',weight:'55.0',deductionWeight:''},
  original:{gross:'55.0',deduction:'2.0',unit:'kg',masterRevision:'m',sourceVersion:1},net:{value:'53.0',unit:'kg'},recorded:true,needsReview:false}];
 const html=draw({kind:'ready',tone:'neutral',action:null},'ja',{rows,rowCapabilities:{k:{correct:false,select:false,remove:false}}});
 assert.ok(!html.includes('修正'),'no 修正 button until correction is wired');
});
