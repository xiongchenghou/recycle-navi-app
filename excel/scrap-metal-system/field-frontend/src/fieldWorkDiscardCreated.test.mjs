import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';
import { createFieldPairingSession } from './fieldPairingSession.mjs';
import { createFieldPersistentComposition } from './fieldPersistentComposition.mjs';
import { createFieldWorkConnection } from './fieldWorkConnection.mjs';
import { fieldKernelDigest, fieldProducerDigest } from './fieldWriteDigest.mjs';
const binding={apiBaseUrl:'http://127.0.0.1:5992/api',mode:'TEST',principalKind:'FIELD_TERMINAL',principalId:'11111111-1111-4111-8111-111111111111',deviceKey:'fd_22222222-2222-4222-8222-222222222222',qualificationId:'33333333-3333-4333-8333-333333333333',shiftId:'44444444-4444-4444-8444-444444444444'};
const receipt={wireVersion:'field-join/1',terminalId:binding.principalId,deviceKey:binding.deviceKey,terminalLabel:'',credential:`field1.${'A'.repeat(43)}`,qualification:{wireVersion:'field-qualification/1',principalKind:binding.principalKind,principalId:binding.principalId,deviceKey:binding.deviceKey,qualificationId:binding.qualificationId,shiftId:binding.shiftId,purpose:'FIELD',mode:'TEST',credentialRevision:1,terminalState:'ACTIVE',shiftState:'OPEN',expiresAtMs:null}};
const fixture=JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json',import.meta.url),'utf8')).result;
test('actual qualified client creates a work then directly discards it in the same app lifetime',async()=>{
 const idb=makeIdbDouble(),held=new Set(),mem=new Map(),storage={getItem:k=>mem.get(k)??null,setItem:(k,v)=>mem.set(k,v)};
 const previous=globalThis.localStorage;globalThis.localStorage=storage;let session,created=0,discards=0,view=structuredClone(fixture);
 view.atCursor={epoch:1,seq:1};view.kernel.result.cursor={...view.atCursor};Object.assign(view.kernel.result.summary,{epoch:1,seq:1,plate:{number:'1234',region:null,class:null,kana:null}});Object.assign(view.kernel.result.state,{epoch:1,seq:1,lines:{},deletedLineIds:[],deletedReadingIds:[]});view.kernel.result.leases=[];view.fieldState={fieldPart:{status:'weighing',version:1,changedAtCursor:{...view.atCursor}},sourceStates:[]};view.readingSources=[];
 const scope={principalKind:binding.principalKind,principalId:binding.principalId,boundDeviceKey:binding.deviceKey};
 const fetchImpl=async(url,options)=>{const b=JSON.parse(options.body);
  if(url.endsWith('/create')){created++;assert.equal(b.plate.number,'1234');const digest=await fieldKernelDigest('createWork',b,scope);return Response.json({wireVersion:'sw-wire/1',kind:'createWork',digestVersion:'sw-digest/2',digest,result:{requestId:b.requestId,workId:view.workId,outcome:'accepted',reasonCode:null,cursor:{...view.atCursor},lineVersion:null,fence:null}});}
  if(url.endsWith('/business-snapshot-v2'))return Response.json({wireVersion:'field-producer/1',kind:'snapshotV2',result:view});
  if(url.endsWith('/discard-eligibility'))return Response.json({wireVersion:'field-discard-eligibility/1',workId:view.workId,atCursor:{...view.atCursor},eligible:true,reasonCode:null});
  if(url.endsWith('/business-write')){discards++;assert.equal(b.command.type,'discardWork');assert.equal(b.command.clientSeq,0);assert.equal(b.command.expectedWorkSeq,1);const digest=await fieldProducerDigest(b,scope);view.atCursor.seq++;view.kernel.result.cursor.seq=view.kernel.result.summary.seq=view.kernel.result.state.seq=view.atCursor.seq;view.kernel.result.summary.lifecycle=view.kernel.result.state.lifecycle='final';return Response.json({wireVersion:'field-producer/1',kind:'write',digestVersion:'sw-digest/2',digest,result:{action:'discardWork',requestId:b.command.requestId,workId:b.command.workId,outcome:'accepted',reasonCode:null,changed:true,cursor:{...view.atCursor},affectedLines:[],recordedSources:[],tombstones:null,fieldState:view.fieldState}});}
  throw Error('unexpected local fixture route');};
 const locks={async request(name,opt,cb){if(held.has(name))return cb(null);held.add(name);try{return await cb({name,mode:opt.mode});}finally{held.delete(name);}}};
 const composition=createFieldPersistentComposition({apiBaseUrl:binding.apiBaseUrl,indexedDB:idb,keyRange:idb.keyRange,locks,getPairingSession:()=>session,clientOptions:{fetchImpl}});
 session=createFieldPairingSession({ports:{join:async()=>receipt,qualification:async r=>r.qualification,leave:async()=>{}},qualificationStore:composition.qualificationStore,allocateClientSessionKey:()=> 'created-discard-session',createWorkClient:composition.createWorkClient});
 try{await session.pair('123456');const connection=createFieldWorkConnection({session,getRecoveryContext:composition.getRecoveryContext});const parent=connection.getController();parent.setPlate('1234');await parent.create();assert.equal(created,1);assert.equal(parent.getSnapshot().status,'ready');assert.equal(parent.getSnapshot().workId,view.workId);
  const client=session.getWorkClient(),ctx=composition.getRecoveryContext(client);assert.equal(await ctx.journal.readNextSeq(view.workId),0,'the accepted create established the original work sequence');
  connection.getReadingController();connection.getRemovalController();connection.getSubmitController();await connection.restoreReadings();
  const d=connection.getDiscardController(parent.getSnapshot().view.kernel.result.summary);assert.ok(d);await d.refreshEligibility();assert.equal(d.getSnapshot().eligible,true);await d.discard();assert.equal(discards,1);assert.equal(d.getSnapshot().status,'deleted');assert.equal(await ctx.journal.readNextSeq(view.workId),1);assert.equal(parent.getSnapshot().workId,view.workId,'deletion did not switch or invent work identity');assert.deepEqual(connection.getDiscardStorage().read(),[]);
 }finally{try{if(session.getSnapshot().status==='paired')await session.leave();}catch{}globalThis.localStorage=previous;}
});
