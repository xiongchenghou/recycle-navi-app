import test from 'node:test';
import assert from 'node:assert/strict';
import { producerBusinessArray } from './fieldProducerCommand.mjs';
import { decodeFieldProducerReply } from './fieldProducerReply.mjs';
const workId='55555555-5555-4555-8555-555555555555',digest='a'.repeat(64);
const command={requestId:'discard-1',workId,epoch:1,expectedWorkSeq:3,clientSeq:7,type:'discardWork',payload:{pendingContext:null}};
const expected={action:'discardWork',requestId:command.requestId,workId,digest};
test('discard is a work-level producer with original identity, seq and no monetary/line payload',()=>{
 assert.deepEqual(producerBusinessArray(command),[workId,1,3,7,'discardWork',null]);
 for(const extra of [{amount:'1'},{lineId:'line-1'},{reason:'x'}])assert.throws(()=>producerBusinessArray({...command,...extra}));
 assert.throws(()=>producerBusinessArray({...command,payload:{pendingContext:null,amount:100}}));
});
for(const reasonCode of ['FIELD_TERMINAL_REQUIRED','WORK_ALREADY_SUBMITTED','PC_TAB_CREATED','WORK_HAS_ASSOCIATIONS'])test(`trusted ${reasonCode} refusal decodes without claiming deletion`,()=>{
 const result={action:'discardWork',requestId:command.requestId,workId,outcome:'rejected',reasonCode,changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null};
 assert.equal(decodeFieldProducerReply({wireVersion:'field-producer/1',kind:'write',result,digestVersion:'sw-digest/2',digest},expected).outcome,'rejected');
});
import { readFileSync } from 'node:fs';
import { openFieldRecoveryJournal, FIELD_WORK_ROW } from './fieldRecoveryJournal.mjs';
import { withFieldRecoveryOwner } from './fieldRecoveryOwner.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';
import { createFieldWorkDiscardController } from './fieldWorkDiscardController.mjs';
import { createFieldWorkDiscardJournalLane } from './fieldWorkDiscardJournalLane.mjs';
import { createFieldWorkDiscardStorage } from './fieldWorkDiscardStorage.mjs';
import { createFieldWorkSequenceLane } from './fieldWorkSequenceLane.mjs';
const fixture=JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json',import.meta.url),'utf8').replaceAll('line A','line-A').replaceAll('reading A','reading-A').replaceAll('reading B','reading-B').replaceAll('reading C','reading-C').replaceAll('reading D','reading-D')).result;
const binding={apiBaseUrl:'http://127.0.0.1:5992/api',mode:'TEST',principalKind:'FIELD_TERMINAL',principalId:'11111111-1111-4111-8111-111111111111',deviceKey:'fd_22222222-2222-4222-8222-222222222222',qualificationId:'33333333-3333-4333-8333-333333333333',shiftId:'44444444-4444-4444-8444-444444444444'};
async function harness(fn,options={}){
 let removeFailed=false;const idb=makeIdbDouble(),mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem(k,v){if(options.storageFail||options.failRemove&&!removeFailed&&JSON.parse(v).items.length===0){removeFailed=true;throw Error('quota');}mem.set(k,v);}};
 return withFieldRecoveryOwner({binding,locks:{request:async(name,opt,cb)=>cb({name,mode:opt.mode})}},async owner=>{
  const journal=await openFieldRecoveryJournal({indexedDB:idb,keyRange:idb.keyRange,owner});try{
   let view=structuredClone(fixture),ids=0,lost=options.lost;view.fieldState.fieldPart={status:options.complete?'complete':'weighing',version:options.reopened?3:1,changedAtCursor:{epoch:2,seq:1}};
   for(const row of view.fieldState.sourceStates){row.coreGate='UNADOPTED';row.pendingContext=null;}
   const summary=structuredClone(view.kernel.result.summary),identity={workId:summary.workId,lineId:FIELD_WORK_ROW,readingId:FIELD_WORK_ROW};
   await journal.establishWorkLane(summary.workId);
   const sent=[],queries=[],prepared=[],results=new Map();
   const ack=p=>{let r;if(options.reject)r={action:'discardWork',requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:options.reject,changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null};
    else{view.atCursor.seq++;view.kernel.result.cursor.seq=view.kernel.result.summary.seq=view.kernel.result.state.seq=view.atCursor.seq;view.kernel.result.summary.lifecycle=view.kernel.result.state.lifecycle='final';r={action:'discardWork',requestId:p.requestId,workId:p.workId,outcome:'accepted',reasonCode:null,changed:true,cursor:{...view.atCursor},affectedLines:[],recordedSources:[],tombstones:null,fieldState:structuredClone(view.fieldState)};}results.set(p.requestId,r);return r;};
   const client={handoffDraftKey:id=>'discard-test:'+id,async readDiscardEligibility(){const reasonCode=options.eligibilityRefusal??null;return {wireVersion:'field-discard-eligibility/1',workId:summary.workId,atCursor:{...view.atCursor},eligible:reasonCode===null,reasonCode};},async prepare(kind,c,flags){const p={requestKind:kind,requestId:c.requestId,workId:c.workId,digest,command:structuredClone(c)};prepared.push({p,flags});return p;},async readSnapshotV2(){return structuredClone(view);},async send(p){sent.push(p);if(options.status)throw Object.assign(Error('HTTP'),{code:'FIELD_HTTP_REJECTED',status:options.status,discardDisposition:options.disposition??([400,404,405].includes(options.status)?'unsupported':undefined)});const r=ack(p);if(lost){lost=false;throw Error('lost');}return r;},async queryOutcome(p){queries.push(p);return options.queryUnknown?{requestId:p.requestId,workId:p.workId,outcome:'unknown',reasonCode:'RESULT_UNKNOWN',digest:null,digestVersion:null}:results.get(p.requestId);}};
   const metadata=createFieldWorkDiscardStorage(journal,storage),lane=createFieldWorkDiscardJournalLane({journal,identity}),sequence=createFieldWorkSequenceLane({journal,workId:summary.workId});
   const make=()=>createFieldWorkDiscardController({client,summary,metadata,persistence:options.idbFail?{...lane,beforeSend(p){idb.setFault(options.idbFail,'readwrite');return lane.beforeSend(p);}}:lane,sequenceTurn:op=>sequence.run(op),allocateId:()=>`discard-${++ids}`});
   const h={controller:make(),make,client,summary,identity,journal,idb,metadata,mem,sent,queries,prepared,view:()=>view};
   return await fn(h);
  }finally{journal.close();}
 });
}
test('trusted discard journals before one dispatch, reads final then removes only display summary',()=>harness(async h=>{
 await h.controller.refreshEligibility();assert.equal(h.controller.getSnapshot().eligible,true);
 await h.controller.discard();assert.equal(h.sent.length,1);assert.equal(h.sent[0].command.clientSeq,0);assert.equal(await h.journal.readNextSeq(h.summary.workId),1);
 assert.equal(h.controller.getSnapshot().status,'deleted');assert.equal(h.metadata.read().length,0);
 const cut=await h.journal.readReadingRecovery(h.identity);assert.equal(cut.record.original,null);assert.equal(cut.operations[0].phase,'settled');assert.equal(cut.operations[0].view.kernel.result.state.lifecycle,'final');
 assert.deepEqual(h.view().kernel.result.state.lines,fixture.kernel.result.state.lines,'discard preserves original server readings');
}));
test('double click sends once and the second request is refused without a new key',()=>harness(async h=>{
 const first=h.controller.discard();await assert.rejects(h.controller.discard(),{code:'FIELD_DISCARD_BUSY'});await first;assert.equal(h.sent.length,1);assert.equal(h.prepared.length,1);
}));
for(const reject of ['FIELD_TERMINAL_REQUIRED','WORK_ALREADY_SUBMITTED','PC_TAB_CREATED','WORK_HAS_ASSOCIATIONS','VERSION_CONFLICT'])test(`${reject} keeps the bubble and releases only the rejected request`,()=>harness(async h=>{
 await assert.rejects(h.controller.discard(),{code:'FIELD_'+reject});assert.equal(h.controller.getSnapshot().status,'rejected');assert.equal(h.view().kernel.result.state.lifecycle,'open');
 assert.equal(h.metadata.read().length,0);assert.equal((await h.journal.read(h.identity)).original,null);assert.equal((await h.journal.readReadingRecovery(h.identity)).operations[0].phase,'quarantined');
},{reject}));
test('lost accepted ACK and reload retain original command/key; explicit query never resends',()=>harness(async h=>{
 await assert.rejects(h.controller.discard(),{code:'FIELD_DISCARD_UNKNOWN'});const original=h.sent[0];assert.equal(h.metadata.read()[0].requestId,original.requestId);
 const restored=h.make();await restored.restore();assert.equal(restored.getSnapshot().status,'unknown');assert.equal(h.sent.length,1);assert.equal(h.queries.length,0);assert.equal(h.prepared.at(-1).flags.queryOnly,true);
 await assert.rejects(restored.discard(),{code:'FIELD_DISCARD_BUSY'});await restored.queryPending();assert.equal(h.sent.length,1);assert.equal(h.queries.length,1);assert.deepEqual(h.queries[0],original);assert.equal(restored.getSnapshot().status,'deleted');
},{lost:true}));
test('unknown original query keeps same key and parked work without assuming deletion',()=>harness(async h=>{
 await assert.rejects(h.controller.discard());await h.controller.queryPending();assert.equal(h.controller.getSnapshot().status,'unknown');assert.equal(h.sent.length,1);assert.equal(h.metadata.read().length,1);assert.equal((await h.journal.read(h.identity)).original.requestId,h.sent[0].requestId);
},{lost:true,queryUnknown:true}));
for(const status of [400,404,405])test(`HTTP ${status} capability refusal is transport audit, never forged rejected ACK or query`,()=>harness(async h=>{
 await assert.rejects(h.controller.discard(),{code:'FIELD_DISCARD_UNSUPPORTED'});assert.equal(h.controller.getSnapshot().status,'unsupported');assert.equal(h.queries.length,0);assert.equal(h.metadata.read().length,0);
 const cut=await h.journal.readReadingRecovery(h.identity);assert.equal(cut.record.original,null);assert.equal(cut.operations[0].phase,'http-refused');assert.deepEqual(cut.operations[0].result,{outcome:'not-sent',status});
 assert.equal((await h.journal.readWorkRecovery(h.summary.workId)).nextClientSeq,1);
},{status}));
test('HTTP500 remains original-key unknown, rather than capability downgrade or resend',()=>harness(async h=>{await assert.rejects(h.controller.discard(),{code:'FIELD_DISCARD_UNKNOWN'});assert.equal(h.metadata.read().length,1);assert.ok((await h.journal.read(h.identity)).original);},{status:500}));
for(const options of [{storageFail:true},{idbFail:'quota'},{idbFail:'commit'}])test(`durable failure ${JSON.stringify(options)} dispatches zero requests and keeps server bubble`,()=>harness(async h=>{await assert.rejects(h.controller.discard());assert.equal(h.sent.length,0);assert.equal(h.view().kernel.result.state.lifecycle,'open');},options));
// 大王 2026-10-23「只要没成伝票都能删」: sent / returned / PC-tabbed work is deletable; the accepted reply keeps fieldPart as it was (complete)
for(const options of [{complete:true},{reopened:true},{complete:true,reopened:true},{pcTab:true}])test(`not-a-slip work ${JSON.stringify(options)} is eligible and deletes once`,()=>harness(async h=>{await h.controller.refreshEligibility();assert.equal(h.controller.getSnapshot().eligible,true);await h.controller.discard();assert.equal(h.sent.length,1);assert.equal(h.controller.getSnapshot().status,'deleted');assert.equal(h.view().kernel.result.state.lifecycle,'final');},options));
for(const eligibilityRefusal of ['WORK_HAS_ASSOCIATIONS','WORK_NOT_EDITABLE'])test(`trusted eligibility ${eligibilityRefusal} blocks dispatch without using formal order ID`,()=>harness(async h=>{await h.controller.refreshEligibility();assert.equal(h.controller.getSnapshot().eligible,false);await assert.rejects(h.controller.discard());assert.equal(h.sent.length,0);assert.equal(h.prepared.length,0);},{eligibilityRefusal}));
import { createFieldWorkConnection } from './fieldWorkConnection.mjs';
test('connection factory uses the reading journal high water, rather than a new delete counter',()=>harness(async h=>{
 const previous=globalThis.localStorage;globalThis.localStorage={getItem:k=>h.mem.get(k)??null,setItem:(k,v)=>h.mem.set(k,v)};
 try{
  const ids={workId:h.summary.workId,lineId:'other-line',readingId:'other-reading'},raw={itemId:'1',unitCode:'kg',weight:'4',deductionWeight:'0'};
  await h.journal.create({...ids,acceptedRaw:raw,latestIntent:null});
  const p={requestKind:'line',requestId:'prior-unsent',workId:ids.workId,digest,command:{requestId:'prior-unsent',...ids,epoch:h.summary.epoch,expectedVersion:1,fence:1,clientSeq:0,type:'inputChanged',payload:{field:'weight',value:'5'}}};
  await h.journal.commitPrepared({identity:ids,expectedRevision:0,prepared:p},()=>{});await h.journal.releaseUnsent({identity:ids,expectedRevision:1,prepared:p});
  h.client.canStageHandoff=()=>true;const session={getSnapshot:()=>({status:'paired'}),subscribe:()=>()=>{},getWorkClient:()=>h.client};
  const connection=createFieldWorkConnection({session,getRecoveryContext:()=>({journal:h.journal,canUse:()=>true})});
  const d=connection.getDiscardController(h.summary);assert.ok(d);assert.equal(connection.getDiscardController(h.summary),d);
  await d.refreshEligibility();await d.discard();assert.equal(h.sent[0].command.clientSeq,1);assert.equal(await h.journal.readNextSeq(h.summary.workId),2);
 }finally{globalThis.localStorage=previous;}
}));
test('a definite HTTP refusal remains readable while a later work-row original is parked',()=>harness(async h=>{
 await assert.rejects(h.controller.discard());const old=await h.journal.read(h.identity);
 const p={requestKind:'producer',requestId:'next-original',workId:h.summary.workId,digest,command:{...command,workId:h.summary.workId,requestId:'next-original',epoch:h.summary.epoch,clientSeq:1,expectedWorkSeq:h.summary.seq}};
 await h.journal.commitPrepared({identity:h.identity,expectedRevision:old.revision,prepared:p},()=>{});
 const cut=await h.journal.readWorkRecovery(h.summary.workId);assert.equal(cut.records.find(r=>r.record.lineId===FIELD_WORK_ROW).record.original.requestId,'next-original');
},{status:400}));

test('metadata cleanup failure after trusted settled deletion recovers from the archived result, no new write/query',()=>harness(async h=>{
 await assert.rejects(h.controller.discard());assert.equal(h.sent.length,1);assert.equal(h.controller.getSnapshot().status,'blocked');assert.equal((await h.journal.read(h.identity)).original,null);
 await h.controller.queryPending();assert.equal(h.controller.getSnapshot().status,'deleted');assert.equal(h.sent.length,1);assert.equal(h.queries.length,0);assert.equal(h.metadata.read().length,0);
},{failRemove:true}));

import { createFieldKernelHttpPorts } from './fieldKernelHttpPorts.mjs';
const httpReceipt={wireVersion:'field-join/1',terminalId:binding.principalId,deviceKey:binding.deviceKey,terminalLabel:'',credential:`field1.${'A'.repeat(43)}`,qualification:{wireVersion:'field-qualification/1',principalKind:binding.principalKind,principalId:binding.principalId,deviceKey:binding.deviceKey,qualificationId:binding.qualificationId,shiftId:binding.shiftId,purpose:'FIELD',mode:'TEST',credentialRevision:1,terminalState:'ACTIVE',shiftState:'OPEN',expiresAtMs:null}};
for(const [status,body,json,disposition,protocolCode] of [
 [400,{wireVersion:'field-producer/1',error:{code:'INVALID_SCHEMA'}},true,'unsupported','INVALID_SCHEMA'],
 [404,{wireVersion:'field-producer/1',error:{code:'NOT_AUTHORIZED'}},true,'not-authorized','NOT_AUTHORIZED'],
 [404,'missing',false,'unsupported',undefined],
 [405,'missing',false,'unsupported',undefined],
 [400,{wireVersion:'field-producer/1',error:{code:'SOMETHING_ELSE'}},true,undefined,undefined],
 [404,'{bad-json',true,undefined,undefined],
 [500,'server failure',false,undefined,undefined],
])test(`discard HTTP ${status}/${protocolCode??'opaque'} preserves exact safe transport classification`,async()=>{
 let count=0;const ports=createFieldKernelHttpPorts({baseUrl:'https://synthetic.invalid',session:httpReceipt,clientSessionKey:'discard-http-session',fetchImpl:async()=>{count++;return new Response(typeof body==='object'?JSON.stringify(body):body,{status,headers:{'Content-Type':json?'application/json':'text/plain'}});}});
 await assert.rejects(ports.businessWrite(command,digest),e=>{assert.equal(e.code,'FIELD_HTTP_REJECTED');assert.equal(e.status,status);assert.equal(e.discardDisposition,disposition);assert.equal(e.protocolCode,protocolCode);assert.equal(e.message,'FIELD_HTTP_REJECTED');return true;});assert.equal(count,1);
});

import { createFieldPairingSession } from './fieldPairingSession.mjs';
import { createFieldPersistentComposition } from './fieldPersistentComposition.mjs';
import { fieldProducerDigest } from './fieldWriteDigest.mjs';
test('real persistent session/kernel client enables discard without any Handoff method and uses its private qualified namespace',async()=>{
 const idb=makeIdbDouble(),held=new Set(),mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v)};
 const oldStorage=globalThis.localStorage;globalThis.localStorage=storage;let session,writes=0,view=structuredClone(fixture),activeReceipt=httpReceipt;
 view.fieldState.fieldPart={status:'weighing',version:1,changedAtCursor:{epoch:2,seq:1}};for(const row of view.fieldState.sourceStates){row.coreGate='UNADOPTED';row.pendingContext=null;}
 const fetchImpl=async(url,options)=>{const b=JSON.parse(options.body);if(url.endsWith('/business-snapshot-v2'))return Response.json({wireVersion:'field-producer/1',kind:'snapshotV2',result:view});
  if(url.endsWith('/discard-eligibility'))return Response.json({wireVersion:'field-discard-eligibility/1',workId:view.workId,atCursor:{...view.atCursor},eligible:true,reasonCode:null});
  if(url.endsWith('/business-write')){writes++;assert.equal(b.command.type,'discardWork');assert.deepEqual(b.command.payload,{pendingContext:null});assert.equal(b.command.clientSeq,0);const d=await fieldProducerDigest(b,{principalKind:binding.principalKind,principalId:binding.principalId,boundDeviceKey:binding.deviceKey});view.atCursor.seq++;view.kernel.result.cursor.seq=view.kernel.result.summary.seq=view.kernel.result.state.seq=view.atCursor.seq;view.kernel.result.summary.lifecycle=view.kernel.result.state.lifecycle='final';return Response.json({wireVersion:'field-producer/1',kind:'write',digestVersion:'sw-digest/2',digest:d,result:{action:'discardWork',requestId:b.command.requestId,workId:b.command.workId,outcome:'accepted',reasonCode:null,changed:true,cursor:{...view.atCursor},affectedLines:[],recordedSources:[],tombstones:null,fieldState:view.fieldState}});}
  throw Error('unexpected real client route');};
 const locks={async request(name,opt,cb){if(held.has(name))return cb(null);held.add(name);try{return await cb({name,mode:opt.mode});}finally{held.delete(name);}}};
 const composition=createFieldPersistentComposition({apiBaseUrl:binding.apiBaseUrl,indexedDB:idb,keyRange:idb.keyRange,locks,getPairingSession:()=>session,clientOptions:{fetchImpl}});
 session=createFieldPairingSession({ports:{join:async()=>activeReceipt,qualification:async r=>r.qualification,leave:async()=>{}},qualificationStore:composition.qualificationStore,allocateClientSessionKey:()=> 'actual-discard-session',createWorkClient:composition.createWorkClient});
 try{
  await session.pair('123456');assert.equal(session.getSnapshot().status,'paired');const client=session.getWorkClient();
  const connection=createFieldWorkConnection({session,getRecoveryContext:composition.getRecoveryContext});
  const d=connection.getDiscardController(view.kernel.result.summary);assert.ok(d,'actual qualified client supplies deletion controller, no legacy Handoff gate');
  const privateStore=connection.getDiscardStorage();assert.ok(privateStore);assert.equal(connection.getDiscardStorage(),privateStore);assert.deepEqual(privateStore.read(),[]);
  await d.refreshEligibility();assert.equal(d.getSnapshot().eligible,true);await d.discard();assert.equal(writes,1);assert.equal(d.getSnapshot().status,'deleted');
  const keys=[...mem.keys()];assert.equal(keys.length,1);assert.match(keys[0],/jinwa-field-discard-index-v1:/);assert.ok(keys[0].includes(binding.deviceKey)&&keys[0].includes(binding.qualificationId)&&keys[0].includes(binding.shiftId));assert.ok(!keys[0].includes(httpReceipt.credential)&&!keys[0].includes('actual-discard-session'));
  const ctx=composition.getRecoveryContext(client);assert.equal(await ctx.journal.readNextSeq(view.workId),1);
  await session.leave();assert.equal(connection.getDiscardStorage(),null);assert.equal(connection.getDiscardController(view.kernel.result.summary),null);assert.throws(()=>privateStore.read(),{code:'FIELD_DISCARD_PERSISTENCE_FAILED'});assert.equal(writes,1);
  const oldIndex=mem.get(keys[0]);activeReceipt={...httpReceipt,qualification:{...httpReceipt.qualification,qualificationId:'66666666-6666-4666-8666-666666666666'}};await session.pair('123456');const nextStore=connection.getDiscardStorage();assert.ok(nextStore);assert.notEqual(nextStore,privateStore);assert.deepEqual(nextStore.read(),[]);nextStore.save(view.kernel.result.summary,'new-qualification-display-only');assert.equal(mem.size,2);assert.equal(mem.get(keys[0]),oldIndex,'old qualification index is retained, never cleared');assert.equal(writes,1);const newContext=composition.getRecoveryContext(session.getWorkClient());assert.equal((await newContext.journal.readWorkRecovery(view.workId).catch(e=>({code:e.code}))).code,'FIELD_JOURNAL_SEQUENCE_MISSING','qualification journal scope remains separate');
 }finally{try{if(session.getSnapshot().status==='paired')await session.leave();}catch{}globalThis.localStorage=oldStorage;}
});
