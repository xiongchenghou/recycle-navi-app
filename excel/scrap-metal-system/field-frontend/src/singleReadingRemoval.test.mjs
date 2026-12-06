import test from 'node:test';
import assert from 'node:assert/strict';
import { removeVisitItem } from './removeItem.mjs';
import { putVisitDraftReading, finishVisitDraftReading } from './visitRecords.mjs';
import { correctVisitReading } from './correctReading.mjs';
import { projectFieldReadings } from './fieldReadingOrder.mjs';
import { validateNotebook } from './demoNotebook.mjs';
import { applyDemoMassEntry, demoMassSnapshot } from './demoMassAllocation.mjs';
const actor='demo operator';
function fixture(){
 let visit={id:'visit-a',callDate:'2026-10-04',callNumber:1,plate:{region:'',kind:'',kana:'',number:'0'},status:'現場作業中',items:[]};
 for(const [id,name,weight,deduction] of [['r3','銅A','12','0.5'],['r1','鉄くず','10',''],['r4','H鋼','7',''],['r2','鉄くず','55.','2']]){
  visit=finishVisitDraftReading(putVisitDraftReading(visit,id,{name,weight,deduction},actor),id,actor);
 }
 return visit;
}
const context={role:'field',activeId:'visit-a',offline:false,conflict:false,formalBlocked:false};
const options=(visit,id='r2',ctx=context)=>({intent:{visitId:'visit-a',readingId:id},expectedVisit:JSON.stringify(visit),context:ctx});
const remove=(visit,selection=options(visit))=>removeVisitItem(visit,'鉄くず',JSON.stringify(visit.items),actor,selection);
test('selected fourth reading alone leaves the second same-product reading and all other values untouched',()=>{
 const visit=fixture(),before=structuredClone(visit),next=remove(visit);
 assert.deepEqual(next.items.find(x=>x.name==='鉄くず').weights,[10]);
 assert.deepEqual(next.items.find(x=>x.name==='鉄くず').readingIds,['r1']);
 assert.deepEqual(next.items.filter(x=>x.name!=='鉄くず'),visit.items.filter(x=>x.name!=='鉄くず'));
 assert.deepEqual(next.removedItems[0].item.readingIds,['r2']);
 assert.deepEqual(next.removedItems[0].item.weights,[55]);
 assert.deepEqual(next.removedItems[0].item.deductions,[2]);
 assert.deepEqual(next.fieldReadingSources,visit.fieldReadingSources);
 assert.equal(next.fieldReadingSources.find(x=>x.id==='r2').weight,'55.');
 assert.deepEqual(projectFieldReadings(next).map(x=>[x.id,x.ordinal]),[['r3',1],['r1',2],['r4',3]]);
 assert.deepEqual(visit,before);
});
test('identity, not the display item name, addresses the exact original reading',()=>{
 const visit=fixture(),next=removeVisitItem(visit,'not an address',JSON.stringify(visit.items),actor,options(visit));
 assert.deepEqual(next.items.find(x=>x.name==='鉄くず').readingIds,['r1']);
});
test('open-to-confirm context and full visit changes reject without touching the original',()=>{
 const visit=fixture();
 for(const ctx of [{...context,offline:true},{...context,conflict:true},{...context,role:'office'},{...context,activeId:'other'},{...context,formalBlocked:true},{}])assert.throws(()=>remove(visit,options(visit,'r2',ctx)));
 for(const patch of [{archived:true},{officeStarted:true},{status:'現場完了'}]){const v={...visit,...patch};assert.throws(()=>remove(v,options(v)));}
 assert.throws(()=>remove({...visit,featureNote:'changed'},options(visit)));
 assert.throws(()=>remove(visit,{...options(visit),intent:{visitId:'other',readingId:'r2'}}));
 assert.throws(()=>remove(visit,options(visit,'missing')));
});
test('legacy, duplicate or orphan source identity never guesses a target',()=>{
 for(const mutate of [v=>delete v.items[1].readingIds,v=>v.items[1].readingIds[0]='r2',v=>v.fieldReadingSources=v.fieldReadingSources.filter(x=>x.id!=='r2'),v=>v.fieldReadingSources.push({...v.fieldReadingSources.find(x=>x.id==='r2')})]){
  const visit=fixture();mutate(visit);assert.throws(()=>remove(visit,options(visit,'r2')));
 }
});
test('mass ledger source and linked target cannot be removed through the single-reading entry',()=>{
 const visit=fixture();
 const linked=applyDemoMassEntry(visit,{expectedSnapshot:demoMassSnapshot(visit),sourceReadingId:'r2',eventId:'allocation',entryId:'split',kind:'recoverable',amountRaw:'10',targetReadingId:'r1',targetName:'鉄くず'});
 for(const id of ['r1','r2'])assert.throws(()=>remove(linked,options(linked,id)));
});
test('a corrected deleted reading keeps its original raw source, correction history and current deletion snapshot across notebook reload',()=>{
 const initial=fixture(),visit=correctVisitReading(initial,{sourceName:'鉄くず',index:1,name:'鉄くず',weight:'56',expectedItems:JSON.stringify(initial.items)},actor,'fixed time');
 const next=remove(visit),notebook={schema:'demo-field-notebook/1',visits:[next],activeId:next.id,drafts:{},plateHistory:[],returnPoint:null,guardedVisitIds:[]};
 const restored=validateNotebook(JSON.parse(JSON.stringify(notebook))).visits[0];
 assert.equal(restored.fieldReadingSources.find(x=>x.id==='r2').weight,'55.');
 assert.deepEqual(restored.corrections,visit.corrections);
 assert.deepEqual(restored.removedItems[0].item.weights,[56]);
 assert.deepEqual(restored.items,next.items);
 assert.throws(()=>remove(restored,options(restored,'r2')));
});
test('last counted reading removal retains its unit-bearing product and recorder in history',()=>{
 let visit=fixture();visit=finishVisitDraftReading(putVisitDraftReading(visit,'count',{name:'タイヤ小（12-13インチ）',weight:'4',deduction:''},actor),'count',actor);
 const next=removeVisitItem(visit,'ignored',JSON.stringify(visit.items),actor,options(visit,'count'));
 assert.equal(next.items.some(x=>x.name==='タイヤ小（12-13インチ）'),false);
 assert.deepEqual(next.removedItems[0].item.weights,[4]);assert.equal(next.removedItems[0].item.name,'タイヤ小（12-13インチ）');
 assert.deepEqual(next.removedItems[0].item.recorders,[actor]);assert.equal(next.removedItems[0].item.deductions,undefined);
});
test('last reading in a visit leaves an empty working slip with its source and deletion history, not an archived visit',()=>{
 const initial={id:'visit-a',callDate:'2026-10-04',callNumber:1,plate:{region:'',kind:'',kana:'',number:'0'},status:'現場作業中',items:[]};
 const visit=finishVisitDraftReading(putVisitDraftReading(initial,'only',{name:'銅A',weight:'12',deduction:'2'},actor),'only',actor);
 const next=remove(visit,options(visit,'only'));
 assert.deepEqual(next.items,[]);assert.equal(next.archived,undefined);assert.equal(next.status,'現場作業中');
 const restored=validateNotebook(JSON.parse(JSON.stringify({schema:'demo-field-notebook/1',visits:[next],activeId:next.id,drafts:{},plateHistory:[],returnPoint:null,guardedVisitIds:[]}))).visits[0];
 assert.equal(restored.removedItems[0].item.readingIds[0],'only');assert.equal(restored.fieldReadingSources[0].weight,'12');
});
