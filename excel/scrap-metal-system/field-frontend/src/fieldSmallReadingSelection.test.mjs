import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createFieldSmallReadingController,GARBAGE_PRODUCT,UNASSIGNED_PRODUCT} from './fieldSmallReadingController.mjs';
import {normalizeFieldProducerEnvelope} from './fieldProducerCommand.mjs';
const fixture=JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json',import.meta.url),'utf8')).result;
const product=(unitCode='kg',id='9007199254740993')=>({productId:id,name:'合成品目',categoryId:null,category:null,unitCode,unitState:unitCode===null?'UNRESOLVED':'RESOLVED',defaultWeightDeductionRaw:'12',masterRevision:'b'.repeat(64)});
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
function setup(options={}){
 let view=structuredClone(fixture),state={status:'ready',workId:fixture.workId,view},version=1,fence=1,cursor=20,seq=0,ids=0,reading=null,source=null;
 const sent=[],prepared=[],queries=[],outcomes=new Map();
 const work={getSnapshot:()=>state,observeWriteCursor(c){assert.equal(c.epoch,2);assert.ok(c.seq<=cursor);},async refresh(){
  view=structuredClone(fixture);view.atCursor=view.kernel.result.cursor={epoch:2,seq:cursor};view.kernel.result.state.seq=view.kernel.result.summary.seq=cursor;
  if(reading){
   view.kernel.result.state.lines[reading.lineId]={lineId:reading.lineId,version,fence,readings:{[reading.readingId]:{inputs:{...reading.inputs},recorded:source?{readingId:reading.readingId,value:53,unitCode:reading.inputs.unitCode,source:'small'}:null,createdByRequestId:reading.requestId}}};
   view.fieldState.sourceStates.push({lineId:reading.lineId,rawLineVersion:version,latestSourceVersion:source?.sourceVersion??null,rawDirty:!source,pendingContext:null,coreGate:'UNADOPTED'});
   view.readingSources.push({lineId:reading.lineId,readingId:reading.readingId,currentLineVersion:version,sourceStatus:source?'AUTHORITATIVE':'UNRECORDED',recordedSource:source?{...source}:null});
  }
  options.mutateView?.(view);state={...state,view};
 }};
 const accept=p=>{
  if(outcomes.has(p.requestId))return structuredClone(outcomes.get(p.requestId));
  const c=p.command;let r;
  if(c.type==='appendReading'){assert.equal(c.expectedVersion,null);assert.equal(c.fence,null);reading={lineId:c.lineId,readingId:c.readingId,requestId:c.requestId,inputs:{...c.payload.inputs}};}
  else {assert.equal(c.expectedVersion,version);assert.equal(c.fence,fence);if(c.type==='inputChanged'){reading.inputs[c.payload.field]=c.payload.value;version++;}else if(p.requestKind==='producer')version++;}
  cursor++;
  if(p.requestKind==='producer'){
   source={sourceVersion:cursor,sourceEpoch:2,sourceLineId:c.lineId,sourceLineVersion:version,productId:reading.inputs.itemId,source:'small',unitCode:reading.inputs.unitCode,masterRevision:c.payload.masterRevision,grossDecimal:reading.inputs.weight.replace(/\.$/,''),deductionDecimal:reading.inputs.deductionWeight.replace(/\.$/,'')};
   r={action:'completeReading',requestId:p.requestId,workId:p.workId,outcome:'accepted',reasonCode:null,changed:true,cursor:{epoch:2,seq:cursor},affectedLines:[{lineId:c.lineId,lineVersion:version,fence}],recordedSources:[{readingId:c.readingId,sourceVersion:cursor,grossDecimal:source.grossDecimal,deductionDecimal:source.deductionDecimal,unitCode:source.unitCode}],tombstones:null,fieldState:{fieldPart:{status:'weighing',version:1,changedAtCursor:{epoch:2,seq:20}},sourceStates:[{lineId:c.lineId,rawLineVersion:version,latestSourceVersion:cursor,rawDirty:false,pendingContext:null,coreGate:'UNADOPTED'}]}};
  }else r={requestId:p.requestId,workId:p.workId,outcome:'accepted',reasonCode:null,cursor:{epoch:2,seq:cursor},lineVersion:version,fence,...(p.requestKind==='lease'?{lease:{held:true,holderRef:'現場',expiresAtMs:1790985660000}}:{})};
  outcomes.set(p.requestId,structuredClone(r));return r;
 };
 const client={async prepare(kind,command){
  if(kind==='producer')normalizeFieldProducerEnvelope({wireVersion:'field-producer/1',deviceKey:'device',clientSessionKey:'session',command});
  const p={requestKind:kind,requestId:command.requestId,workId:state.workId,command:structuredClone(command),digest:'a'.repeat(64)};prepared.push(p);return p;
 },async send(p){sent.push(p);return options.send?options.send(p,accept):accept(p);},async queryOutcome(p){queries.push(p);return options.query?options.query(p,accept):accept(p);}};
 const controller=createFieldSmallReadingController({client,workController:work,allocateId:()=>'candidate-'+(++ids),allocateClientSeq:()=>seq++});
 return {controller,sent,prepared,queries,work,accept,view:()=>view};
}
const initial={weight:'',deductionWeight:''};

test('product-selection read barrier failure is read-recoverable, not prepare failure or replay',async()=>{
 let corrupt=false;const h=setup({mutateView(v){if(corrupt){const l=Object.values(v.kernel.result.state.lines).find(x=>x.lineId.startsWith('candidate-'));if(l)Object.values(l.readings)[0].createdByRequestId='foreign';}}});
 await h.controller.start(null,{weight:'55',deductionWeight:'2'});corrupt=true;await assert.rejects(h.controller.selectProduct(product()));
 assert.equal(h.controller.getSnapshot().error,'FIELD_READING_SNAPSHOT_FAILED');assert.equal(h.sent.length,2);corrupt=false;await h.controller.refresh();
 assert.equal(h.controller.getSnapshot().draft.itemId,product().productId);assert.equal(h.sent.filter(p=>p.command.type==='appendReading').length,1);
});

test('confirmed raw rejection preserves latest local draft and blocked identity',async()=>{
 const h=setup({send(p,ack){if(p.command.type==='inputChanged')return {requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'VERSION_CONFLICT',cursor:null,lineVersion:null,fence:null};return ack(p);}});
 await h.controller.start(null,{weight:'12',deductionWeight:''});const old=h.controller.getSnapshot();
 await assert.rejects(h.controller.setInput('weight','55'),{code:'FIELD_VERSION_CONFLICT'});
 assert.equal(h.controller.getSnapshot().draft.weight,'55');assert.equal(h.controller.getSnapshot().lineId,old.lineId);assert.equal(h.controller.getSnapshot().status,'blocked');
});
test('fresh acquire rejection forbids raw even with matching holder label',async()=>{
 const h=setup({send(p,ack){if(p.requestKind==='lease')return {requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'LEASE_HELD',cursor:null,lineVersion:null,fence:null,lease:null};return ack(p);}});
 await assert.rejects(h.controller.start(null,{weight:'55',deductionWeight:''}));
 await assert.rejects(h.controller.selectProduct(product()));await assert.rejects(h.controller.setInput('weight','12'));assert.equal(h.sent.length,2);
});
test('known accepted recorded source read recovers without second producer or reselection',async()=>{
 let corrupt=true;const h=setup({mutateView(v){const r=v.readingSources.find(x=>x.lineId.startsWith('candidate-'));if(corrupt&&r?.recordedSource)r.recordedSource.masterRevision='c'.repeat(64);}});
 await h.controller.start(null,{weight:'55',deductionWeight:'2'});await h.controller.selectProduct(product());await assert.rejects(h.controller.completeReading());
 const count=h.sent.length;await assert.rejects(h.controller.selectProduct(product()));corrupt=false;await h.controller.refresh();
 assert.equal(h.controller.getSnapshot().status,'recorded');assert.equal(h.sent.length,count);assert.equal(h.sent.filter(p=>p.requestKind==='producer').length,1);
});
test('lost append retains raw queue/product intent until query establishes the original reading',async()=>{
 let lost=true;const h=setup({send(p,ack){const r=ack(p);if(lost&&p.command.type==='appendReading'){lost=false;throw Error('lost append');}return r;}});
 await assert.rejects(h.controller.start(null,initial));assert.equal(h.controller.getSnapshot().draft.itemId,'');
 await h.controller.setInput('weight','55');await h.controller.selectProduct(product());const original=h.sent[0];await h.controller.queryPending();
 assert.strictEqual(h.queries[0],original);assert.equal(h.sent.filter(p=>p.command.type==='appendReading').length,1);assert.equal(h.controller.getSnapshot().draft.weight,'55');assert.equal(h.controller.getSnapshot().draft.itemId,product().productId);
});
test('weight-first starts null master with real empty raw item/unit, no fake zero/product',async()=>{
 const h=setup();await h.controller.start(null,{weight:'55',deductionWeight:'2'});
 assert.deepEqual(h.sent[0].command.payload.inputs,{itemId:'',unitCode:'',weight:'55',deductionWeight:'2'});
 assert.equal(h.controller.getSnapshot().draft.itemId,'');assert.equal(h.controller.getSnapshot().canRecord,false);
 await assert.rejects(h.controller.completeReading());assert.deepEqual(h.sent.map(p=>p.requestKind),['line','lease']);
});
test('late product writes item/unit on same reading in order without altering gross/deduction',async()=>{
 const h=setup();await h.controller.start(null,{weight:'55',deductionWeight:'2'});const old=h.controller.getSnapshot();
 assert.equal(typeof h.controller.selectProduct,'function');await h.controller.selectProduct(product());
 const s=h.controller.getSnapshot();assert.equal(s.lineId,old.lineId);assert.equal(s.readingId,old.readingId);assert.equal(s.draft.weight,'55');assert.equal(s.draft.deductionWeight,'2');
 assert.deepEqual(h.sent.slice(-2).map(p=>p.command.payload),[{field:'itemId',value:'9007199254740993'},{field:'unitCode',value:'kg'}]);
 assert.equal(h.sent.filter(p=>p.command.type==='appendReading').length,1);await h.controller.completeReading();
 assert.equal(h.controller.getSnapshot().status,'recorded');assert.equal(h.sent.at(-1).command.payload.masterRevision,product().masterRevision);
 assert.deepEqual(h.prepared.map(p=>p.command.clientSeq),[0,1,2,3,4,5]);
});
// 固定控除 kg は PC 開単（buildProductPatchPure）と同じく品目から初期値として入る。重量は作らない。
test('product-first still strict catalog, does not fabricate missing weight and takes the item fixed deduction like PC',async()=>{
 const h=setup();await h.controller.start(product(),initial);assert.deepEqual(h.controller.getSnapshot().draft,{itemId:product().productId,unitCode:'kg',weight:'',deductionWeight:'12'});
 const x=setup();await assert.rejects(x.controller.start({...product(),masterRevision:'bad'},initial));assert.equal(x.sent.length,0);
});
test('local draft is immediate during append/input flight, pending is not server acceptance',async()=>{
 const d=deferred();let hold=true;const h=setup({send:async(p,ack)=>{if(hold)await d.promise;return ack(p);}});
 const start=h.controller.start(null,{weight:'1000.',deductionWeight:''});await flush();assert.equal(h.controller.getSnapshot().draft.weight,'1000.');assert.equal(h.controller.getSnapshot().canRecord,false);
 hold=false;d.resolve();await start;assert.equal(h.controller.getSnapshot().draft.weight,'1000.');
 const e=deferred();const j=setup({send:async(p,ack)=>{if(p.command.type==='inputChanged')await e.promise;return ack(p);}});
 await j.controller.start(null,initial);const change=j.controller.setInput('weight','55');await flush();assert.equal(j.controller.getSnapshot().draft.weight,'55');assert.equal(j.controller.getSnapshot().canRecord,false);e.resolve();await change;assert.equal(j.controller.getSnapshot().draft.weight,'55');
});
test('product during raw flight queues after original while local selected intention stays visible',async()=>{
 const d=deferred();const h=setup({send:async(p,ack)=>{if(p.command.type==='inputChanged'&&p.command.payload.field==='weight')await d.promise;return ack(p);}});
 await h.controller.start(null,initial);const raw=h.controller.setInput('weight','55');await flush();const pick=h.controller.selectProduct(product());
 assert.equal(h.controller.getSnapshot().draft.itemId,product().productId);assert.equal(h.sent.filter(p=>p.command.payload?.field==='itemId').length,0);
 d.resolve();await Promise.all([raw,pick]);assert.deepEqual(h.sent.filter(p=>p.command.type==='inputChanged').map(p=>p.command.payload.field),['weight','itemId','unitCode','deductionWeight']);
 assert.equal(h.controller.getSnapshot().draft.weight,'55');
});
test('raw unknown queues product; original query and fresh acquire precede item/unit without reappend',async()=>{
 let lose=true;const h=setup({send(p,ack){const r=ack(p);if(lose&&p.command.type==='inputChanged'){lose=false;throw Error('lost raw');}return r;}});
 await h.controller.start(null,initial);await assert.rejects(h.controller.setInput('weight','55'));const original=h.sent.at(-1);
 assert.equal(h.controller.getSnapshot().draft.weight,'55');await h.controller.selectProduct(product());assert.equal(h.controller.getSnapshot().draft.itemId,product().productId);
 await h.controller.queryPending();assert.strictEqual(h.queries[0],original);
 assert.deepEqual(h.sent.slice(-4).map(p=>p.requestKind==='lease'?p.command.action:p.command.payload.field),['acquire','itemId','unitCode','deductionWeight']);
 assert.equal(h.controller.getSnapshot().draft.weight,'55');assert.equal(h.sent.filter(p=>p.command.type==='appendReading').length,1);
});
test('unit write unknown retains local selected product but cannot record until original resolved',async()=>{
 let lose=true;const h=setup({send(p,ack){const r=ack(p);if(lose&&p.command.payload?.field==='unitCode'){lose=false;throw Error('lost unit');}return r;}});
 await h.controller.start(null,{weight:'55',deductionWeight:'2'});await assert.rejects(h.controller.selectProduct(product()));
 assert.equal(h.controller.getSnapshot().draft.itemId,product().productId);assert.equal(h.controller.getSnapshot().draft.unitCode,'kg');assert.equal(h.controller.getSnapshot().canRecord,false);
 const original=h.sent.at(-1);await h.controller.queryPending();assert.strictEqual(h.queries[0],original);assert.equal(h.controller.getSnapshot().draft.unitCode,'kg');
});
test('counting-unit switch with nonzero or pending deduction fails without clearing/writes',async()=>{
 const h=setup();await h.controller.start(product(),{weight:'55',deductionWeight:'2'});const before=h.controller.getSnapshot(),count=h.sent.length;
 await assert.rejects(h.controller.selectProduct(product('本','9007199254740994')),{code:'FIELD_READING_UNIT_CONFLICT'});
 assert.deepEqual(h.controller.getSnapshot().draft,before.draft);assert.equal(h.sent.length,count);
 const d=deferred();const j=setup({send:async(p,ack)=>{if(p.command.payload?.field==='deductionWeight')await d.promise;return ack(p);}});
 await j.controller.start(null,{weight:'55',deductionWeight:''});const raw=j.controller.setInput('deductionWeight','2');await flush();
 await assert.rejects(j.controller.selectProduct(product('本')),{code:'FIELD_READING_UNIT_CONFLICT'});d.resolve();await raw;assert.equal(j.controller.getSnapshot().draft.deductionWeight,'2');
});
test('empty/zero deduction permits count master without converting deduction to zero',async()=>{
 for(const deductionWeight of ['', '0', '00.00','0.']){
  const h=setup();await h.controller.start(null,{weight:'3',deductionWeight});await h.controller.selectProduct(product('本'));
  assert.equal(h.controller.getSnapshot().draft.deductionWeight,deductionWeight);assert.equal(h.controller.getSnapshot().draft.unitCode,'本');
 }
});
test('recorded or authoritative parent source cannot be reselected',async()=>{
 const h=setup();await h.controller.start(product(),{weight:'55',deductionWeight:'2'});await h.controller.completeReading();const count=h.sent.length;
 await assert.rejects(h.controller.selectProduct(product('kg','9007199254740994')));assert.equal(h.sent.length,count);
 let authoritative=false;const j=setup({mutateView(v){if(authoritative){const r=v.readingSources.find(x=>x.lineId.startsWith('candidate-'));if(r)r.sourceStatus='AUTHORITATIVE';}}});
 await j.controller.start(null,initial);authoritative=true;await j.work.refresh();await assert.rejects(j.controller.selectProduct(product()));assert.equal(j.sent.length,2);
});
test('invalid raw kept until correction; formal producer preserves server INVALID_READING',async()=>{
 const h=setup({send(p,ack){if(p.requestKind==='producer')return {action:'completeReading',requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'INVALID_READING',changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null};return ack(p);}});
 await h.controller.start(null,{weight:'wrong',deductionWeight:''});await h.controller.selectProduct(product());await assert.rejects(h.controller.completeReading(),{code:'FIELD_INVALID_READING'});
 assert.equal(h.controller.getSnapshot().draft.weight,'wrong');await h.controller.setInput('weight','55');assert.equal(h.controller.getSnapshot().draft.weight,'55');
});
test('qualification fencing and original source barrier survive product selection',async()=>{
 const d=deferred();const h=setup({send:async(p,ack)=>{if(p.command.payload?.field==='itemId')await d.promise;return ack(p);}});
 await h.controller.start(null,initial);const pending=h.controller.selectProduct(product());await flush();h.controller.invalidate();d.resolve();await assert.rejects(pending);
 assert.equal(h.controller.getSnapshot().status,'inactive');assert.equal(h.controller.getSnapshot().draft.itemId,product().productId);assert.equal(h.sent.filter(p=>p.command.payload?.field==='unitCode').length,0);
 const j=setup({mutateView(v){const r=v.readingSources.find(x=>x.lineId.startsWith('candidate-'));if(r?.recordedSource)r.recordedSource.masterRevision='c'.repeat(64);}});
 await j.controller.start(null,{weight:'55',deductionWeight:'2'});await j.controller.selectProduct(product());await assert.rejects(j.controller.completeReading());assert.equal(j.controller.getSnapshot().error,'FIELD_READING_SNAPSHOT_FAILED');
});

test('late ACK for weight44 never overwrites latest local55 while successor still pending',async()=>{
 const first=deferred(),second=deferred(),firstEntered=deferred(),secondEntered=deferred();const h=setup({send:async(p,ack)=>{
  if(p.command.payload?.field==='weight'){
   (p.command.payload.value==='44'?firstEntered:secondEntered).resolve();
   await(p.command.payload.value==='44'?first.promise:second.promise);
  }
  return ack(p);
 }});
 await h.controller.start(null,initial);const a=h.controller.setInput('weight','44');await firstEntered.promise;
 const b=h.controller.setInput('weight','55');assert.equal(h.controller.getSnapshot().draft.weight,'55');
 first.resolve();await secondEntered.promise;assert.equal(h.controller.getSnapshot().draft.weight,'55');assert.equal(h.controller.getSnapshot().canRecord,false);
 assert.equal(h.sent.at(-1).command.payload.value,'55');second.resolve();await Promise.all([a,b]);assert.equal(h.controller.getSnapshot().draft.weight,'55');
});
test('unknown original preserves latest wrong/trailing raw locally and immutable query request',async()=>{
 let lost=true;const h=setup({send(p,ack){const r=ack(p);if(lost&&p.command.payload?.field==='weight'){lost=false;throw Error('lost');}return r;}});
 await h.controller.start(null,initial);await assert.rejects(h.controller.setInput('weight','44'));
 const original=h.sent.at(-1),before=structuredClone(original);await h.controller.setInput('weight','wrong');assert.equal(h.controller.getSnapshot().draft.weight,'wrong');
 await h.controller.setInput('weight','1000.');assert.equal(h.controller.getSnapshot().draft.weight,'1000.');assert.equal(h.controller.getSnapshot().status,'unknown');
 assert.equal(h.controller.getSnapshot().canRecord,false);assert.deepEqual(original,before);
 await h.controller.queryPending();assert.strictEqual(h.queries[0],original);assert.deepEqual(original,before);assert.equal(h.controller.getSnapshot().draft.weight,'1000.');
 assert.deepEqual(h.sent.filter(p=>p.command.payload?.field==='weight').map(p=>p.command.payload.value),['44','wrong','1000.']);
});
test('partial item/unit ACK never overwrites newest selection; original unknown query stays immutable',async()=>{
 const first=deferred();let hold=true,lost=true;
 const h=setup({send:async(p,ack)=>{
  if(hold&&p.command.payload?.field==='itemId'){hold=false;await first.promise;}
  const r=ack(p);if(lost&&p.command.payload?.field==='unitCode'){lost=false;throw Error('lost unit');}return r;
 }});
 await h.controller.start(null,{weight:'3',deductionWeight:'0'});
 const a=h.controller.selectProduct(product());await flush();
 const next={...product('本','9007199254740994'),masterRevision:'c'.repeat(64)},b=h.controller.selectProduct(next);
 assert.equal(h.controller.getSnapshot().draft.itemId,next.productId);assert.equal(h.controller.getSnapshot().draft.unitCode,'本');
 first.resolve();const results=await Promise.allSettled([a,b]);assert.ok(results.every(r=>r.status==='rejected'));
 const original=h.sent.at(-1),before=structuredClone(original);assert.equal(original.command.payload.value,'kg');
 assert.equal(h.controller.getSnapshot().draft.itemId,next.productId);assert.equal(h.controller.getSnapshot().draft.unitCode,'本');assert.equal(h.controller.getSnapshot().canRecord,false);
 await h.controller.queryPending();assert.strictEqual(h.queries[0],original);assert.deepEqual(original,before);
 assert.equal(h.controller.getSnapshot().draft.itemId,next.productId);assert.equal(h.controller.getSnapshot().draft.unitCode,'本');
 await h.controller.completeReading();assert.equal(h.sent.at(-1).command.payload.masterRevision,next.masterRevision);
});
// DT3 2026-10-13: 鉄くず (5%) → 銅A (0%) kept 5% and the PC got ¥503,500 instead of ¥530,000. A pick replaces the rate and the
// automatic fixed deduction with the new item's, like PC 開単 (buildProductPatchPure); a deduction typed by hand is kept.
test('changing the item replaces the dust rate and the automatic fixed deduction, keeps a typed deduction',async()=>{
 const iron={...product('kg','9007199254740995'),defaultDustRateRaw:'5',defaultWeightDeductionRaw:'12'};
 const copper={...product('kg','9007199254740996'),defaultDustRateRaw:'0',defaultWeightDeductionRaw:null};
 const h=setup();await h.controller.start(iron,initial);
 assert.equal(h.controller.getSnapshot().draft.dustRate,'5');assert.equal(h.controller.getSnapshot().draft.deductionWeight,'12');
 await h.controller.selectProduct(copper);
 assert.equal(h.controller.getSnapshot().draft.dustRate,'0');assert.equal(h.controller.getSnapshot().draft.deductionWeight,'0');
 const sent=h.sent.filter(p=>p.command.type==='inputChanged').map(p=>[p.command.payload.field,p.command.payload.value]);
 assert.deepEqual(sent.slice(-4),[['itemId',copper.productId],['unitCode','kg'],['deductionWeight','0'],['dustRate','0']]);
 await h.controller.setInput('deductionWeight','3');await h.controller.selectProduct(iron);
 assert.equal(h.controller.getSnapshot().draft.dustRate,'5');assert.equal(h.controller.getSnapshot().draft.deductionWeight,'3');
});
// A P3 (2026-10-13): a deduction typed by hand is kept even when it is 0 or the same as the automatic value (PC weightDeductionEdited).
test('a typed 0 or a typed value equal to the automatic one is kept when the item changes',async()=>{
 const iron={...product('kg','9007199254740995'),defaultDustRateRaw:'5',defaultWeightDeductionRaw:'12'};
 const copper={...product('kg','9007199254740996'),defaultDustRateRaw:'0',defaultWeightDeductionRaw:null};
 let h=setup();await h.controller.start(copper,initial);
 await h.controller.setInput('deductionWeight','0');await h.controller.selectProduct(iron);
 assert.equal(h.controller.getSnapshot().draft.deductionWeight,'0');
 h=setup();await h.controller.start(iron,initial);
 await h.controller.setInput('deductionWeight','12');await h.controller.selectProduct(copper);
 assert.equal(h.controller.getSnapshot().draft.deductionWeight,'12');
});

// 10-26 裁定 141: 品名未入力の行も記録できる（"" ・kg・番兵の版）。PC はそれを「品名未入力」と見せ、品名が入るまで印刷しない。
const Z='0'.repeat(64);
const nullUnassigned=v=>{for(const r of v.readingSources)if(r.recordedSource?.productId==='')r.recordedSource.productId=null;};
test('136: selectUnassigned records a weighed row with itemId "" / kg / zero revision (snapshot productId null)',async()=>{
 const h=setup({mutateView:nullUnassigned});await h.controller.start(null,{weight:'55',deductionWeight:'2'});
 assert.equal(h.controller.getSnapshot().canRecord,false);
 await h.controller.selectUnassigned();const s=h.controller.getSnapshot();
 assert.equal(s.draft.itemId,'');assert.equal(s.draft.unitCode,'kg');assert.equal(s.canRecord,true);
 assert.deepEqual(h.sent.filter(p=>p.command.type==='inputChanged').map(p=>[p.command.payload.field,p.command.payload.value]),[['itemId',''],['unitCode','kg']]);
 await h.controller.completeReading();const producer=h.sent.find(p=>p.requestKind==='producer');
 assert.equal(producer.command.payload.masterRevision,Z);assert.equal(h.controller.getSnapshot().status,'recorded');
});
test('136: start(UNASSIGNED_PRODUCT) appends "" / kg and can record at once; a fake revision is not unassigned',async()=>{
 const h=setup({mutateView:nullUnassigned});await h.controller.start(UNASSIGNED_PRODUCT,{weight:'55',deductionWeight:'0'});
 assert.deepEqual(h.sent[0].command.payload.inputs,{itemId:'',unitCode:'kg',weight:'55',deductionWeight:'0'});
 assert.equal(h.controller.getSnapshot().canRecord,true);await h.controller.completeReading();assert.equal(h.controller.getSnapshot().status,'recorded');
 const g=setup();await g.controller.start(null,initial);
 await assert.rejects(g.controller.selectProduct({...UNASSIGNED_PRODUCT,masterRevision:'b'.repeat(64)}));
});
test('136: assigning a product later keeps a hand-typed dust rate; an untouched one takes the product rate',async()=>{
 const iron={...product(),defaultDustRateRaw:'5'};
 const h=setup();await h.controller.start(UNASSIGNED_PRODUCT,{weight:'55',deductionWeight:'',dustRate:'3'});
 await h.controller.selectProduct(iron);assert.equal(h.controller.getSnapshot().draft.dustRate,'3');assert.equal(h.controller.getSnapshot().draft.itemId,iron.productId);
 const g=setup();await g.controller.start(UNASSIGNED_PRODUCT,{weight:'55',deductionWeight:'',dustRate:'0'});
 await g.controller.selectProduct(iron);assert.equal(g.controller.getSnapshot().draft.dustRate,'5');
});
test('136: switching a product back to 品名未入力 clears its automatic dust rate and fixed deduction',async()=>{
 const iron={...product(),defaultDustRateRaw:'5'};
 const h=setup();await h.controller.start(iron,{weight:'55',deductionWeight:''});
 assert.equal(h.controller.getSnapshot().draft.dustRate,'5');assert.equal(h.controller.getSnapshot().draft.deductionWeight,'12');
 await h.controller.selectUnassigned();const d=h.controller.getSnapshot().draft;
 assert.equal(d.itemId,'');assert.equal(d.unitCode,'kg');assert.equal(d.dustRate,'0');assert.equal(d.deductionWeight,'0');
});
test('136: a recorded 品名未入力 reading can be corrected to a real product',async()=>{
 const h=setup({mutateView:nullUnassigned});await h.controller.start(UNASSIGNED_PRODUCT,{weight:'55',deductionWeight:'0'});await h.controller.completeReading();
 await h.controller.beginCorrection(UNASSIGNED_PRODUCT);await h.controller.setInput('weight','60');assert.equal(h.controller.getSnapshot().canRecord,true);
 await h.controller.selectProduct(product());
 const s=h.controller.getSnapshot();assert.equal(s.draft.itemId,product().productId);assert.equal(s.canRecord,true);
});
test('ゴミ: start(GARBAGE_PRODUCT) appends gomi / kg with dust and deduction 0 and records with the garbage revision; a fake revision is refused',async()=>{
 const h=setup();await h.controller.start(GARBAGE_PRODUCT,{weight:'30',deductionWeight:'0',tareWeight:'5'});
 const inputs=h.sent[0].command.payload.inputs;
 assert.equal(inputs.itemId,'gomi');assert.equal(inputs.unitCode,'kg');assert.equal(inputs.weight,'30');assert.equal(inputs.tareWeight,'5');assert.equal(inputs.dustRate,'0');assert.equal(inputs.deductionWeight,'0');
 assert.equal(h.controller.getSnapshot().canRecord,true);
 // この擬似サーバは皮重つきの記録を作れない（measurementVersion を持たない）ので、送った記録の命令だけを見る
 await h.controller.completeReading().catch(()=>{});
 const producer=h.sent.find(p=>p.requestKind==='producer');assert.equal(producer.command.payload.masterRevision,'0'.repeat(63)+'1');
 const g=setup();await g.controller.start(null,initial);
 await assert.rejects(g.controller.selectProduct({...GARBAGE_PRODUCT,masterRevision:'b'.repeat(64)}));
});
