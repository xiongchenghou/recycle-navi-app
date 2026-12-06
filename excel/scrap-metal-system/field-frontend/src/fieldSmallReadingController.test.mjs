import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldSmallReadingController } from './fieldSmallReadingController.mjs';
import { openFieldRecoveryJournal } from './fieldRecoveryJournal.mjs';
import { createFieldReadingJournalLane } from './fieldReadingJournalLane.mjs';
import { createFieldWorkSequenceLane } from './fieldWorkSequenceLane.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';
const fixture=JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json',import.meta.url),'utf8')).result;
const product={productId:'9007199254740993',name:'銅',categoryId:null,category:null,unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'12',masterRevision:'b'.repeat(64)};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
function setup(options={}){
 let view=structuredClone(fixture),state={status:'ready',workId:view.workId,view},seq=0,ids=0,version=1,fence=1,cursor=20;const sent=[],prepared=[],queries=[],replays=[],listeners=new Set();
 const work={getSnapshot:()=>state,subscribe:f=>{listeners.add(f);return()=>listeners.delete(f);},observeWriteCursor(c){cursor=Math.max(cursor,c.seq);},async refresh(){
  const p=prepared.find(p=>['appendReading','reopenFieldPartOnNewGoods'].includes(p.command.type)),c=p?.command;if(c){
   const values={...c.payload.inputs};for(const r of sent)if(r.command.type==='inputChanged')values[r.command.payload.field]=r.command.payload.value;
   const done=sent.find(r=>r.command.type==='completeReading');
   view=structuredClone(fixture);view.atCursor=view.kernel.result.cursor={epoch:2,seq:cursor};view.kernel.result.state.seq=view.kernel.result.summary.seq=cursor;
   view.kernel.result.state.lines[c.lineId]={lineId:c.lineId,version,fence,readings:{[c.readingId]:{inputs:values,recorded:done?{readingId:c.readingId,value:53,unitCode:'kg',source:'small'}:null,createdByRequestId:c.requestId}}};
   view.kernel.result.leases.push({lineId:c.lineId,held:true,holderRef:'現場',expiresAtMs:view.kernel.result.leaseAsOfMs+60000});
   view.fieldState.sourceStates.push({lineId:c.lineId,rawLineVersion:version,latestSourceVersion:done?cursor:null,rawDirty:!done,pendingContext:null,coreGate:'UNADOPTED'});
   view.readingSources.push({lineId:c.lineId,readingId:c.readingId,currentLineVersion:version,sourceStatus:done?'AUTHORITATIVE':'UNRECORDED',recordedSource:done?{sourceVersion:cursor,sourceEpoch:2,sourceLineId:c.lineId,sourceLineVersion:version,productId:product.productId,source:'small',unitCode:'kg',masterRevision:product.masterRevision,grossDecimal:'55',deductionDecimal:'2'}:null});
   view.readingSources.sort((a,b)=>a.lineId<b.lineId?-1:a.lineId>b.lineId?1:a.readingId<b.readingId?-1:1);
   if(c.type==='reopenFieldPartOnNewGoods')view.fieldState.fieldPart={status:'weighing',version:2,changedAtCursor:{epoch:2,seq:cursor}};
  }
  if(options.mutateView)options.mutateView(view);state={...state,view};for(const f of listeners)f();
 }};
 const accepted=p=>{
  const c=p.command;cursor++;if(c.type==='inputChanged'||p.requestKind==='producer')version++;
  if(p.requestKind==='producer'&&c.type==='reopenFieldPartOnNewGoods')return {action:'reopenFieldPartOnNewGoods',requestId:p.requestId,workId:state.workId,outcome:'accepted',reasonCode:null,changed:true,cursor:{epoch:2,seq:cursor},affectedLines:[{lineId:c.lineId,lineVersion:version,fence}],recordedSources:[],tombstones:null,
   fieldState:{fieldPart:{status:'weighing',version:2,changedAtCursor:{epoch:2,seq:cursor}},sourceStates:[...fixture.fieldState.sourceStates,{lineId:c.lineId,rawLineVersion:version,latestSourceVersion:null,rawDirty:true,pendingContext:null,coreGate:'UNADOPTED'}]}};
  if(p.requestKind==='producer')return {action:'completeReading',requestId:p.requestId,workId:state.workId,outcome:'accepted',reasonCode:null,changed:true,cursor:{epoch:2,seq:cursor},affectedLines:[{lineId:c.lineId,lineVersion:version,fence}],recordedSources:[{readingId:c.readingId,sourceVersion:cursor,grossDecimal:'55',deductionDecimal:'2',unitCode:'kg'}],tombstones:null,fieldState:{fieldPart:{status:'weighing',version:1,changedAtCursor:{epoch:2,seq:20}},sourceStates:[{lineId:c.lineId,rawLineVersion:version,latestSourceVersion:cursor,rawDirty:false,pendingContext:null,coreGate:'UNADOPTED'}]}};
  return {requestId:p.requestId,workId:state.workId,outcome:'accepted',reasonCode:null,cursor:{epoch:2,seq:cursor},lineVersion:version,fence,...(p.requestKind==='lease'?{lease:{held:true,holderRef:'現場',expiresAtMs:1790985660000}}:{})};
 };
 const client={async prepare(kind,command){const p=Object.freeze({requestKind:kind,requestId:command.requestId,workId:state.workId,command:structuredClone(command),digest:'a'.repeat(64)});prepared.push(p);return p;},async send(p){sent.push(p);return options.send?options.send(p,accepted):accepted(p);},async replay(p){replays.push(p);return options.replay?options.replay(p,accepted):accepted(p);},async queryOutcome(p){queries.push(p);return options.query?options.query(p,accepted):accepted(p);}};
 const controller=createFieldSmallReadingController({client,workController:work,allocateId:()=>`${options.idPrefix??'new'}-${++ids}`,allocateClientSeq:options.allocateClientSeq??(()=>seq++),...(options.canWrite?{canWrite:options.canWrite}:{}),...(options.persistence?{persistence:options.persistence}:{}),...(options.sequenceTurn?{sequenceTurn:options.sequenceTurn}:{}),...(options.now?{now:options.now}:{})});
 return {controller,sent,prepared,queries,replays,work,accepted,getView:()=>view};
}
const initial={weight:'',deductionWeight:'0'};
test('a private shared sequence turn owns preparation through result settlement instead of using the memory allocator',async()=>{
 const events=[];let seq=40,held=false;
 const h=setup({allocateClientSeq(){throw Error('memory allocator used');},async sequenceTurn(operation){held=true;events.push('enter');try{return await operation(seq++);}finally{events.push('release');held=false;}},
  persistence:{async markResolved(){assert.equal(held,true);events.push('known');},async settle(){assert.equal(held,true);events.push('settled');}}});
 await h.controller.start(product,initial);await h.controller.setInput('weight','12.');
 assert.deepEqual(h.prepared.map(p=>p.command.clientSeq),[40,41,42]);
 assert.deepEqual(events,['enter','known','settled','release','enter','known','settled','release','enter','known','settled','release']);
});
test('a queued sequence turn cannot prepare after the original reading controller is invalidated',async()=>{
 const entered=deferred(),release=deferred();
 const h=setup({async sequenceTurn(operation){entered.resolve();await release.promise;return operation(40);}});
 const pending=h.controller.start(product,initial);await Promise.race([entered.promise,pending.then(()=>assert.fail('sequence turn bypassed'))]);assert.equal(h.prepared.length,0);
 h.controller.invalidate();release.resolve();await assert.rejects(pending);assert.equal(h.prepared.length,0);assert.equal(h.sent.length,0);
});
test('unknown original lookup does not allocate a new sequence turn or reprepare the business request',async()=>{
 let lose=false,turns=0,seq=40;
 const h=setup({async sequenceTurn(operation){turns++;return operation(seq++);},async send(p,ack){if(lose)throw Error('lost');return ack(p);}});
 await h.controller.start(product,initial);lose=true;await assert.rejects(h.controller.setInput('weight','55.6'));
 const original=h.sent.at(-1),prepared=h.prepared.length,before=turns;await h.controller.setInput('weight','55.7');
 assert.equal(turns,before);lose=false;await h.controller.queryPending();
 assert.strictEqual(h.queries[0],original);assert.equal(h.sent.filter(p=>p===original).length,1);
 // The original lookup itself uses no turn; only fresh lease and captured next
 // intent may subsequently allocate once the known whole view has settled.
 assert.equal(turns,before+2);assert.equal(h.prepared.length,prepared+2);
 assert.equal(original.command.clientSeq,42);
});
test('per-key intent is durably accepted before preparing any business command, with the original stable IDs',async()=>{
 const entered=deferred(),d=deferred(),intents=[];let h;
 assert.doesNotThrow(()=>{h=setup({persistence:{async saveIntent(value){intents.push(value);entered.resolve();await d.promise;},async markResolved(){},async settle(){}}});});
 const start=h.controller.start(product,initial);await entered.promise;
 assert.equal(h.prepared.length,0);assert.deepEqual(intents[0].intent.raw,{itemId:product.productId,unitCode:'kg',weight:'',deductionWeight:product.defaultWeightDeductionRaw});
 assert.deepEqual(intents[0].identity,{workId:fixture.workId,lineId:'new-1',readingId:'new-2'});
 assert.equal(intents[0].intent.revision,1);d.resolve();await start;
 await h.controller.setInput('weight','12.');assert.equal(intents[1].intent.raw.weight,'12.');assert.equal(intents[1].intent.revision,2);
 assert.deepEqual(intents[1].identity,intents[0].identity);
});
test('raw edits while original outcome is unknown still persist latest intention without another POST',async()=>{
 const intents=[];let lose=false,h;
 assert.doesNotThrow(()=>{h=setup({send:async(p,ack)=>{if(lose)throw Error('lost');return ack(p);},persistence:{async saveIntent(v){intents.push(v);},async markResolved(){},async settle(){}}});});
 await h.controller.start(product,initial);lose=true;await assert.rejects(h.controller.setInput('weight','55.6'));
 const original=h.sent.at(-1),before=h.sent.length;await h.controller.setInput('weight','55.7');
 assert.equal(intents.at(-1).intent.raw.weight,'55.7');assert.equal(h.sent.length,before);assert.strictEqual(h.sent.at(-1),original);
 assert.equal(h.controller.getSnapshot().status,'unknown');assert.equal(h.controller.getSnapshot().draft.weight,'55.7');
});
test('intent storage failure retains visible input and blocks dispatch instead of silently dropping a key',async()=>{
 let fail=false,h;assert.doesNotThrow(()=>{h=setup({persistence:{async saveIntent(){if(fail)throw Error('private disk details');},async markResolved(){},async settle(){}}});});
 await h.controller.start(product,initial);fail=true;const before=h.sent.length;await assert.rejects(h.controller.setInput('weight','12.'));
 assert.equal(h.sent.length,before);assert.equal(h.controller.getSnapshot().draft.weight,'12.');assert.equal(h.controller.getSnapshot().status,'blocked');
 assert.equal(h.controller.getSnapshot().error,'FIELD_READING_PERSISTENCE_FAILED');assert.equal(h.controller.hasPending(),true);
 await assert.rejects(h.controller.setInput('weight','99'));assert.equal(h.sent.length,before);
});
test('rapid keystrokes serialize original intent snapshots without replacing their intermediate raw values',async()=>{
 const entered=deferred(),d=deferred(),values=[];let h;
 assert.doesNotThrow(()=>{h=setup({persistence:{async saveIntent(v){values.push(v.intent.raw.weight);if(v.intent.raw.weight==='1'){entered.resolve();await d.promise;}},async markResolved(){},async settle(){}}});});
 await h.controller.start(product,initial);const before=h.sent.length,a=h.controller.setInput('weight','1');await entered.promise;
 const b=h.controller.setInput('weight','12.'),c=h.controller.setInput('weight','');assert.equal(h.sent.length,before);
 assert.equal(h.controller.getSnapshot().draft.weight,'');d.resolve();await Promise.all([a,b,c]);
 assert.deepEqual(values,['','1','12.','']);assert.deepEqual(h.sent.slice(before).map(p=>p.command.payload.value),['1','12.','']);
});
test('failed latest-intent save while ACK is unknown preserves original query but never sends queued edits',async()=>{
 let lose=false;const h=setup({send:async(p,ack)=>{if(lose)throw Error('lost');return ack(p);},persistence:{async saveIntent(v){if(v.intent.raw.weight==='55.7')throw Error('disk');},async markResolved(){},async settle(){}}});
 await h.controller.start(product,initial);lose=true;await assert.rejects(h.controller.setInput('weight','55.6'));
 const original=h.sent.at(-1),count=h.sent.length;await assert.rejects(h.controller.setInput('weight','55.7'));
 assert.equal(h.controller.getSnapshot().status,'unknown');assert.equal(h.controller.getSnapshot().canEdit,false);
 await assert.rejects(h.controller.queryPending());assert.strictEqual(h.queries[0],original);assert.equal(h.sent.length,count);
 assert.equal(h.controller.getSnapshot().status,'blocked');assert.equal(h.controller.getSnapshot().draft.weight,'55.7');
});
test('invalidating during intent commit cannot open a late prepared command or resurrect the editor',async()=>{
 const entered=deferred(),d=deferred();const h=setup({persistence:{async saveIntent(){entered.resolve();await d.promise;},async markResolved(){},async settle(){}}});
 const start=h.controller.start(product,initial);await entered.promise;h.controller.invalidate();d.resolve();await assert.rejects(start);
 assert.equal(h.prepared.length,0);assert.equal(h.controller.getSnapshot().status,'inactive');assert.equal(h.controller.getSnapshot().draft.itemId,product.productId);
});
test('persistent known-result barrier completes before original clears or another command prepares',async()=>{
 const d=deferred(),events=[];let first=true;
 const h=setup({persistence:{async markResolved(p,r){events.push(['known',p.requestId,r.outcome]);if(first){first=false;await d.promise;}},async settle(p,v){events.push(['settled',p.requestId,v.workId]);}}});
 const start=h.controller.start(product,initial);for(let i=0;i<8;i++)await new Promise(r=>setImmediate(r));
 assert.equal(h.prepared.length,1);assert.equal(h.controller.hasPending(),true);assert.equal(h.controller.getSnapshot().canRecord,false);
 d.resolve();await start;assert.deepEqual(events.map(e=>e[0]),['known','settled','known','settled']);
 assert.equal(events[0][1],h.prepared[0].requestId);assert.equal(events[1][2],fixture.workId);
});
test('failed known-result persistence keeps the original queryable and cannot POST the next intention',async()=>{
 let fail=true;const originals=[];const h=setup({persistence:{async markResolved(p){originals.push(p);if(fail)throw Error('disk');},async settle(){}}});
 await assert.rejects(h.controller.start(product,initial));assert.equal(h.controller.getSnapshot().status,'unknown');assert.equal(h.sent.length,1);
 await h.controller.setInput('weight','55');assert.equal(h.sent.length,1);fail=false;await h.controller.queryPending();
 assert.strictEqual(h.queries[0],h.sent[0]);assert.strictEqual(originals[0],originals[1]);assert.equal(h.sent.filter(p=>p===originals[0]).length,1);
 assert.equal(h.controller.getSnapshot().draft.weight,'55');assert.equal(h.controller.getSnapshot().status,'ready');
});
test('failed whole-view settle is refresh-only, retaining known result instead of querying or re-sending',async()=>{
 let fail=true;const settled=[],known=[];const h=setup({persistence:{async markResolved(p){known.push(p);},async settle(p){settled.push(p);if(fail)throw Error('disk');}}});
 await assert.rejects(h.controller.start(product,initial));assert.equal(h.controller.getSnapshot().status,'blocked');assert.equal(h.sent.length,1);
 await assert.rejects(h.controller.queryPending());fail=false;await h.controller.refresh();
 assert.strictEqual(settled[0],settled[1]);assert.equal(known.filter(p=>p===settled[0]).length,1);assert.equal(h.queries.length,0);
 assert.equal(h.sent.filter(p=>p===settled[0]).length,1);assert.equal(h.controller.getSnapshot().status,'ready');
});
test('persistent raw input settles every accepted intermediate value before the next dispatch',async()=>{
 const values=[];const h=setup({persistence:{async markResolved(){},async settle(p,v){if(p.command.type==='inputChanged')values.push([p.command.payload.value,v.kernel.result.state.lines[p.command.lineId].readings[p.command.readingId].inputs.weight]);}}});
 await h.controller.start(product,initial);for(const value of ['12.','wrong',''])await h.controller.setInput('weight',value);
 assert.deepEqual(values,[['12.','12.'],['wrong','wrong'],['','']]);
});
test('asynchronous durable sequence allocation is awaited instead of resetting or passing a Promise as clientSeq',async()=>{
 let seq=40;const h=setup({allocateClientSeq:async()=>seq++});await h.controller.start(product,initial);await h.controller.setInput('weight','55');
 assert.deepEqual(h.prepared.map(p=>p.command.clientSeq),[40,41,42]);
});
test('late successful persistence after controller invalidation cannot settle or dispatch another request',async()=>{
 const entered=deferred(),d=deferred();let settlements=0;
 const h=setup({persistence:{async markResolved(){entered.resolve();await d.promise;},async settle(){settlements++;}}});
 const start=h.controller.start(product,initial);await entered.promise;h.controller.invalidate();d.resolve();await assert.rejects(start);
 assert.equal(h.prepared.length,1);assert.equal(settlements,0);assert.equal(h.controller.getSnapshot().status,'inactive');
});
test('persistent correctable producer rejection is quarantined without another write or clearing the latest draft',async()=>{
 const known=[];const h=setup({send:async(p,ack)=>p.requestKind==='producer'?{action:'completeReading',requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'INVALID_READING',changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null}:ack(p),persistence:{async markResolved(p,r){known.push([p,r]);},async settle(){}}});
 await h.controller.start(product,initial);await h.controller.setInput('weight','wrong');await assert.rejects(h.controller.completeReading());
 const count=h.sent.length;await assert.rejects(h.controller.setInput('weight','55'));assert.equal(h.sent.length,count);
 assert.equal(known.at(-1)[1].reasonCode,'INVALID_READING');assert.equal(h.controller.getSnapshot().draft.weight,'wrong');assert.equal(h.controller.getSnapshot().status,'blocked');
});
test('actual journal composes append, shared durable seq, intermediate raw, fresh lease and immutable completion',async()=>{
 const binding={apiBaseUrl:'http://127.0.0.1:5992/api',mode:'TEST',principalKind:'FIELD_TERMINAL',principalId:'11111111-1111-4111-8111-111111111111',deviceKey:'fd_22222222-2222-4222-8222-222222222222',qualificationId:'33333333-3333-4333-8333-333333333333',shiftId:'44444444-4444-4444-8444-444444444444'};
 const idb=makeIdbDouble(),journal=await openFieldRecoveryJournal({indexedDB:idb,owner:{binding,assertActive(){}}});
 let h,lane;const identity=()=>({workId:fixture.workId,lineId:h.controller.getSnapshot().lineId,readingId:h.controller.getSnapshot().readingId});
 const getLane=()=>lane??=createFieldReadingJournalLane({journal,identity:identity()});
 const sequence=createFieldWorkSequenceLane({journal,workId:fixture.workId,requireExisting:false});
 h=setup({sequenceTurn:operation=>sequence.run(operation),allocateClientSeq(){throw Error('memory allocation forbidden');},async send(p,accepted){
  await getLane().beforeDispatch(p);return accepted(p);
 },persistence:{saveIntent:value=>getLane().persistence.saveIntent(value),markResolved:(p,result)=>getLane().persistence.markResolved(p,result),settle:(p,view)=>getLane().persistence.settle(p,view)}});
 try{
  await h.controller.start(product,initial);for(const value of ['12.','','55'])await h.controller.setInput('weight',value);
  await h.controller.setInput('deductionWeight','2');await h.controller.completeReading();
  assert.equal(h.controller.getSnapshot().status,'recorded');assert.deepEqual(h.prepared.map(p=>p.command.clientSeq),[0,1,2,3,4,5,6,7]);
  const row=await journal.read(identity());assert.equal(row.original,null);assert.equal(row.acceptedRaw.weight,'55');assert.equal(row.latestIntent.raw.weight,'55');assert.equal(row.latestIntent.revision,5);assert.equal(await journal.readNextSeq(fixture.workId),8);
  assert.equal((await journal.readOperation(h.prepared[2])).prepared.command.payload.value,'12.');
  assert.equal((await journal.readOperation(h.prepared.at(-1))).result.recordedSources[0].deductionDecimal,'2');
 }finally{journal.close();}
});
test('actual reading lane preserves rapid edits during an in-flight ACK and settles each original without CAS races',async()=>{
 const binding={apiBaseUrl:'http://127.0.0.1:5992/api',mode:'TEST',principalKind:'FIELD_TERMINAL',principalId:'11111111-1111-4111-8111-111111111111',deviceKey:'fd_22222222-2222-4222-8222-222222222222',qualificationId:'33333333-3333-4333-8333-333333333333',shiftId:'44444444-4444-4444-8444-444444444444'};
 const journal=await openFieldRecoveryJournal({indexedDB:makeIdbDouble(),owner:{binding,assertActive(){}}});
 const entered=deferred(),release=deferred();let h,lane;
 const identity=()=>({workId:fixture.workId,lineId:h.controller.getSnapshot().lineId,readingId:h.controller.getSnapshot().readingId});
 const getLane=()=>lane??=createFieldReadingJournalLane({journal,identity:identity()});
 const sequence=createFieldWorkSequenceLane({journal,workId:fixture.workId,requireExisting:false});
 h=setup({sequenceTurn:operation=>sequence.run(operation),allocateClientSeq(){throw Error('memory allocation forbidden');},async send(p,accepted){
  await getLane().beforeDispatch(p);if(p.command.type==='inputChanged'&&p.command.payload.value==='1'){entered.resolve();await release.promise;}return accepted(p);
 },persistence:{saveIntent:v=>getLane().persistence.saveIntent(v),markResolved:(p,r)=>getLane().persistence.markResolved(p,r),settle:(p,v)=>getLane().persistence.settle(p,v)}});
 try{
  await h.controller.start(product,initial);const a=h.controller.setInput('weight','1');await entered.promise;
  const b=h.controller.setInput('weight','12.'),c=h.controller.setInput('weight','');release.resolve();await Promise.all([a,b,c]);
  assert.equal(h.controller.getSnapshot().status,'ready');assert.equal(h.controller.getSnapshot().draft.weight,'');
  const row=await journal.read(identity());assert.equal(row.original,null);assert.equal(row.acceptedRaw.weight,'');assert.equal(row.latestIntent.raw.weight,'');assert.equal(row.latestIntent.revision,4);
  assert.deepEqual(h.prepared.map(p=>p.command.clientSeq),[0,1,2,3,4]);assert.equal(await journal.readNextSeq(fixture.workId,{requireExisting:true}),5);
  assert.deepEqual(h.prepared.slice(2).map(p=>p.command.payload.value),['1','12.','']);
  assert.equal((await journal.readOperation(h.prepared[3])).view.kernel.result.state.lines[row.lineId].readings[row.readingId].inputs.weight,'12.');
 }finally{release.resolve();journal.close();}
});
test('a retained inactive reading rejects stale raw/product/complete handlers without dispatch or draft mutation',async()=>{
 let enabled=true;const h=setup({canWrite:()=>enabled});await h.controller.start(product,initial);
 await h.controller.setInput('weight','55');const before=h.controller.getSnapshot(),count=h.prepared.length;enabled=false;
 await assert.rejects(h.controller.setInput('weight','99'),{code:'FIELD_READING_UNAVAILABLE'});
 await assert.rejects(h.controller.selectProduct({...product,productId:'2'}),{code:'FIELD_READING_UNAVAILABLE'});
 await assert.rejects(h.controller.completeReading(),{code:'FIELD_READING_UNAVAILABLE'});
 assert.equal(h.prepared.length,count);assert.deepEqual(h.controller.getSnapshot().draft,before.draft);
 enabled=true;await h.controller.setInput('weight','56');assert.equal(h.controller.getSnapshot().draft.weight,'56');
});
test('unqualified presentation ownership cannot append a retained controller or consume a request sequence',async()=>{
 const h=setup({canWrite:()=>false});await assert.rejects(h.controller.start(product,initial),{code:'FIELD_READING_UNAVAILABLE'});
 assert.equal(h.prepared.length,0);assert.equal(h.controller.getSnapshot().lineId,null);
});
test('resuming a retained draft checks its original full source and obtains a fresh lease without another append',async()=>{
 const h=setup();await h.controller.start(product,initial);await h.controller.setInput('weight','55');
 const identity=h.controller.getSnapshot(),count=h.prepared.length;
 assert.equal(typeof h.controller.resume,'function');await h.controller.resume();
 assert.equal(h.prepared.length,count+1);assert.equal(h.prepared.at(-1).requestKind,'lease');assert.equal(h.prepared.at(-1).command.action,'acquire');
 assert.equal(h.prepared.filter(p=>p.command.type==='appendReading').length,1);
 assert.deepEqual([h.controller.getSnapshot().lineId,h.controller.getSnapshot().readingId,h.controller.getSnapshot().draft.weight],
  [identity.lineId,identity.readingId,'55']);
});
test('retained source mismatch blocks resume before obtaining another lease or rewriting input',async()=>{
 let mismatch=false;const h=setup({mutateView:v=>{if(mismatch)for(const [id,line] of Object.entries(v.kernel.result.state.lines))
  if(id.startsWith('new-'))Object.values(line.readings)[0].inputs.weight='foreign';}});
 await h.controller.start(product,initial);await h.controller.setInput('weight','55');const count=h.prepared.length;mismatch=true;
 assert.equal(typeof h.controller.resume,'function');await assert.rejects(h.controller.resume());
 assert.equal(h.prepared.length,count);assert.equal(h.controller.getSnapshot().draft.weight,'55');assert.equal(h.controller.getSnapshot().status,'blocked');
});
test('start makes one small reading, observes creation floor, then obtains a fresh server lease before raw writes',async()=>{
 const h=setup();await h.controller.start(product,initial);
 assert.deepEqual(h.prepared.map(p=>p.requestKind),['line','lease']);
 assert.equal(h.prepared[0].command.type,'appendReading');assert.equal(h.prepared[0].command.payload.createLine,true);
 // 品目の固定控除 kg は PC 開単と同じく初期値として入る（大王 2026-09-29「% と kg を同時に」・2026-10-13 外場も同じ入力）
 assert.equal(h.prepared[0].command.payload.inputs.deductionWeight,product.defaultWeightDeductionRaw);
 assert.equal(h.prepared[1].command.action,'acquire');assert.equal(h.controller.getSnapshot().canRecord,true);
});
test('a write is never sent on a lease about to lapse: renewed first when near its end, taken afresh once lapsed; a fresh one goes as before',async()=>{
 // DT3 2026-10-13: back on a row ~50 s later, taking the lease back renewed nothing; the item change went out with 8 s left, was refused
 // LEASE_EXPIRED and froze the car. A sleeping screen lets the lease lapse the same way.
 const expires=1790985660000;
 for(const [left,later,expect] of [[8000,0,['lease:renew']],[59000,0,[]],[59000,70000,['lease:acquire']],[59000,0,[]]]){
  let at=expires-left;const h=setup({now:()=>at});await h.controller.start(product,initial);at+=later;await h.controller.setInput('weight','12');
  const kinds=h.sent.map(p=>p.requestKind+':'+(p.command.action??p.command.type));
  assert.deepEqual(kinds.slice(1,-1).slice(1),expect,`${left} ms left, ${later} ms later`);
  assert.equal(kinds.at(-1),'line:inputChanged');assert.equal(h.controller.getSnapshot().status,'ready');
 }
 // A clock far from the server's (the reply looks expired or far ahead) is not judged by: the fixed renewal cadence, as before.
 const h=setup({now:()=>expires+600000});await h.controller.start(product,initial);await h.controller.setInput('weight','12');
 assert.deepEqual(h.sent.map(p=>p.requestKind),['line','lease','line']);
});
test('each intermediate and empty raw edit is captured on the same reading, never another append or Number conversion',async()=>{
 const h=setup();await h.controller.start(product,initial);
 for(const value of ['1','1000.','wrong','','\u0000'])await h.controller.setInput('weight',value);
 assert.equal(h.sent.filter(p=>p.command.type==='appendReading').length,1);
 assert.deepEqual(h.sent.filter(p=>p.command.type==='inputChanged').map(p=>p.command.payload.value),['1','1000.','wrong','','\u0000']);
 assert.equal(new Set(h.sent.map(p=>p.command.readingId).filter(Boolean)).size,1);
 assert.equal(h.controller.getSnapshot().draft.weight,'\u0000');
});
test('edits during pending creation retain original order and do not issue raw before the fresh lease',async()=>{
 const d=deferred();let first=true;const h=setup({send:async(p,ack)=>{if(first){first=false;await d.promise;}return ack(p);}});
 const begin=h.controller.start(product,initial);const a=h.controller.setInput('weight','55'),b=h.controller.setInput('deductionWeight','2');
 assert.equal(h.controller.getSnapshot().draft.weight,'55');d.resolve();await Promise.all([begin,a,b]);
 assert.deepEqual(h.sent.map(p=>p.requestKind==='lease'?'acquire':p.command.type),['appendReading','acquire','inputChanged','inputChanged']);
});
test('lost raw response keeps its original instance and stops subsequent dispatch; original query resumes the queued raw',async()=>{
 let lose=true;const h=setup({send:async(p,ack)=>{if(p.command.type==='inputChanged'&&lose){lose=false;throw Error('private key');}return ack(p);}});
 await h.controller.start(product,initial);await assert.rejects(h.controller.setInput('weight','55'));
 const original=h.sent.at(-1);await h.controller.setInput('deductionWeight','2');assert.equal(h.sent.at(-1),original);
 assert.equal(h.controller.getSnapshot().status,'unknown');assert.equal(h.controller.getSnapshot().canRecord,false);
 await h.controller.queryPending();assert.strictEqual(h.queries[0],original);assert.equal(h.sent.filter(p=>p===original).length,1);
 assert.equal(h.controller.getSnapshot().draft.deductionWeight,'2');assert.equal(h.controller.getSnapshot().status,'ready');
});
test('query still unknown retains draft and queue and cannot complete or create another reading',async()=>{
 const h=setup({send:async()=>{throw Error('lost');},query:async p=>({requestId:p.requestId,workId:p.workId,outcome:'unknown',reasonCode:'RESULT_UNKNOWN',cursor:null,lineVersion:null,fence:null})});
 await assert.rejects(h.controller.start(product,initial));await h.controller.queryPending();
 assert.equal(h.controller.getSnapshot().status,'unknown');assert.equal(h.prepared.length,1);
 await assert.rejects(h.controller.completeReading());await assert.rejects(h.controller.start(product,initial));
});
test('same holderRef and creation marker do not prove ownership: a fresh acquire rejection blocks without any raw send',async()=>{
 const h=setup({send:async(p,ack)=>p.requestKind==='lease'?{requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'LEASE_HELD',cursor:null,lineVersion:null,fence:null,lease:null}:ack(p)});
 await assert.rejects(h.controller.start(product,initial));assert.equal(h.controller.getSnapshot().status,'blocked');
 await assert.rejects(h.controller.setInput('weight','55'));assert.equal(h.sent.length,2);
});
test('wrong creation marker or stale snapshot never releases the queued raw',async()=>{
 for(const mutateView of [v=>{for(const [id,l]of Object.entries(v.kernel.result.state.lines))if(id.startsWith('new-'))Object.values(l.readings)[0].createdByRequestId='foreign';},v=>{v.atCursor.seq=0;}]){
  const h=setup({mutateView});await assert.rejects(h.controller.start(product,initial));
  assert.equal(h.sent.length,1);assert.equal(h.controller.getSnapshot().canRecord,false);
 }
});
test('line, fresh lease, raw, renew and producer share one monotonically allocated sequence space',async()=>{
 const h=setup();await h.controller.start(product,initial);await h.controller.setInput('weight','55');await h.controller.setInput('deductionWeight','2');await h.controller.completeReading();
 assert.deepEqual(h.prepared.map(p=>p.command.clientSeq),[0,1,2,3,4,5]);
 assert.deepEqual(h.prepared.slice(-2).map(p=>p.requestKind),['lease','producer']);
 assert.equal(h.prepared.at(-2).command.action,'renew');assert.equal(h.prepared.at(-1).command.payload.masterRevision,product.masterRevision);
 assert.equal(h.controller.getSnapshot().canRecord,false);assert.equal(h.controller.getSnapshot().draft.weight,'55');
});
test('lease result recovered by query is not fresh ownership proof and requires another new acquire request',async()=>{
 let lose=true;const h=setup({send:async(p,ack)=>{if(p.requestKind==='lease'&&lose){lose=false;throw Error('lost lease');}return ack(p);}});
 await assert.rejects(h.controller.start(product,initial));const old=h.sent.at(-1);await h.controller.setInput('weight','55');await h.controller.queryPending();
 assert.strictEqual(h.queries[0],old);const leases=h.sent.filter(p=>p.requestKind==='lease');assert.equal(leases.length,2);
 assert.notEqual(leases[1].requestId,old.requestId);assert.ok(h.sent.indexOf(leases[1])<h.sent.findIndex(p=>p.command.type==='inputChanged'));
});
test('confirmed business rejection preserves the failed draft and does not resend or silently rebase',async()=>{
 const h=setup({send:async(p,ack)=>p.command.type==='inputChanged'?{requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'VERSION_CONFLICT',cursor:null,lineVersion:null,fence:null}:ack(p)});
 await h.controller.start(product,initial);await assert.rejects(h.controller.setInput('weight','55'));assert.equal(h.controller.getSnapshot().status,'blocked');
 assert.equal(h.controller.getSnapshot().draft.weight,'55');await assert.rejects(h.controller.queryPending());assert.equal(h.sent.length,3);
});
test('accepted record is not claimed locally until complete v2 source matches the reported immutable original',async()=>{
 const h=setup({mutateView:v=>{const r=v.readingSources.find(r=>r.lineId.startsWith('new-'));if(r?.recordedSource)r.recordedSource.grossDecimal='999';}});
 await h.controller.start(product,initial);await h.controller.setInput('weight','55');await h.controller.setInput('deductionWeight','2');
 await assert.rejects(h.controller.completeReading());assert.equal(h.controller.getSnapshot().canRecord,false);assert.notEqual(h.controller.getSnapshot().status,'ready');
});
test('invalidated controller fences late replies and retains local draft without claiming server revocation',async()=>{
 const d=deferred(),entered=deferred();const h=setup({send:async(p,ack)=>{entered.resolve();await d.promise;return ack(p);}});const pending=h.controller.start(product,initial);
 await entered.promise;h.controller.invalidate();d.resolve();await assert.rejects(pending);
 assert.equal(h.controller.getSnapshot().status,'inactive');assert.equal(h.controller.getSnapshot().draft.itemId,product.productId);
 assert.equal(h.sent.length,1);await assert.rejects(h.controller.setInput('weight','1'));
});
test('a reviewing work, missing unit or malformed raw may not start a new line; a field part marked complete no longer blocks (nothing is locked after sending)',async()=>{
 for(const mutateView of [v=>{v.kernel.result.state.lifecycle='reviewing';}]){
  const h=setup();mutateView(h.work.getSnapshot().view);await assert.rejects(h.controller.start(product,initial));assert.equal(h.sent.length,0);
 }
 {const h=setup();h.work.getSnapshot().view.fieldState.fieldPart.status='complete';await assert.rejects(h.controller.start(null,initial),{code:'FIELD_READING_ITEM_REQUIRED'});assert.equal(h.sent.length,0,'a blank first reading is never sent after 送出');}
 const h=setup();await assert.rejects(h.controller.start({...product,unitCode:null,unitState:'UNRESOLVED'},initial));
 await assert.rejects(h.controller.start(product,{weight:'\ud800',deductionWeight:'0'}));assert.equal(h.sent.length,0);
});
test('public draft is independent frozen and failure details or credentials never leak',async()=>{
 const h=setup({send:async()=>{throw Error('field1.secret private');}}),input={...initial};await assert.rejects(h.controller.start(product,input));input.weight='edited';
 const s=h.controller.getSnapshot();assert.ok(Object.isFrozen(s)&&Object.isFrozen(s.draft));assert.equal(s.draft.weight,'');assert.ok(!JSON.stringify(s).includes('secret'));
 assert.deepEqual(Object.keys(s).sort(),['canEdit', 'canRecord', 'correcting', 'draft', 'error', 'lineId', 'pendingCount', 'readingId', 'status', 'unknownQueries']);
});

test('an in-flight complete cannot accept another raw edit which would silently change the recorded original',async()=>{
 const d=deferred();const h=setup({send:async(p,ack)=>{if(p.requestKind==='producer')await d.promise;return ack(p);}});
 await h.controller.start(product,initial);await h.controller.setInput('weight','55');await h.controller.setInput('deductionWeight','2');
 const recording=h.controller.completeReading();await assert.rejects(h.controller.setInput('weight','99'));d.resolve();await recording;
 assert.equal(h.controller.getSnapshot().draft.weight,'55');assert.equal(h.sent.filter(p=>p.command.payload?.value==='99').length,0);
});

test('invalid reading rejection permits raw correction with a fresh sequence, without replaying failed producer key',async()=>{
 let reject=true;const h=setup({send:async(p,ack)=>{if(p.requestKind==='producer'&&reject){reject=false;return {action:'completeReading',requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'INVALID_READING',changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null};}return ack(p);}});
 await h.controller.start(product,initial);await h.controller.setInput('weight','wrong');await assert.rejects(h.controller.completeReading());
 assert.equal(h.controller.getSnapshot().status,'error');const failed=h.sent.at(-1);await h.controller.setInput('weight','55');await h.controller.setInput('deductionWeight','2');await h.controller.completeReading();
 assert.notEqual(h.sent.at(-1).requestId,failed.requestId);assert.equal(h.sent.filter(p=>p===failed).length,1);assert.equal(h.controller.getSnapshot().draft.weight,'55');
});

test('public canEdit distinguishes raw unknown drafts from an unknown immutable recording outcome',async()=>{
 const h=setup({send:async(p,ack)=>{if(p.requestKind==='producer')throw Error('lost');return ack(p);}});
 await h.controller.start(product,initial);await h.controller.setInput('weight','55');await h.controller.setInput('deductionWeight','2');
 await assert.rejects(h.controller.completeReading());assert.equal(h.controller.getSnapshot().status,'unknown');assert.equal(h.controller.getSnapshot().canEdit,false);
 await assert.rejects(h.controller.setInput('weight','99'));assert.equal(h.controller.getSnapshot().draft.weight,'55');
});

test('a known accepted record with failed source read recovers by readonly refresh, never a second producer',async()=>{
 let corrupt=true;const h=setup({mutateView:v=>{const r=v.readingSources.find(r=>r.lineId.startsWith('new-'));if(corrupt&&r?.recordedSource)r.recordedSource.grossDecimal='999';}});
 await h.controller.start(product,initial);await h.controller.setInput('weight','55');await h.controller.setInput('deductionWeight','2');await assert.rejects(h.controller.completeReading());
 assert.equal(typeof h.controller.refresh,'function');corrupt=false;await h.controller.refresh();
 assert.equal(h.sent.filter(p=>p.requestKind==='producer').length,1);assert.equal(h.controller.getSnapshot().status,'recorded');assert.equal(h.controller.getSnapshot().canEdit,false);
});

test('failed creation barrier resumes with its accepted identity and fresh acquire, not another append',async()=>{
 let corrupt=true;const h=setup({mutateView:v=>{if(corrupt)for(const [id,l]of Object.entries(v.kernel.result.state.lines))if(id.startsWith('new-'))Object.values(l.readings)[0].createdByRequestId='foreign';}});
 await assert.rejects(h.controller.start(product,initial));assert.equal(typeof h.controller.refresh,'function');corrupt=false;await h.controller.refresh();
 assert.equal(h.sent.filter(p=>p.command.type==='appendReading').length,1);assert.equal(h.sent.filter(p=>p.requestKind==='lease').length,1);assert.equal(h.controller.getSnapshot().canRecord,true);
});

test('matching decimals alone cannot confirm a source for a different product or master revision',async()=>{
 for(const change of [s=>{s.productId='9007199254740994';},s=>{s.masterRevision='c'.repeat(64);}]){
  const h=setup({mutateView:v=>{const s=v.readingSources.find(r=>r.lineId.startsWith('new-'))?.recordedSource;if(s)change(s);}});
  await h.controller.start(product,initial);await h.controller.setInput('weight','55');await h.controller.setInput('deductionWeight','2');
  await assert.rejects(h.controller.completeReading());assert.equal(h.controller.getSnapshot().canRecord,false);
 }
});

test('confirmed immutable reading has an explicit recorded status, not an editable draft or formal order completion',async()=>{
 const h=setup();await h.controller.start(product,initial);assert.equal(h.controller.getSnapshot().status,'ready');
 await h.controller.setInput('weight','55');await h.controller.setInput('deductionWeight','2');await h.controller.completeReading();
 assert.equal(h.controller.getSnapshot().status,'recorded');assert.equal(h.controller.getSnapshot().canEdit,false);assert.equal(h.controller.getSnapshot().canRecord,false);
 assert.equal(h.getView().fieldState.fieldPart.status,'weighing');assert.equal(h.getView().kernel.result.state.lifecycle,'open');
});

test('a raw value outside the fixed request format reports safe failure, retains the previous input and permits correction',async()=>{
 const h=setup();await h.controller.start(product,initial);await h.controller.setInput('weight','55');const count=h.sent.length;
 await assert.rejects(h.controller.setInput('weight','1'.repeat(4097)),{code:'FIELD_READING_INPUT_INVALID'});
 assert.equal(h.controller.getSnapshot().error,'FIELD_READING_INPUT_INVALID');assert.equal(h.controller.getSnapshot().draft.weight,'55');
 assert.equal(h.controller.getSnapshot().canRecord,false);assert.equal(h.controller.getSnapshot().canEdit,true);assert.equal(h.sent.length,count);
 await h.controller.setInput('weight','12');assert.equal(h.controller.getSnapshot().error,'');assert.equal(h.controller.getSnapshot().draft.weight,'12');
});
test('invalid local input while raw outcome is unknown must not replace the original query-only recovery state',async()=>{
 let lost=true;const h=setup({send:async(p,ack)=>{if(p.command.type==='inputChanged'&&lost){lost=false;throw Error('lost');}return ack(p);}});
 await h.controller.start(product,initial);await assert.rejects(h.controller.setInput('weight','55'));const original=h.sent.at(-1);
 await assert.rejects(h.controller.setInput('weight','1'.repeat(4097)));
 assert.equal(h.controller.getSnapshot().error,'FIELD_READING_INPUT_INVALID');assert.equal(h.controller.getSnapshot().status,'unknown');
 await h.controller.queryPending();assert.strictEqual(h.queries[0],original);assert.equal(h.sent.filter(p=>p===original).length,1);
});

// ---- Real-backend find (isolated #549 run): after 送出 the server refuses a plain appendReading (RECONCILIATION_REQUIRED); the first
// new reading must be one reopenFieldPartOnNewGoods request that names the item. ----
const complete=h=>{const v=h.work.getSnapshot().view;v.fieldState.fieldPart={status:'complete',version:2,changedAtCursor:{epoch:2,seq:20}};};
test('after 送出 the first new reading is one reopenFieldPartOnNewGoods (item, work seq, createLine) and then continues normally with a lease',async()=>{
 const h=setup();complete(h);
 await h.controller.start(product,initial);
 assert.equal(h.sent[0].requestKind,'producer');
 const c=h.sent[0].command;
 assert.equal(c.type,'reopenFieldPartOnNewGoods');
 assert.equal(c.expectedWorkSeq,fixture.kernel.result.state.seq);
 assert.deepEqual(c.payload,{inputs:{itemId:product.productId,unitCode:'kg',weight:'',deductionWeight:product.defaultWeightDeductionRaw},source:'small',createLine:true,masterRevision:product.masterRevision,pendingContext:null});
 assert.equal(c.expectedVersion,null);assert.equal(c.fence,null);
 assert.ok(!h.sent.some(p=>p.command.type==='appendReading'),'no plain append after 送出');
 assert.deepEqual(h.sent.map(p=>p.requestKind),['producer','lease']);
 const st=h.controller.getSnapshot();assert.equal(st.status,'ready');assert.ok(st.lineId&&st.readingId);
 await h.controller.setInput('weight','12.');
 assert.deepEqual(h.sent.at(-1).command.payload,{field:'weight',value:'12.'});
});
test('a refused reopen created nothing: it says why, flags the draft as refused, and lets the journal go of the original',async()=>{
 const released=[];
 const h=setup({send:p=>({action:'reopenFieldPartOnNewGoods',requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'VERSION_CONFLICT',changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null}),
  persistence:{async markResolved(){},async settle(){},async releaseRejected(p){released.push(p.command.type);}}});
 complete(h);
 await assert.rejects(h.controller.start(product,initial),{code:'FIELD_VERSION_CONFLICT'});
 const st=h.controller.getSnapshot();
 assert.equal(st.status,'error');assert.equal(st.error,'FIELD_VERSION_CONFLICT');assert.equal(st.createRejected,true);
 assert.deepEqual(released,['reopenFieldPartOnNewGoods']);
 assert.equal(h.controller.hasPending(),false,'nothing outstanding');
});

// Real-backend find (T9 ④b): the page went offline exactly at the lease. The query can never tell (the request never arrived), and
// the resend used to be refused for a lease — a dead end. Now the same lease is sent again, once, and the reading continues.
test('offline at the lease: the query cannot tell, the resend sends the same lease once, and the reading is editable again',async()=>{
 let dropLease=true;
 const h=setup({send:(p,accepted)=>{if(p.requestKind==='lease'&&dropLease){dropLease=false;throw Error('offline');}return accepted(p);},
  query:p=>({requestId:p.requestId,workId:p.workId,outcome:'unknown',reasonCode:'RESULT_UNKNOWN',cursor:null,lineVersion:null,fence:null,lease:null})});
 await assert.rejects(h.controller.start(product,initial),{code:'FIELD_READING_UNKNOWN'});
 assert.equal(h.controller.getSnapshot().status,'unknown');
 const lost=h.sent.find(p=>p.requestKind==='lease');assert.ok(lost,'the lost request is the lease');
 await h.controller.queryPending();
 assert.equal(h.controller.getSnapshot().status,'unknown','the server cannot tell: still unknown');assert.equal(h.controller.getSnapshot().unknownQueries,1);
 await h.controller.replayPending();
 assert.equal(h.replays.length,1);assert.equal(h.replays[0].requestId,lost.requestId,'the same lease, same requestId');
 // After a lease settled by query/resend the controller takes a fresh acquire (the stored answer may be stale): allowed, with a new requestId.
 const later=h.sent.filter(p=>p.requestKind==='lease'&&p.requestId!==lost.requestId);assert.ok(later.length<=1,'at most one fresh acquire after the resend');
 assert.equal(h.controller.getSnapshot().status,'ready');assert.equal(h.controller.getSnapshot().canEdit,true);
});

// 大王 10-19「断网了外场就放弃，内场负责全单」（A 査読）: 断網の間に内場がこの行を引き取った（直した・印刷した・リース切れ）あと、
// 戻ってから送り直す元の書き込みは同じ requestId・同じ expectedVersion/fence のまま。後端の行ガードがそれを拒み、外場は止まるだけで
// 二度目を送らない（内場の値を上書きしない・自分で版を合わせ直さない）。
test('after the office took the line over while offline, the resent original is refused and the field stops without another write',async()=>{
 for(const reasonCode of ['VERSION_CONFLICT','LEASE_EXPIRED','STALE_FENCE','RECONCILIATION_REQUIRED']){
  let dropInput=true;
  const h=setup({send:(p,accepted)=>{if(p.command.type==='inputChanged'&&dropInput){dropInput=false;throw Error('offline');}return accepted(p);},
   query:p=>({requestId:p.requestId,workId:p.workId,outcome:'unknown',reasonCode:'RESULT_UNKNOWN',cursor:null,lineVersion:null,fence:null}),
   replay:p=>({requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode,cursor:null,lineVersion:null,fence:null})});
  await h.controller.start(product,initial);
  await assert.rejects(h.controller.setInput('weight','55'),{code:'FIELD_READING_UNKNOWN'});
  const lost=h.sent.find(p=>p.command.type==='inputChanged');
  await h.controller.queryPending();
  const sentBefore=h.sent.length;
  await assert.rejects(h.controller.replayPending(),{code:`FIELD_${reasonCode}`});
  assert.equal(h.replays.length,1,reasonCode);
  assert.deepEqual([h.replays[0].requestId,h.replays[0].command.expectedVersion,h.replays[0].command.fence],[lost.requestId,lost.command.expectedVersion,lost.command.fence],`${reasonCode}: the very same original, not rebased`);
  assert.equal(h.controller.getSnapshot().status,'blocked',reasonCode);
  assert.equal(h.sent.length,sentBefore,`${reasonCode}: no new write after the refusal`);
  await assert.rejects(h.controller.replayPending());await assert.rejects(h.controller.setInput('weight','56'));
  assert.equal(h.replays.length,1,`${reasonCode}: never resent again`);assert.equal(h.sent.length,sentBefore);
 }
});


// Real-backend find (T10 P2-b): the dispatch gate refused the first write before any network call and the screen said "まだ確認できていません".
// A refusal before the network is "not sent": no unknown outcome, and the never-sent first reading is let go.
test('a first write refused before the network is "not sent" (never unknown) and the draft is flagged for retirement',async()=>{
 const h=setup({send:()=>{throw Object.assign(Error('FIELD_READING_NOT_SENT'),{code:'FIELD_READING_NOT_SENT'});}});
 await assert.rejects(h.controller.start(product,initial),{code:'FIELD_READING_NOT_SENT'});
 const st=h.controller.getSnapshot();
 assert.notEqual(st.status,'unknown');assert.equal(st.status,'blocked');assert.equal(st.error,'FIELD_READING_NOT_SENT');
 assert.equal(st.createRejected,true,'the never-sent first reading is let go');
 assert.equal(h.controller.hasPending(),false,'nothing outstanding to query');
 assert.equal(h.queries.length,0);
});

// 真后端复现（T10 P2-b）：送出后内场改了品目，reopen 被拒（MASTER_CHANGED）。持久化模式下被拒的原件必须被日志库放掉，
// 否则之后每一次写入都被「有停放原件」挡住（RECOVERY_REQUIRED），第二次「次の計量」永远发不出去。
test('durable: a refused reopen releases its journalled original, and the next start sends a fresh reopen',{timeout:8000},async()=>{
 const binding={apiBaseUrl:'http://127.0.0.1:5992/api',mode:'TEST',principalKind:'FIELD_TERMINAL',principalId:'11111111-1111-4111-8111-111111111111',deviceKey:'fd_22222222-2222-4222-8222-222222222222',qualificationId:'33333333-3333-4333-8333-333333333333',shiftId:'44444444-4444-4444-8444-444444444444'};
 const journal=await openFieldRecoveryJournal({indexedDB:makeIdbDouble(),owner:{binding,assertActive(){}}});
 // A lease names no reading: its lane is the current controller's reading (like the composed durable test above).
 let cur=null;const lanes=new Map();const laneOf=p=>{const readingId=p.command.readingId??cur.getSnapshot().readingId,k=p.command.lineId+'|'+readingId;if(!lanes.has(k))lanes.set(k,createFieldReadingJournalLane({journal,identity:{workId:p.workId,lineId:p.command.lineId,readingId}}));return lanes.get(k);};
 const laneForIntent=v=>{const k=v.identity.lineId+'|'+v.identity.readingId;if(!lanes.has(k))lanes.set(k,createFieldReadingJournalLane({journal,identity:v.identity}));return lanes.get(k);};
 const sequence=createFieldWorkSequenceLane({journal,workId:fixture.workId,requireExisting:false});
 let refuse=true;const sent=[];
 const h=setup({sequenceTurn:operation=>sequence.run(operation),allocateClientSeq(){throw Error('memory allocation forbidden');},
  async send(p,accepted){await laneOf(p).beforeDispatch(p);sent.push(p);
   if(p.requestKind==='producer'&&p.command.type==='reopenFieldPartOnNewGoods'&&refuse){refuse=false;return {action:'reopenFieldPartOnNewGoods',requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'MASTER_CHANGED',changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null};}
   return accepted(p);},
  persistence:{saveIntent:v=>laneForIntent(v).persistence.saveIntent(v),markResolved:(p,r)=>laneOf(p).persistence.markResolved(p,r),settle:(p,v)=>laneOf(p).persistence.settle(p,v),releaseRejected:p=>laneOf(p).releaseRejected(p)}});
 cur=h.controller;h.work.getSnapshot().view.fieldState.fieldPart={status:'complete',version:2,changedAtCursor:{epoch:2,seq:20}};
 await assert.rejects(h.controller.start(product,initial),{code:'FIELD_MASTER_CHANGED'});
 const first=sent.find(p=>p.command.type==='reopenFieldPartOnNewGoods');assert.ok(first);
 assert.equal((await journal.read({workId:first.workId,lineId:first.command.lineId,readingId:first.command.readingId})).original,null,'the refused original is let go');
 assert.equal(h.controller.getSnapshot().createRejected,true);
 // the page retires that draft and starts a fresh reading on the next tap: here a fresh controller on the same journal / sequence
 const h2=setup({idPrefix:'again',sequenceTurn:operation=>sequence.run(operation),allocateClientSeq(){throw Error('memory allocation forbidden');},
  async send(p,accepted){await laneOf(p).beforeDispatch(p);sent.push(p);return accepted(p);},
  persistence:{saveIntent:v=>laneForIntent(v).persistence.saveIntent(v),markResolved:(p,r)=>laneOf(p).persistence.markResolved(p,r),settle:(p,v)=>laneOf(p).persistence.settle(p,v),releaseRejected:p=>laneOf(p).releaseRejected(p)}});
 cur=h2.controller;h2.work.getSnapshot().view.fieldState.fieldPart={status:'complete',version:2,changedAtCursor:{epoch:2,seq:20}};
 await h2.controller.start(product,initial);
 assert.equal(sent.filter(p=>p.command.type==='reopenFieldPartOnNewGoods').length,2,'a fresh reopen went out');
 assert.equal(h2.controller.getSnapshot().status,'ready');
});

test('full measurement starts with master rate and never overwrites an explicitly cleared rate',async()=>{
 const h=setup(),p={...product,defaultDustRateRaw:'5.0000'};
 await h.controller.start(p,initial);
 assert.equal(h.controller.getSnapshot().draft.tareWeight,'0');
 assert.equal(h.controller.getSnapshot().draft.dustRate,'5.0000');
 await h.controller.setInput('dustRate','');
 await h.controller.selectProduct({...p,defaultDustRateRaw:'8'});
 assert.equal(h.controller.getSnapshot().draft.dustRate,'');
 await h.controller.setInput('tareWeight','5.200');
 assert.equal(h.sent.at(-1).command.payload.value,'5.200');
 assert.equal(h.sent.at(-1).command.payload.field,'tareWeight');
 await assert.rejects(h.controller.selectProduct({...p,unitCode:'個'}),{code:'FIELD_READING_UNIT_CONFLICT'});
 h.controller.invalidate();
});
test('weight-first draft receives the master rate only on first explicit product selection',async()=>{
 const h=setup();await h.controller.start(null,{...initial,tareWeight:'0'});
 assert.equal(Object.hasOwn(h.controller.getSnapshot().draft,'dustRate'),false);
 await h.controller.selectProduct({...product,defaultDustRateRaw:'5.00'});
 assert.equal(h.controller.getSnapshot().draft.dustRate,'5.00');
 const rawBefore=structuredClone(h.controller.getSnapshot().draft);
 await h.controller.selectProduct({...product,defaultDustRateRaw:'9'});
 assert.deepEqual(h.controller.getSnapshot().draft,rawBefore);
 h.controller.invalidate();
});


test('explicit new goods after send reopens with original full raw and one master default without a second append',async()=>{
 const h=setup();complete(h);
 await h.controller.start({...product,defaultDustRateRaw:'5.00'},{weight:'85.20',deductionWeight:'3.20',tareWeight:'5.200'});
 const reopened=h.sent.filter(p=>p.command.type==='reopenFieldPartOnNewGoods');assert.equal(reopened.length,1);
 assert.deepEqual(reopened[0].command.payload.inputs,{itemId:product.productId,unitCode:'kg',weight:'85.20',deductionWeight:'3.20',tareWeight:'5.200',dustRate:'5.00'});
 assert.equal(h.sent.filter(p=>p.command.type==='appendReading').length,0);
 assert.equal(h.controller.getSnapshot().canRecord,true);h.controller.invalidate();
});
