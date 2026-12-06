import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {build} from 'esbuild';
import {putVisitDraftReading, finishVisitDraftReading} from './visitRecords.mjs';
import {correctVisitReading} from './correctReading.mjs';

const modules=new URL('../node_modules/',import.meta.url).pathname;
const built=await build({entryPoints:[new URL('./FieldDetailCards.jsx',import.meta.url).pathname],bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'existing-react',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:'file://'+modules+(a.path==='react'?'react/index.js':'react/jsx-runtime.js'),external:true}));b.onResolve({filter:/^react-dom$/},()=>({path:'file://'+modules+'react-dom/index.js',external:true}));}}]});
const {FieldDetailCards}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const render=(visit,props={})=>renderToStaticMarkup(React.createElement(FieldDetailCards,{visit,openDraft(){},openEdit(){},removeItem(){},discardDraft(){},...props}));

test('single-reading actions address both original identities in a grouped fifth product and fail closed without parent eligibility',()=>{
 const visit={id:'visit',items:[{name:'鉄くず',weights:[10,11],readingIds:['r1','r2']}],fieldReadingOrder:['r1','r2']};
 let calls=0;
 const html=render(visit,{design:'fifth',requestReadingRemoval(){calls++;},canRequestReadingRemoval(){return true;}});
 assert.equal((html.match(/data-remove-scope="reading"/g)||[]).length,2);
 assert.ok(html.includes('鉄くず 明細 2 削除'));assert.equal(calls,0);
 const denied=render(visit,{design:'fifth',requestReadingRemoval(){}});
 assert.equal((denied.match(/class="b-field-delete b-reading-delete"[^>]*disabled=""/g)||[]).length,2);
});

test('B cards put recorded and incomplete rows in one list without UUID display',()=>{
 const html=render({items:[{name:'鉄くず',weights:[74]}],fieldDraftReadings:[{id:'private-request-9',name:'',weight:'88',deduction:''}]});
 assert.equal((html.match(/<ul/g)||[]).length,1);
 assert.match(html,/data-draft-id="private-request-9"/);
 assert.ok(!html.replace(/data-draft-id="[^"]*"/g,'').includes('private-request-9'));
 assert.ok(!html.includes('未入力明細'));
 assert.match(html,/aria-label="明細">1/);assert.match(html,/aria-label="明細">2/);
});
test('only missing fields have blue completion actions; entered fields have direct edit targets',()=>{
 const html=render({items:[],fieldDraftReadings:[{id:'a',name:'鉄くず',weight:'',deduction:''},{id:'b',name:'',weight:'44.',deduction:''}]});
 assert.equal((html.match(/data-missing="item"/g)||[]).length,1);
 assert.equal((html.match(/data-missing="weight"/g)||[]).length,1);
 assert.ok(html.includes('44.'));assert.ok(html.includes('単位未選択'));
 assert.ok(!html.includes('44.0'));assert.ok(!html.includes('0.0'));
});
test('recorded kg cards keep gross, deduction and readonly net in that order',()=>{
 const html=render({items:[{name:'銅A',weights:[55],deductions:[2]}]});
 assert.ok(html.indexOf('実称')<html.indexOf('控除'));
 assert.ok(html.indexOf('控除')<html.indexOf('正味'));
 assert.ok(html.includes('55.0'));assert.ok(html.includes('2.0'));assert.ok(html.includes('53.0'));
 assert.match(html,/<output[^>]*class="b-field-net"/);
});
test('unentered deduction stays optional, never presented as an entered zero',()=>{
 const html=render({items:[{name:'アルミサッシ',weights:[25.5]}]});
 assert.ok(html.includes('控除を入力'));assert.ok(!html.includes('>0.0<'));
});
test('counted items never gain a kg deduction or net field',()=>{
 const html=render({items:[{name:'タイヤ小（12-13インチ）',weights:[4]}]});
 assert.ok(html.includes('本'));assert.ok(!html.includes('控除を入力'));assert.ok(!html.includes('b-field-net'));
});
test('multiple readings expose original reading indices instead of editing an aggregate',()=>{
 const html=render({items:[{name:'アルミサッシ',weights:[12,13.5],deductions:[1,0]}]});
 assert.ok(html.includes('data-reading-index="0"'));assert.ok(html.includes('data-reading-index="1"'));
 assert.ok(html.includes('1 回目'));assert.ok(html.includes('2 回目'));
 assert.ok(html.includes('24.5'));assert.ok(html.includes('b-group-net'));
});
test('readonly rows preserve raw input and viewing but remove destructive and completion actions',()=>{
 const html=render({items:[{name:'鉄くず',weights:[74]}],fieldDraftReadings:[{id:'a',name:'',weight:'55.',deduction:'2'}]}, {readOnly:true});
 assert.ok(html.includes('55.'));assert.ok(!html.includes('b-field-delete'));assert.ok(!html.includes('data-missing='));
 assert.ok(html.includes('確認'));assert.ok(html.includes('disabled=""'));
 assert.ok(html.includes('品目未選択'));assert.ok(!html.includes('品目を選ぶ'));
});
test('all cards remain available past seven items, with no destructive rendering',()=>{
 let calls=0;
 const html=render({items:Array.from({length:9},(_,i)=>({name:'鉄くず',weights:[i+1]}))},{removeItem(){calls++;}});
 assert.equal((html.match(/data-recorded-name=/g)||[]).length,9);assert.equal(calls,0);
});
test('observable reading identity follows the original draft through completion, rename and handoff',()=>{
 const draft=putVisitDraftReading({id:'arrival-a',items:[]},'original-reading-a',{name:'銅A',weight:'10',deduction:''},'test-recorder');
 const completed=finishVisitDraftReading(draft,'original-reading-a','test-recorder');
 const changed=correctVisitReading(completed,{sourceName:'銅A',index:0,expectedItems:JSON.stringify(completed.items),name:'銅B',weight:'10'},'test-recorder','fixed-time');
 for(const visit of [completed,changed,{...changed,status:'内場待ち',hasBeenSubmitted:true}]){
  const html=render(visit);
  assert.match(html,/data-visit-id="arrival-a"/);
  assert.match(html,/data-reading-id="original-reading-a"/);
  assert.ok(!html.replace(/data-(?:visit|reading)-id="[^"]*"/g,'').includes('original-reading-a'));
 }
});
test('each original reading is separately observable in a grouped product, without inventing legacy IDs',()=>{
 const html=render({id:'arrival-b',items:[{name:'鉄くず',weights:[1,2,3],readingIds:['r-first',null,'r-third']}]});
 assert.match(html,/data-reading-index="0"[^>]*data-reading-id="r-first"/);
 assert.match(html,/data-reading-index="2"[^>]*data-reading-id="r-third"/);
 assert.equal((html.match(/data-reading-id=/g)||[]).length,2);
});

test('fifth detail uses a plain net summary and does not repeat old labelled edit tiles',()=>{
 const html=render({id:'fifth',items:[{name:'銅A',weights:[55],deductions:[2],readingIds:['source']}],fieldDraftReadings:[]},{design:'fifth',openMass(){}});
 assert.match(html,/data-layout="fifth"/);
 assert.match(html,/class="b-fifth-net"/);
 assert.ok(!html.includes('class="b-field-net"'));
 assert.ok(!html.includes('class="b-field-edit"'));
 assert.ok(!html.includes('控除を入力'));
 assert.ok(html.includes('実称を修正'));
 assert.ok(html.includes('控除を変更'));
 assert.ok(html.includes('55.0'));assert.ok(html.includes('2.0'));assert.ok(html.includes('53.0'));
});
test('fifth incomplete fields keep strong explicit actions and original identity',()=>{
 const html=render({id:'fifth',items:[],fieldDraftReadings:[{id:'first',name:'鉄くず',weight:'',deduction:''},{id:'second',name:'',weight:'55',deduction:''}]},{design:'fifth'});
 assert.match(html,/data-missing="weight"/);assert.match(html,/data-missing="item"/);
 assert.match(html,/data-draft-id="first"/);assert.match(html,/data-draft-id="second"/);
 assert.ok(html.includes('重量を入力'));assert.ok(html.includes('品目を選ぶ'));
 assert.ok(!html.includes('class="b-field-edit"'));
});
test('fifth draft removal says delete, not the ambiguous whole-arrival cancellation',()=>{
 const html=render({id:'fifth',items:[],fieldDraftReadings:[{id:'original-draft',name:'鉄くず',weight:'',deduction:''}]},{design:'fifth'});
 assert.match(html,/aria-label="鉄くず 1 削除"/);
 assert.ok(!html.includes('取り消し'));
 assert.match(html,/class="b-field-delete"[^>]*>削除<\/button>/);
});
