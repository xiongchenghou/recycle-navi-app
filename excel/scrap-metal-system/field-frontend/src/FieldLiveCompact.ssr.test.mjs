import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
const runtime=new URL('../node_modules/',import.meta.url).pathname;
const built=await build({entryPoints:[new URL('./FieldLiveCompact.jsx',import.meta.url).pathname],bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'react-runtime',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:'file://'+runtime+(a.path==='react'?'react/index.js':'react/jsx-runtime.js'),external:true}));}}]});
const {FieldLiveCompact}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const props={identity:{workId:'work-A',callNumber:7,callDate:'2026-10-04',plate:{number:'0'}},notice:{kind:'draft',tone:'neutral',action:null},
 reading:{status:'ready',lineId:'line-A',readingId:'reading-A',canEdit:true,canRecord:false,draft:{itemId:'',weight:'55.',unitCode:'kg',deductionWeight:'2'}},
 capabilities:{input:true,deduction:true,record:false},catalog:{status:'idle',items:[],complete:false},actions:{}};
for(const [locale,labels] of Object.entries({ja:['数字キー','全部消す'],zh:['数字键','全部清空'],en:['Number keys','Clear all'],vi:['Phím số','Xóa hết']})){
 test(`weight keypad follows controlled field language ${locale}, retaining tail-dot raw without persistence`,()=>{
  const h=renderToStaticMarkup(React.createElement(FieldLiveCompact,{...props,page:'weight',locale}));
  assert.ok(h.includes(`aria-label="${labels[0]}"`));assert.ok(h.includes(`aria-label="${labels[1]}"`));
  assert.match(h,/value="55\."/);assert.match(h,/b-record-continue"[^>]*disabled=""/);
 });
}
for(const page of ['detail','catalog','plate','weight'])test(`fixed action failure is visible exactly once on ${page}`,()=>{
 const h=renderToStaticMarkup(React.createElement(FieldLiveCompact,{...props,page,locale:'en',inputError:'Original input retained; check this reading.'}));
 assert.equal((h.match(/role="alert"/g)||[]).length,1);assert.ok(h.includes('Original input retained; check this reading.'));
});
for(const raw of ['.5123','.5','.'])test(`leading decimal ${raw} displays a zero without changing the raw draft`,()=>{
 const scope={workId:'work-A',lineId:'line-A',readingId:'reading-A'};
 const reading={...props.reading,draft:{...props.reading.draft,itemId:'p1',weight:raw}};
 const row={scope,key:'r1',ordinal:1,productId:'p1',name:'鉄',recorded:false,raw:reading.draft};
 const table=renderToStaticMarkup(React.createElement(FieldLiveCompact,{...props,locale:'ja',page:'weight',layout:'table',reading,rows:[row]}));
 assert.ok(table.includes(`<b>0${raw}</b>`));
 assert.ok(table.includes(`data-raw-weight="${raw}"`),'the original decimal input remains unchanged');
 const classic=renderToStaticMarkup(React.createElement(FieldLiveCompact,{...props,locale:'ja',page:'weight',layout:'classic',reading,rows:[row]}));
 assert.match(classic,new RegExp('>0'+raw.replaceAll('.','\\.')+'<'));
 assert.ok(classic.includes(`value="${raw}"`),'keyboard input keeps the original precision and tail dot');
});
