import test from 'node:test';import assert from 'node:assert/strict';
import {checkpointWeightExit} from './weightExit.mjs';
import {putVisitDraftReading,finishVisitDraftReading} from './visitRecords.mjs';
const visit=()=>({id:'visit-1',items:[]});
const draft=(patch={})=>({item:'',weight:'55',deduction:'',inputTarget:'weight',...patch});
const exit=(v,d,options={})=>checkpointWeightExit({visit:v,draft:d,actor:'synthetic-field',allocateId:()=> 'stable-1',canCheckpoint:true,...options});
test('55 then return publishes one visible unnamed raw draft, no completed item or kg inference',()=>{
 const v=visit(),d=draft(),r=exit(v,d);assert.equal(r.ok,true);assert.equal(r.visit.fieldDraftReadings?.length,1);assert.equal(r.visit.fieldDraftReadings[0].weight,'55');assert.equal(r.visit.fieldDraftReadings[0].name,'');assert.equal(r.draft.readingId,'stable-1');assert.deepEqual(r.visit.items,[]);assert.equal(Object.hasOwn(r.visit.fieldDraftReadings[0],'unit'),false);assert.deepEqual(v,visit());assert.deepEqual(d,draft());
});
test('repeated return and existing startNewReading upsert retain one original row',()=>{
 const a=exit(visit(),draft()),b=exit(a.visit,a.draft,{allocateId:()=>{throw Error('must not allocate again');}});assert.equal(b.visit.fieldDraftReadings?.length,1);assert.equal(b.draft.readingId,'stable-1');
 const beforeNext=putVisitDraftReading(b.visit,b.draft.readingId,{name:b.draft.item,weight:b.draft.weight,deduction:b.draft.deduction},'synthetic-field');assert.equal(beforeNext.fieldDraftReadings.length,1);
});
test('reopen/edit original raw keeps stable ID and does not change another draft',()=>{
 const initial=putVisitDraftReading(visit(),'other',{name:'',weight:'22',deduction:''},'synthetic-field');const a=exit(initial,draft()),b=exit(a.visit,{...a.draft,weight:'56'});assert.equal(b.visit.fieldDraftReadings?.length,2);assert.equal(b.visit.fieldDraftReadings.find(x=>x.id==='stable-1').weight,'56');assert.equal(b.visit.fieldDraftReadings.find(x=>x.id==='other').weight,'22');
});
test('blank/invalid numeric intermediate raw preserved under existing identity without conversion',()=>{
 const a=exit(visit(),draft());for(const raw of ['','0.','-','wrong','001.20']){const b=exit(a.visit,{...a.draft,weight:raw});assert.equal(b.visit.fieldDraftReadings?.[0]?.weight,raw);assert.equal(b.draft.readingId,'stable-1');assert.deepEqual(b.visit.items,[]);}
});
test('empty untouched new editor allocates no row and consumes no ID',()=>{
 const v=visit(),d=draft({weight:''}),r=exit(v,d,{allocateId:()=>{throw Error('must not allocate');}});assert.equal(r.ok,true);assert.equal(r.visit,v);assert.equal(r.draft,d);assert.equal(r.visit.fieldDraftReadings,undefined);
});
test('return with complete-looking product and mass stays draft; explicit finish alone records',()=>{
 const a=exit(visit(),draft({item:'鉄くず',deduction:'0.5'}));assert.deepEqual(a.visit.items,[]);assert.equal(a.visit.fieldDraftReadings?.length,1);const recorded=finishVisitDraftReading(a.visit,a.draft.readingId,'synthetic-field');assert.equal(recorded.items[0].readingIds[0],'stable-1');assert.equal(recorded.items[0].weights[0],55);assert.equal(recorded.items[0].deductions[0],0.5);
});
test('archived/blocked/malformed/recorded identity holds raw and does not leave silently',()=>{
 for(const [v,d,options] of [[{...visit(),archived:true},draft(),{}],[visit(),draft(),{canCheckpoint:false}],[visit(),draft({weight:55}),{}],[{...visit(),fieldReadingSources:[{id:'stable-1'}]},draft({readingId:'stable-1'}),{}]]){
  const r=exit(v,d,options);assert.equal(r.ok,false);assert.equal(r.visit,v);assert.equal(r.draft,d);assert.ok(r.error);
 }
});
test('55 visible draft then explicit new raw entry yields two rows only after second deliberate input',()=>{
 const a=exit(visit(),draft());const next=exit(a.visit,draft({weight:'66'}),{allocateId:()=> 'stable-2'});assert.equal(next.visit.fieldDraftReadings?.length,2);assert.deepEqual(next.visit.fieldDraftReadings.map(x=>[x.id,x.weight]),[['stable-1','55'],['stable-2','66']]);
});
