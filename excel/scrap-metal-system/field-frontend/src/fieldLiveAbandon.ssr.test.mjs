import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
import {liveNotice,projectLiveReadings} from './fieldLivePresentation.mjs';
const runtime=new URL('../node_modules/',import.meta.url).pathname;
const built=await build({entryPoints:[new URL('./FieldLiveCompact.jsx',import.meta.url).pathname],bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'react-runtime',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:'file://'+runtime+(a.path==='react'?'react/index.js':'react/jsx-runtime.js'),external:true}));}}]});
const {FieldLiveCompact}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const base={identity:{workId:'work-A',callNumber:7,callDate:'2026-10-04',plate:{number:'0'}},
 reading:{status:'unknown',lineId:'line-A',readingId:'reading-A',canEdit:false,canRecord:false,draft:{itemId:'',weight:'55.',unitCode:'kg',deductionWeight:''}},
 capabilities:{},catalog:{status:'idle',items:[],complete:false},page:'detail',rows:[]};
const status=enabled=>({queryReading:{enabled:true,run(){}},abandonReading:{enabled,run(){}}});

test('liveNotice offers abandon only for the unknown states, and names a reconciliation state',()=>{
 assert.equal(liveNotice({reading:{status:'unknown'},work:{status:'ready',workId:'w'}}).abandon,'abandonReading');
 assert.equal(liveNotice({work:{status:'create-unknown',workId:null}}).abandon,'abandonCreate');
 assert.equal(liveNotice({reading:{status:'blocked',error:'FIELD_READING_NEEDS_REVIEW'},work:{status:'ready',workId:'w'}}).kind,'needsReview');
 assert.equal(liveNotice({reading:{status:'ready'},work:{status:'ready',workId:'w'}}).abandon,undefined);
});
for(const locale of ['ja','zh','en','vi'])test(`abandon is one tap then a confirm, with no name, and only present when enabled (${locale})`,()=>{
 const notice={kind:'readingUnknown',tone:'warning',action:'queryReading',abandon:'abandonReading',scope:{kind:'reading'}};
 const on=renderToStaticMarkup(React.createElement(FieldLiveCompact,{...base,locale,notice,actions:{status:status(true)}}));
 assert.ok(on.includes('data-abandon="abandonReading"'));assert.ok(on.includes('data-abandon-arm="true"'));
 assert.ok(!on.includes('name="confirmedBy"'),'no name to type');assert.ok(!on.includes('data-abandon-run'),'the confirm only appears after the first tap');
 const off=renderToStaticMarkup(React.createElement(FieldLiveCompact,{...base,locale,notice,actions:{status:status(false)}}));
 assert.ok(!off.includes('data-abandon'));
});
test('a reading awaiting reconciliation is badged in its row',()=>{
 const work={workId:'work-A',view:null};
 const rows=[{scope:{workId:'work-A',lineId:'line-A',readingId:'reading-A'},key:'k',ordinal:1,productId:'',name:null,raw:{itemId:'',unitCode:'kg',weight:'74',deductionWeight:''},
  original:null,net:null,recorded:false,needsReview:true}];
 const h=renderToStaticMarkup(React.createElement(FieldLiveCompact,{...base,locale:'en',rows,notice:{kind:'needsReview',tone:'warning',action:null},actions:{status:{}}}));
 assert.ok(h.includes('data-needs-review="true"'));assert.ok(h.includes('data-review-ack="true"'),'staff can clear the mark');
 const clean=renderToStaticMarkup(React.createElement(FieldLiveCompact,{...base,locale:'en',rows:[{...rows[0],needsReview:false}],notice:{kind:'ready',tone:'neutral',action:null},actions:{status:{}}}));
 assert.ok(!clean.includes('data-needs-review'));assert.ok(!clean.includes('data-review-ack'));
});
