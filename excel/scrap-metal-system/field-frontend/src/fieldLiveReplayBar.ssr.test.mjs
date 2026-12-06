import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
const runtime=new URL('../node_modules/',import.meta.url).pathname;
const built=await build({entryPoints:[new URL('./FieldLiveCompact.jsx',import.meta.url).pathname],bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'react-runtime',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:'file://'+runtime+(a.path==='react'?'react/index.js':'react/jsx-runtime.js'),external:true}));}}]});
const {FieldLiveCompact}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const base={identity:{workId:'work-A',callNumber:3,callDate:'2026-10-05',plate:{number:'12-34'}},reading:{status:'ready',lineId:null,readingId:null,canEdit:false,canRecord:false,draft:{itemId:'',weight:'',unitCode:'',deductionWeight:''}},
 capabilities:{},catalog:{status:'idle',items:[],complete:false},page:'detail',rows:[],actions:{status:{}}};
const draw=(notice,locale='ja',extra={})=>renderToStaticMarkup(React.createElement(FieldLiveCompact,{...base,locale,notice,...extra}));

import {liveCopy} from './FieldLiveCopy.mjs';
const run=()=>{};
const unknown=(replay,extra={})=>({kind:'readingUnknown',tone:'warning',action:'queryReading',abandon:'abandonReading',...(replay?{replay:'replayReading'}:{}),scope:{},...extra});
const acts=(replay,abandon=false)=>({status:{queryReading:{enabled:true,run},replayReading:{enabled:replay,run},abandonReading:{enabled:abandon,run}}});
const bar=(notice,actions,locale='ja')=>renderToStaticMarkup(React.createElement(FieldLiveCompact,{...base,locale,notice,actions}));

test('when the resend is offered it is the one primary button, first; 結果を確認 becomes secondary; give-up stays last',()=>{
 const html=bar(unknown(true),acts(true,true));
 const replay=html.indexOf('data-replay="replayReading"'),query=html.indexOf('data-query="queryReading"'),abandon=html.indexOf('data-abandon');
 assert.ok(replay>0&&query>replay&&abandon>query,`order resend → check → give up (${replay},${query},${abandon})`);
 assert.match(html,/<button[^>]*data-variant="primary"[^>]*data-replay="replayReading"|<button[^>]*data-replay="replayReading"[^>]*data-variant="primary"/);
 assert.match(html,/<button[^>]*data-query="queryReading"[^>]*data-variant="secondary"|<button[^>]*data-variant="secondary"[^>]*data-query="queryReading"/);
 const alone=bar(unknown(false),acts(false));
 assert.match(alone,/<button[^>]*data-query="queryReading"[^>]*data-variant="primary"|<button[^>]*data-variant="primary"[^>]*data-query="queryReading"/);
});
test('with the resend offered the text tells staff to resend, and that it cannot be recorded twice',()=>{
 const html=bar(unknown(true),acts(true));
 assert.ok(html.includes('確認しても、届いたかどうか分かりませんでした。［同じ内容で送り直す］を押してください。'));
 assert.ok(html.includes('同じ内容なので、二重にはなりません。'));
 assert.ok(!html.includes('［結果を確認］を押してください'));
 const before=bar(unknown(false),acts(false));
 assert.ok(!before.includes('二重にはなりません'),'the no-duplicate sentence only in the resend case');
 const create=bar({kind:'createUnknown',tone:'warning',action:'queryCreate',replay:'replayCreate',scope:{}},{status:{queryCreate:{enabled:true,run},replayCreate:{enabled:true,run}}});
 assert.ok(create.includes('［同じ内容で送り直す］'));
});
test('both resend buttons have one name in every language; removal and en/vi wording follow D',()=>{
 const names={ja:'同じ内容で送り直す',zh:'按原内容重新发送',en:'Resend the same content',vi:'Gửi lại y như cũ'};
 for(const [l,n] of Object.entries(names)){assert.equal(liveCopy[l].replayReading,n);assert.equal(liveCopy[l].replayCreate,n);
  assert.ok(liveCopy[l].readingUnknownReplay&&liveCopy[l].createUnknownReplay&&liveCopy[l].replayNoDuplicate,l);}
 assert.ok(liveCopy.ja.removalUnknown.includes('削除をもう一度押さず'));
 assert.ok(liveCopy.en.readingUnknown.includes('[Check result]')&&liveCopy.vi.createUnknown.includes('[Kiểm tra kết quả]'));
 assert.ok(liveCopy.ja.abandonHint.endsWith('送り直しても分からないときだけ、放棄してください。'));
});
