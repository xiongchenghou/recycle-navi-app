import test from 'node:test';
import assert from 'node:assert/strict';
import * as records from './visitRecords.mjs';
import {transitionVisit} from './visitWorkflow.mjs';

const empty=()=>({id:'visit A',status:'現場作業中',items:[]});
const put=(visit,id,raw)=>records.putVisitDraftReading(visit,id,raw,'外場・田中');
test('three unnamed weights retain separate identity and exact raw, then receive products out of order',()=>{
 let visit=empty();
 for(const [id,weight]of [['a','44'],['b','55.'],['c','12']])visit=put(visit,id,{name:'',weight,deduction:''});
 assert.deepEqual(visit.fieldDraftReadings.map(r=>[r.id,r.name,r.weight]),[['a','','44'],['b','','55.'],['c','','12']]);
 assert.deepEqual(visit.items,[]);
 visit=put(visit,'b',{name:'銅A',weight:'55.',deduction:'2'});
 visit=records.finishVisitDraftReading(visit,'b','外場・田中');
 assert.deepEqual(visit.fieldDraftReadings.map(r=>r.id),['a','c']);
 assert.deepEqual(visit.items[0].weights,[55]);
 assert.deepEqual(visit.items[0].deductions,[2]);
 assert.deepEqual(visit.items[0].readingIds,['b']);
 assert.deepEqual(visit.fieldReadingSources[0],{id:'b',name:'銅A',weight:'55.',deduction:'2',by:'外場・田中'});
});
test('three item-first drafts do not invent zero weight, and repeated names are not chosen as a target',()=>{
 let visit=empty();
 for(const [id,name]of [['a','鉄くず'],['b','鉄くず'],['c','銅A']])visit=put(visit,id,{name,weight:'',deduction:''});
 assert.deepEqual(visit.fieldDraftReadings.map(r=>[r.id,r.weight]),[['a',''],['b',''],['c','']]);
 visit=put(visit,'b',{name:'鉄くず',weight:'9',deduction:''});
 visit=records.finishVisitDraftReading(visit,'b','内場・佐藤');
 assert.deepEqual(visit.fieldDraftReadings.map(r=>[r.id,r.weight]),[['a',''],['c','']]);
 assert.deepEqual(visit.items[0].readingIds,['b']);
 assert.deepEqual(visit.items[0].weights,[9]);
});
test('re-entering a completed identity cannot duplicate its source or weight',()=>{
 let visit=put(empty(),'a',{name:'鉄くず',weight:'44',deduction:'2'});
 visit=records.finishVisitDraftReading(visit,'a','外場・田中');
 assert.throws(()=>put(visit,'a',{name:'銅A',weight:'10',deduction:''}));
 assert.throws(()=>records.finishVisitDraftReading(visit,'a','外場・田中'));
 assert.deepEqual(visit.items[0].weights,[44]);
});
test('incomplete and invalid drafts stay raw and cannot become recorded or enter office processing',()=>{
 for(const raw of [{name:'',weight:'44',deduction:''},{name:'鉄くず',weight:'',deduction:''},{name:'鉄くず',weight:'wrong',deduction:''},{name:'鉄くず',weight:'44',deduction:'45'},{name:'タイヤ小（12-13インチ）',weight:'2',deduction:'1'}]){
  const visit=put({...empty(),items:[{name:'銅A',weights:[12]}]},'a',raw);
  assert.throws(()=>records.finishVisitDraftReading(visit,'a','外場・田中'));
  assert.deepEqual(visit.fieldDraftReadings[0],{id:'a',...raw,by:'外場・田中'});
  assert.throws(()=>transitionVisit(visit,'submit',{role:'field'}));
 }
});
test('raw update is immutable, rejects fake master/unknown target and keeps the other visit independent',()=>{
 const original=put(empty(),'a',{name:'',weight:'44',deduction:''});
 const next=put(original,'a',{name:'銅A',weight:'44',deduction:'2'});
 assert.equal(original.fieldDraftReadings[0].name,'');
 assert.equal(next.fieldDraftReadings.length,1);
 assert.throws(()=>put(next,'a',{name:'fake',weight:'44',deduction:''}));
 assert.throws(()=>put({...next,archived:true},'a',{name:'銅A',weight:'44',deduction:''}));
 assert.throws(()=>put(next,'a',{name:'銅A',weight:44,deduction:''}));
 assert.deepEqual(empty().items,[]);
});
test('same-item completed readings retain both independent stable sources',()=>{
 let visit=put(empty(),'a',{name:'鉄くず',weight:'44',deduction:'2'});
 visit=records.finishVisitDraftReading(visit,'a','外場・田中');
 visit=put(visit,'b',{name:'鉄くず',weight:'12',deduction:'1'});
 visit=records.finishVisitDraftReading(visit,'b','外場・田中');
 assert.deepEqual(visit.items[0].readingIds,['a','b']);
 assert.deepEqual(visit.items[0].weights,[44,12]);
 assert.deepEqual(visit.fieldReadingSources.map(row=>[row.id,row.weight,row.deduction]),[['a','44','2'],['b','12','1']]);
});
test('discard targets one exact draft after confirmation and retains raw history; stale confirmation is refused',()=>{
 const visit=put(put(empty(),'a',{name:'',weight:'44',deduction:''}),'b',{name:'銅A',weight:'',deduction:''});
 const expected=JSON.stringify(visit.fieldDraftReadings);
 const next=records.discardVisitDraftReading(visit,'a',expected,'外場・田中');
 assert.deepEqual(next.fieldDraftReadings.map(row=>row.id),['b']);
 assert.equal(next.removedFieldDraftReadings[0].weight,'44');
 assert.equal(next.removedFieldDraftReadings[0].id,'a');
 assert.throws(()=>records.discardVisitDraftReading(put(visit,'a',{name:'',weight:'45',deduction:''}),'a',expected,'外場・田中'));
});
