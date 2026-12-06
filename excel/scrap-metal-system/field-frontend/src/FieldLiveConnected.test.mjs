import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
import {readFileSync} from 'node:fs';
import {projectLiveReadings} from './fieldLivePresentation.mjs';
const runtime=new URL('../node_modules/',import.meta.url).pathname;
const built=await build({entryPoints:[new URL('./FieldConnectionEntry.jsx',import.meta.url).pathname],bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'react-runtime',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:'file://'+runtime+(a.path==='react'?'react/index.js':'react/jsx-runtime.js'),external:true}));}}]});
const {FieldConnectionEntry}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
function fixture(){
 let writes=0;
 const sessionState={status:'paired',error:null,revision:0};
 const raw={status:'ready',lineId:'line-A',readingId:'reading-A',draft:{itemId:'P1',unitCode:'kg',weight:'55.',deductionWeight:'2'},canEdit:true,canRecord:true,pendingCount:0,error:null};
 const work={status:'ready',error:null,workId:'work-A',plate:'0',view:{workId:'work-A',kernel:{result:{state:{lifecycle:'open',lines:{}},summary:{callNumber:7,callDate:'2026-10-04',lifecycle:'open',plate:{number:'0',region:null,class:null,kana:null}}}},fieldState:{fieldPart:{status:'weighing'},sourceStates:[]},readingSources:[]}};
 const session={getSnapshot:()=>sessionState,subscribe:()=>()=>{},pair(){writes++;},leave(){writes++;}};
 const parent={getSnapshot:()=>work,subscribe:()=>()=>{},newWork(){writes++;},refresh(){writes++;}};
 const reading={getSnapshot:()=>raw,subscribe:()=>()=>{},hasPending:()=>raw.pendingCount>0,setInput(){writes++;},queryPending(){writes++;},completeReading(){writes++;}};
 const drafts=[{controller:reading,state:raw,number:1}];
 const catalogState={status:'ready',items:[{productId:'P1',name:'鉄くず',categoryId:'C1',category:'鉄',unitCode:'kg',masterRevision:1}],complete:true,error:null};
 const catalog={getSnapshot:()=>catalogState,subscribe:()=>()=>{},loadFirst(){writes++;},loadMore(){writes++;}};
 const connection={getController:()=>parent,getReadingController:()=>reading,getReadingDrafts:()=>drafts,getRemovalController:()=>null,getCatalogController:()=>catalog,subscribeReadings:()=>()=>{},startReading(){writes++;},selectReadingProduct(){writes++;},startAdditionalReading(){writes++;},selectReading(){writes++;}};
 const html=locale=>renderToStaticMarkup(React.createElement(FieldConnectionEntry,{connection:{mode:'real'},session,workConnection:connection,initialLocale:locale}));
 return {html,work,raw,catalogState,connection,writes:()=>writes};
}
test('qualified full connection mounts the original 2.7 compact detail with ordinal rows, verified names and unchanged raw without render writes',()=>{
 const f=fixture(),h=f.html('ja');
 assert.match(h,/data-t4-detail="true"/);assert.match(h,/>鉄くず<\/td>/);assert.match(h,/t4-no">1<\/td>/);
 assert.match(h,/>55\.<span class="t4-u">/);assert.match(h,/data-line-id="line-A" data-reading-id="reading-A"/);
 assert.ok(!h.includes('c-field-small-reading'));assert.ok(!h.includes('DEMO-WORK'));assert.equal(f.writes(),0);
});
test('unknown outcome retains raw, offers only original query and disables next and new arrival in four languages',()=>{
 const queries={ja:'結果を確認',zh:'确认结果',en:'Check result',vi:'Kiểm tra kết quả'};
 for(const [locale,query] of Object.entries(queries)){
  const f=fixture();f.raw.status='unknown';f.raw.pendingCount=1;f.raw.canRecord=false;
  const h=f.html(locale);assert.match(h,/data-t4-detail="true"/);assert.ok(h.includes(query));assert.match(h,/>55\.<span class="t4-u">/);
  assert.ok(!h.includes('class="live-new"'));assert.equal(f.writes(),0);
 }
});
test('a non-ready parent is not a writable live screen: the person sees the plain loading screen and nothing is written',()=>{
 // A work with no verified view yet shows the plain loading screen; a held view being re-read keeps the live screen (no blank flash) but nothing is writable.
 const f=fixture();f.work.status='loading';f.work.view=null;
 const h=f.html('en');assert.ok(!h.includes('data-t4-detail'));assert.ok(h.includes('data-work-pending="loading"'));assert.ok(h.includes('Loading…'));assert.equal(f.writes(),0);
 const g=fixture();g.work.status='loading';
 const kept=g.html('en');assert.ok(kept.includes('data-t4-detail'));assert.ok(!kept.includes('data-work-pending'));assert.equal(g.writes(),0);
});
test('accepted source gross and deduction remain separate from later raw edits; net is their exact difference',()=>{
 const view=JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json',import.meta.url),'utf8')).result;
 const rows=projectLiveReadings({work:{workId:view.workId,view}});
 assert.equal(rows[0].original.gross,'55.00');assert.equal(rows[0].original.deduction,'2.00');
 assert.equal(rows[0].raw.weight,'60');assert.equal(rows[0].raw.deductionWeight,'4');assert.equal(rows[0].net.value,'53.00','exact decimals (55.00 − 2.00), not the double recorded value');
 assert.equal(rows[2].raw.weight,'');assert.equal(rows[2].net,null);
});
