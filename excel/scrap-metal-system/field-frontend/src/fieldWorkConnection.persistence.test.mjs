import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldWorkConnection } from './fieldWorkConnection.mjs';
import { createFieldKernelClient } from './fieldKernelClient.mjs';
import { openFieldRecoveryJournal } from './fieldRecoveryJournal.mjs';
import { createFieldReadingJournalLane } from './fieldReadingJournalLane.mjs';
import { liveNotice } from './fieldLivePresentation.mjs';
import { UNASSIGNED_PRODUCT } from './fieldSmallReadingController.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';

const fixture=JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json',import.meta.url),'utf8')).result;
const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const binding={apiBaseUrl:'https://example.test/api',mode:'TEST',principalKind:'FIELD_TERMINAL',principalId:id(2),deviceKey:`fd_${id(3)}`,qualificationId:id(4),shiftId:id(5)};
const receipt={wireVersion:'field-join/1',terminalId:id(2),deviceKey:binding.deviceKey,terminalLabel:'',credential:`field1.${'A'.repeat(43)}`,qualification:{wireVersion:'field-qualification/1',principalKind:'FIELD_TERMINAL',principalId:id(2),deviceKey:binding.deviceKey,qualificationId:id(4),shiftId:id(5),purpose:'FIELD',mode:'TEST',credentialRevision:1,terminalState:'ACTIVE',shiftState:'OPEN',expiresAtMs:null}};
const blank={itemId:'',unitCode:'',weight:'',deductionWeight:''};
const resumeProduct={productId:'7',name:'合成品目',categoryId:null,category:null,unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'0',masterRevision:'b'.repeat(64)};
async function harness(fn,{seed=true,missing=false,contextTransform,catalogFetch,abandonPolicy={minUnknownQueries:0,minAgeMs:0},now,clock}={}){
 let whole=structuredClone(fixture),alive=true,status='paired',lost=false,guard,rejectCode=null;
 let catalogItems=[resumeProduct],catalogStatus=200;
 const catalogReads=[];
 whole.kernel.result.state.lines={};whole.kernel.result.leases=[];whole.fieldState.sourceStates=[];whole.readingSources=[];
 const writes=[],queries=[],prepared=new Map(),listeners=new Set(),workListeners=new Set(),idb=makeIdbDouble();
 const journal=await openFieldRecoveryJournal({indexedDB:idb,keyRange:idb.keyRange,owner:{binding,assertActive(){if(!alive)throw Error('expired');}}});
 function apply(p){
  const c=p.command,k=whole.kernel.result;whole.atCursor.seq++;k.cursor.seq=k.state.seq=k.summary.seq=whole.atCursor.seq;
  if(c.type==='appendReading'){
   k.state.lines[c.lineId]={lineId:c.lineId,version:1,fence:1,readings:{[c.readingId]:{inputs:{...c.payload.inputs},recorded:null,createdByRequestId:c.requestId}}};
   k.leases.push({lineId:c.lineId,held:false,holderRef:null,expiresAtMs:null});
   whole.fieldState.sourceStates.push({lineId:c.lineId,rawLineVersion:1,latestSourceVersion:null,rawDirty:true,pendingContext:null,coreGate:'UNADOPTED'});
   whole.readingSources.push({lineId:c.lineId,readingId:c.readingId,currentLineVersion:1,sourceStatus:'UNRECORDED',recordedSource:null});
  }else if(c.type==='inputChanged'){
   const line=k.state.lines[c.lineId];line.version++;line.readings[c.readingId].inputs[c.payload.field]=c.payload.value;
   whole.fieldState.sourceStates.find(r=>r.lineId===c.lineId).rawLineVersion=line.version;
   whole.readingSources.find(r=>r.lineId===c.lineId&&r.readingId===c.readingId).currentLineVersion=line.version;
  }else if(p.requestKind==='lease'){
   k.leases=k.leases.filter(r=>r.lineId!==c.lineId);k.leases.push({lineId:c.lineId,held:true,holderRef:'現場',expiresAtMs:k.leaseAsOfMs+60000});
  }else assert.fail('unexpected business route');
  whole.readingSources.sort((a,b)=>a.lineId.localeCompare(b.lineId)||a.readingId.localeCompare(b.readingId));
  const line=k.state.lines[c.lineId];
  return {requestId:p.requestId,workId:whole.workId,outcome:'accepted',reasonCode:null,cursor:{...whole.atCursor},lineVersion:line.version,fence:line.fence,...(p.requestKind==='lease'?{lease:{held:true,holderRef:'現場',expiresAtMs:k.leaseAsOfMs+60000}}:{})};
 }
 const kernel=createFieldKernelClient({baseUrl:binding.apiBaseUrl,session:receipt,clientSessionKey:'synthetic-original-private-key',canDispatch:()=>alive,fetchImpl:async(url,init)=>{
  if(url.includes('/field-agent/catalog?')){
   catalogReads.push(url);const reply=await catalogFetch?.({replace,url});if(reply)return reply;
   return new Response(JSON.stringify({wireVersion:'field-catalog/1',kind:'catalog',result:{items:catalogItems,nextToken:null}}),{status:catalogStatus,headers:{'Content-Type':'application/json'}});
  }
  const body=JSON.parse(init.body),requestId=body.command?.requestId??body.requestId,p=prepared.get(requestId);
  if(url.endsWith('/query')){
   assert.ok(p);queries.push(body);
   return new Response(JSON.stringify({wireVersion:'sw-wire/1',kind:'query',digestVersion:'sw-digest/2',digest:p.digest,result:{requestKind:p.requestKind,reply:{requestId:p.requestId,workId:p.workId,outcome:'unknown',reasonCode:'RESULT_UNKNOWN',cursor:null,lineVersion:null,fence:null,...(p.requestKind==='lease'?{lease:null}:{})}}}),{headers:{'Content-Type':'application/json'}});
  }
  assert.ok(url.endsWith('/line')||url.endsWith('/lease'),'no create, query, producer or other route expected');assert.ok(p);
  // The journal must contain the exact immutable original before fetch, not
  // merely before interpreting its response. No credentials are recorded.
  const rows=await journal.listReadings({after:null,limit:100}),row=rows.records.find(r=>r.lineId===p.command.lineId);
  assert.ok(row);assert.equal(row.original.requestId,p.requestId);
  if(rejectCode){const code=rejectCode;rejectCode=null;writes.push(p);return new Response(JSON.stringify({wireVersion:'sw-wire/1',kind:p.requestKind,digestVersion:'sw-digest/2',digest:p.digest,result:{requestId:p.requestId,workId:whole.workId,outcome:'rejected',reasonCode:code,cursor:null,lineVersion:null,fence:null}}),{headers:{'Content-Type':'application/json'}});}
  writes.push(p);const result=apply(p);if(lost)throw Error('ACK lost');
  return new Response(JSON.stringify({wireVersion:'sw-wire/1',kind:p.requestKind,digestVersion:'sw-digest/2',digest:p.digest,result}),{headers:{'Content-Type':'application/json'}});
 }});
 let client={...kernel,async prepare(...args){const p=await kernel.prepare(...args);prepared.set(p.requestId,p);return p;}};
 if(seed){
  const identity={workId:whole.workId,lineId:'seed-line',readingId:'seed-reading'},lane=createFieldReadingJournalLane({journal,identity});
  await lane.persistence.saveIntent({identity,intent:{intentId:'seed',revision:1,raw:blank}});
  const p=await client.prepare('line',{...identity,requestId:'seed-original',epoch:2,expectedVersion:null,fence:null,clientSeq:0,type:'appendReading',payload:{inputs:blank,source:'small',createLine:true}});
  await lane.beforeDispatch(p);await lane.persistence.markResolved(p,apply(p));await lane.persistence.settle(p,whole);
 }
 const session={getSnapshot:()=>({status}),getWorkClient:()=>client,subscribe:f=>{listeners.add(f);return()=>listeners.delete(f);}};
 let contextCalls=0;
 const replace=()=>{status='leaving';for(const f of listeners)f();status='paired';client={...client};for(const f of listeners)f();};
 const connect=()=>createFieldWorkConnection({session,abandonPolicy,...(now?{now}:{}),...(clock?{clock}:{}),getRecoveryContext:bound=>{assert.strictEqual(bound,client);contextCalls++;const value=missing?null:{journal,canUse:()=>alive};return contextTransform?contextTransform(value,contextCalls,replace):value;},
  createController:options=>{guard=options.canStartNewWork;return {getSnapshot:()=>({status:'ready',workId:whole.workId,view:whole}),subscribe:f=>{workListeners.add(f);return()=>workListeners.delete(f);},observeWriteCursor(){},async refresh(){for(const f of workListeners)f();},invalidate(){}};}});
 const connection=connect();
 async function stageUnknown(known=false){
  const identity={workId:whole.workId,lineId:'seed-line',readingId:'seed-reading'},row=await journal.read(identity);
  const clientSeq=await journal.readNextSeq(whole.workId,{requireExisting:true});
  const p=await client.prepare('line',{...identity,requestId:'seed-unknown',epoch:2,expectedVersion:1,fence:1,clientSeq,type:'inputChanged',payload:{field:'weight',value:'55.6'}});
  await journal.commitPrepared({identity,expectedRevision:row.revision,prepared:p},()=>{});
 // A staged unknown stands for a request that was handed to the network, so it carries the gate's dispatch marker.
 await journal.markDispatching({identity,expectedRevision:row.revision+1,prepared:p});
  if(known)await journal.markResolved({identity,expectedRevision:row.revision+1,prepared:p,result:apply(p)});
  return p;
 }
 try{await fn({connection,journal,idb,writes,queries,catalogReads,setCatalog(items,status=200){catalogItems=items;catalogStatus=status;},stageUnknown,changeView(fn){fn(whole);for(const f of workListeners)f();},reopen(){status='leaving';for(const f of listeners)f();status='paired';for(const f of listeners)f();return connect();},guard:()=>guard(),contextCalls:()=>contextCalls,disable(){alive=false;},enable(){alive=true;},lose(){lost=true;},unlose(){lost=false;},reject(code){rejectCode=code;},requalify:replace});}finally{journal.close();}
}
async function productDraft(h){
 const catalog=h.connection.getCatalogController();await catalog.loadFirst();
 const child=h.connection.getReadingController();await h.connection.startReading(catalog.getSnapshot().items[0],child);
 await child.setInput('weight','55.6');return child.getSnapshot();
}
async function restoredProductDraft(h,snapshot){
 const connection=h.reopen();await connection.restoreReadings();
 const child=connection.getReadingDrafts().find(row=>row.state.readingId===snapshot.readingId).controller;
 await connection.selectReading(child,connection.getReadingController());return {connection,child};
}

test('G1 #20: continuing a settled catalog draft keeps its IDs and raw weight and makes it recordable',async()=>{
 await harness(async h=>{
  const saved=await productDraft(h),{connection,child}=await restoredProductDraft(h,saved),before=h.writes.length;
  assert.equal(child.getSnapshot().canRecord,false);await connection.resumeReading(child);
  const resumed=child.getSnapshot();assert.equal(resumed.canRecord,true);
  assert.equal(resumed.canEdit,true);assert.equal(resumed.lineId,saved.lineId);assert.equal(resumed.readingId,saved.readingId);assert.deepEqual(resumed.draft,saved.draft);
  assert.equal(h.writes.length,before+1);assert.equal(h.writes.at(-1).requestKind,'lease');assert.equal(h.queries.length,0);
 });
});
test('136: a 品名未入力 draft restored after a reload resumes recordable without asking for a product',async()=>{
 await harness(async h=>{
  const child0=h.connection.getReadingController();await h.connection.startReading(UNASSIGNED_PRODUCT,child0);await child0.setInput('weight','55.6');
  const saved=child0.getSnapshot();assert.equal(saved.draft.itemId,'');assert.equal(saved.draft.unitCode,'kg');
  const {connection,child}=await restoredProductDraft(h,saved);await connection.resumeReading(child);
  const resumed=child.getSnapshot();assert.equal(resumed.canRecord,true);assert.equal(resumed.needsProductSelection,undefined);assert.deepEqual(resumed.draft,saved.draft);
 });
});
for(const cause of ['missing','failed','malformed','unit-changed'])test(`G1 #20: ${cause} catalog retains the recovered weight and allows explicit item reselection`,async()=>{
 await harness(async h=>{
  const saved=await productDraft(h),{connection,child}=await restoredProductDraft(h,saved);
  if(cause==='missing')h.setCatalog([]);
  if(cause==='failed')h.setCatalog([],503);
  if(cause==='malformed')h.setCatalog([{...resumeProduct,masterRevision:'invalid'}]);
  if(cause==='unit-changed')h.setCatalog([{...resumeProduct,unitCode:'本'}]);
  await connection.resumeReading(child);const resumed=child.getSnapshot();
  assert.equal(resumed.canEdit,true);assert.equal(resumed.canRecord,false);assert.equal(resumed.needsProductSelection,true);assert.deepEqual(resumed.draft,saved.draft);
  assert.deepEqual(liveNotice({work:{status:'ready',workId:fixture.workId},reading:resumed,durable:true}),{kind:'reselectProduct',tone:'warning',action:null});
  h.setCatalog([{...resumeProduct,productId:'8',masterRevision:'c'.repeat(64)}]);const catalog=connection.getCatalogController();await catalog.loadFirst();
  await connection.selectReadingProduct(catalog.getSnapshot().items[0],child);
  assert.equal(child.getSnapshot().canRecord,true);assert.equal(child.getSnapshot().needsProductSelection,undefined);assert.equal(child.getSnapshot().draft.weight,'55.6');
 });
});
test('G1 #20: qualification replacement during catalog recovery cannot acquire an old reading lease',async()=>{
 let armed=false;
 await harness(async h=>{
  const saved=await productDraft(h),{connection,child}=await restoredProductDraft(h,saved),before=h.writes.length;armed=true;
  await assert.rejects(connection.resumeReading(child));assert.equal(h.writes.length,before);assert.equal(h.queries.length,0);
  assert.equal((await h.journal.read({workId:fixture.workId,lineId:saved.lineId,readingId:saved.readingId})).latestIntent.raw.weight,'55.6');
 },{catalogFetch({replace}){if(armed)replace();}});
});
test('G1 #20: the recovered item beyond the first qualified catalog page keeps its original raw values',async()=>{
 let armed=false;
 await harness(async h=>{
  const saved=await productDraft(h),{connection,child}=await restoredProductDraft(h,saved);armed=true;
  const before=h.catalogReads.length;await connection.resumeReading(child);
  assert.equal(h.catalogReads.length,before+2);assert.equal(child.getSnapshot().canRecord,true);assert.deepEqual(child.getSnapshot().draft,saved.draft);
 },{catalogFetch({url}){
  if(!armed)return;
  const later=new URL(url).searchParams.get('afterToken')!==null;
  return new Response(JSON.stringify({wireVersion:'field-catalog/1',kind:'catalog',result:{items:later?[resumeProduct]:[{...resumeProduct,productId:'3'}],nextToken:later?null:'synthetic-next-page'}}),{headers:{'Content-Type':'application/json'}});
 }});
});
test('G1 #20: changing the selected restored reading during catalog recovery cannot lease the previous one',async()=>{
 let armed=false,release,entered;const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{entered=r;});
 await harness(async h=>{
  const saved=await productDraft(h),{connection,child}=await restoredProductDraft(h,saved),before=h.writes.length;armed=true;
  const pending=connection.resumeReading(child);await started;
  const other=connection.getReadingDrafts().find(row=>row.controller!==child).controller;
  await connection.selectReading(other,child);release();await assert.rejects(pending);
  assert.equal(h.writes.length,before);assert.equal(h.queries.length,0);assert.equal(child.getSnapshot().canEdit,false);
  assert.equal((await h.journal.read({workId:fixture.workId,lineId:saved.lineId,readingId:saved.readingId})).latestIntent.raw.weight,'55.6');
 },{async catalogFetch(){if(armed){entered();await gate;}}});
});
const firstDraftIdentity={workId:fixture.workId,lineId:'first-draft-line',readingId:'first-draft-reading'};
async function stageFirstDraft(h,{legacy=false,epoch=2}={}){
 await h.journal.create({...firstDraftIdentity,...(legacy?{}:{creationEpoch:epoch}),acceptedRaw:blank,latestIntent:{intentId:'first-draft-intent',revision:1,raw:{...blank,weight:'12.',deductionWeight:'0'}}});
 const c=h.reopen();await c.restoreReadings();const child=c.getReadingDrafts().find(r=>r.state.readingId===firstDraftIdentity.readingId).controller;
 await c.selectReading(child,c.getReadingController());return {c,child};
}

test('parent connection shares one durable work sequence across distinct stable reading drafts and per-key persistence',async()=>{
 await harness(async h=>{
  const first=h.connection.getReadingController();await h.connection.startReading(null,first);
  const a=first.getSnapshot();await h.connection.startAdditionalReading(null,first);
  const second=h.connection.getReadingController(),b=second.getSnapshot();assert.notEqual(a.readingId,b.readingId);
  await second.setInput('weight','12.');await second.setInput('weight','');
  assert.deepEqual(h.writes.map(p=>p.command.clientSeq),[1,2,3,4,5,6]);
  assert.equal(h.connection.getReadingDrafts().length,2);
  const row=await h.journal.read({workId:h.writes[0].workId,lineId:b.lineId,readingId:b.readingId});
  assert.equal(row.latestIntent.revision,3);assert.equal(row.latestIntent.raw.weight,'');assert.equal(row.original,null);
  assert.equal((await h.journal.readOperation(h.writes[4])).view.kernel.result.state.lines[b.lineId].readings[b.readingId].inputs.weight,'12.');
  assert.ok(!JSON.stringify(h.connection.getReadingDrafts().map(r=>r.state)).includes('synthetic-original-private-key'));
 });
});
test('missing private recovery context cannot silently create a memory-only reading controller',async()=>{
 await harness(async h=>{assert.throws(()=>h.connection.getReadingController(),{code:'FIELD_PERSISTENCE_UNAVAILABLE'});assert.equal(h.writes.length,0);},{missing:true});
});
test('existing work without its durable sequence refuses dispatch rather than allocating zero',async()=>{
 await harness(async h=>{const child=h.connection.getReadingController();await assert.rejects(h.connection.startReading(null,child));assert.equal(h.writes.length,0);assert.equal(child.getSnapshot().canRecord,false);
  const s=child.getSnapshot(),row=await h.journal.read({workId:fixture.workId,lineId:s.lineId,readingId:s.readingId});assert.ok(row);assert.equal(row.original,null);assert.equal(row.latestIntent.raw.weight,'');
 },{seed:false});
});
test('controller first intent persists its original epoch even when dispatch is stopped by missing work high-water',async()=>{
 await harness(async h=>{
  const child=h.connection.getReadingController();await assert.rejects(h.connection.startReading(null,child));
  const s=child.getSnapshot(),row=await h.journal.read({workId:fixture.workId,lineId:s.lineId,readingId:s.readingId});
  assert.equal(row.creationEpoch,2);assert.equal(row.schema,'field-journal/2');
  assert.equal(row.original,null);assert.equal(row.latestIntent.revision,1);assert.equal(h.writes.length,0);
  assert.ok(!Object.hasOwn(s,'creationEpoch'),'anchor belongs to private journal, not React snapshot');
 },{seed:false});
});
test('intent quota failure keeps the visible draft and stops before any actual client dispatch',async()=>{
 await harness(async h=>{const child=h.connection.getReadingController();h.idb.setFault('quota','readwrite');await assert.rejects(h.connection.startReading(null,child));assert.equal(h.writes.length,0);assert.equal(child.getSnapshot().status,'blocked');assert.equal(child.getSnapshot().draft.weight,'');});
});
test('unknown original stays on the same reading while later local intent is saved and a different reading is blocked',async()=>{
 await harness(async h=>{const child=h.connection.getReadingController();await h.connection.startReading(null,child);h.lose();await assert.rejects(child.setInput('weight','55.6'));const count=h.writes.length;
  await child.setInput('weight','55.7');await assert.rejects(h.connection.startAdditionalReading(null,child));assert.equal(h.writes.length,count);
  const s=child.getSnapshot(),row=await h.journal.read({workId:h.writes[0].workId,lineId:s.lineId,readingId:s.readingId});
  assert.equal(row.original.command.payload.value,'55.6');assert.equal(row.latestIntent.raw.weight,'55.7');assert.equal(s.status,'unknown');
 });
});
test('a durable terminal may leave a work whose draft is only unrecorded (it waits on its bubble); a request in flight or an unknown outcome still blocks',async()=>{
 await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);await child.setInput('weight','74');
  assert.equal(child.getSnapshot().status!=='recorded'&&child.getSnapshot().lineId!==null,true,'the draft is unrecorded');
  assert.equal(h.guard(),true,'an idle journalled draft does not keep the person on its work');
  const row=await h.journal.read({workId:h.writes[0].workId,lineId:child.getSnapshot().lineId,readingId:child.getSnapshot().readingId});
  assert.equal(row.latestIntent.raw.weight,'74','and the draft is on disk');
 });
 await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);h.lose();await assert.rejects(child.setInput('weight','55.6'));
  assert.equal(child.getSnapshot().status,'unknown');assert.equal(h.guard(),false,'an unknown outcome keeps the person on its work');
 });
});
test('durable parent no longer blocks creating work (the create is journalled) and has a journalled removal controller',async()=>{
 await harness(async h=>{h.connection.getController();assert.equal(h.guard(),true);assert.notEqual(h.connection.getRemovalController(),null);assert.equal(h.writes.length,0);});
});
test('qualification replacement invalidates the old parent reading and cannot revive its private journal dispatch wrapper',async()=>{
 await harness(async h=>{const child=h.connection.getReadingController();await h.connection.startReading(null,child);const before=h.writes.length;h.requalify();
  await assert.rejects(child.setInput('weight','99'));assert.equal(h.writes.length,before);assert.equal(child.getSnapshot().status,'inactive');
 });
});
test('a reentrant qualification replacement during private context acquisition cannot cache the old context for the new client',async()=>{
 await harness(async h=>{
  assert.throws(()=>h.connection.getReadingController(),{code:'FIELD_PERSISTENCE_UNAVAILABLE'});
  const child=h.connection.getReadingController();assert.equal(h.contextCalls(),2);await h.connection.startReading(null,child);assert.equal(h.writes.length,2);
 },{contextTransform(value,calls,replace){if(calls===1)replace();return value;}});
});
test('private context acquisition errors are bounded without exposing factory storage or credential details',async()=>{
 await harness(async h=>{
  assert.throws(()=>h.connection.getReadingController(),error=>error.code==='FIELD_PERSISTENCE_UNAVAILABLE'&&!error.message.includes('synthetic-private'));
  assert.equal(h.writes.length,0);
 },{contextTransform(){throw Error('synthetic-private store failure');}});
});

test('a reopened parent cannot write a new reading while another durable original on this work is unresolved',async()=>{
 await harness(async h=>{
  const original=await h.stageUnknown(),child=h.connection.getReadingController();
  await assert.rejects(h.connection.startReading(null,child));assert.equal(h.writes.length,0);
  const pending=await h.journal.read({workId:original.workId,lineId:'seed-line',readingId:'seed-reading'});
  assert.equal(pending.original.requestId,'seed-unknown');assert.equal(pending.original.command.clientSeq,1);
  const s=child.getSnapshot(),draft=await h.journal.read({workId:original.workId,lineId:s.lineId,readingId:s.readingId});assert.equal(draft.original,null);
 });
});
test('parent refuses a present sequence behind settled journal history before preparing another business write',async()=>{
 await harness(async h=>{
  const [key,value]=[...h.idb.stores.get('sequences')][0];h.idb.stores.get('sequences').set(key,{...value,nextClientSeq:0});
  const child=h.connection.getReadingController();await assert.rejects(h.connection.startReading(null,child));assert.equal(h.writes.length,0);
  assert.equal((await h.journal.readOperation({requestKind:'line',requestId:'seed-original',workId:fixture.workId,digest:[...h.idb.stores.get('operations').values()][0].prepared.digest,command:[...h.idb.stores.get('operations').values()][0].prepared.command})).phase,'settled');
 });
});
test('parent cannot overlook a known-result original with a changed payload in an older stable reading',async()=>{
 await harness(async h=>{
  await h.stageUnknown(true);const [key,row]=[...h.idb.stores.get('readings')].find(([,r])=>r.readingId==='seed-reading');row.original.command.payload.value='55.7';h.idb.stores.get('readings').set(key,row);
  const child=h.connection.getReadingController();await assert.rejects(h.connection.startReading(null,child));assert.equal(h.writes.length,0);
});
});

test('parent reopens all original stable drafts with exact latest raw and no automatic append, lease, query or sequence allocation',async()=>{
 await harness(async h=>{
  const first=h.connection.getReadingController();await h.connection.startReading(null,first);await first.setInput('weight','1');
  await h.connection.startAdditionalReading(null,first);const second=h.connection.getReadingController();await second.setInput('weight','12.');
  const ids=[first.getSnapshot().readingId,second.getSnapshot().readingId],before=h.writes.length,c=h.reopen();
  assert.equal(typeof c.restoreReadings,'function','missing parent stable hydration');await c.restoreReadings();
  const rows=c.getReadingDrafts();assert.equal(rows.length,3);assert.deepEqual(rows.filter(r=>ids.includes(r.state.readingId)).map(r=>r.state.draft.weight),['1','12.']);
  assert.ok(rows.every(r=>r.state.canEdit===false&&r.state.canRecord===false));assert.equal(h.writes.length,before);assert.equal(h.queries.length,0);
  assert.equal(await h.journal.readNextSeq(fixture.workId,{requireExisting:true}),7);
  await c.restoreReadings();assert.deepEqual(c.getReadingDrafts().map(r=>r.controller),rows.map(r=>r.controller));
 });
});
test('parent hydrates an original unknown request as readonly and only explicit recovery queries its original key',async()=>{
 await harness(async h=>{
  await h.stageUnknown();const c=h.reopen();assert.equal(typeof c.restoreReadings,'function');await c.restoreReadings();
  const rows=c.getReadingDrafts();assert.equal(rows.length,1);const child=rows[0].controller;
  assert.equal(child.getSnapshot().readingId,'seed-reading');assert.equal(child.getSnapshot().status,'unknown');assert.equal(h.queries.length,0);assert.equal(h.writes.length,0);
  await child.queryPending();assert.equal(h.queries.length,1);assert.equal(h.queries[0].requestId,'seed-unknown');assert.equal(h.writes.length,0);
  assert.equal((await h.journal.read({workId:fixture.workId,lineId:'seed-line',readingId:'seed-reading'})).original.requestId,'seed-unknown');
 });
});
test('parent hydrates a known-result draft for view-only settlement without requerying or enabling another business write',async()=>{
 await harness(async h=>{
  const p=await h.stageUnknown(true),c=h.reopen();assert.equal(typeof c.restoreReadings,'function');await c.restoreReadings();
  const child=c.getReadingDrafts()[0].controller;await child.refresh();assert.equal((await h.journal.readOperation(p)).phase,'settled');
  assert.equal(h.writes.length,0);assert.equal(h.queries.length,0);assert.equal(child.getSnapshot().canEdit,false);await assert.rejects(child.setInput('weight','99'));
 });
});
test('qualification loss during full-cut hydration cannot attach late old drafts to the replacement parent',async()=>{
 let release,entered;const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{entered=r;});
 await harness(async h=>{
  assert.equal(typeof h.connection.restoreReadings,'function');const restoration=h.connection.restoreReadings();await started;
  h.requalify();release();await assert.rejects(restoration);assert.equal(h.connection.getReadingDrafts().length,0);assert.equal(h.writes.length,0);assert.equal(h.queries.length,0);
 },{contextTransform(value){return {...value,journal:{...value.journal,async readWorkRecovery(...args){const cut=await value.journal.readWorkRecovery(...args);entered();await gate;return cut;}}};}});
});
for(const returnToOriginal of [false,true])test(`late work hydration cannot attach old drafts after work switch${returnToOriginal?' and return to the same ID':''}`,async()=>{
 let armed=true,release,entered;const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{entered=r;});
 await harness(async h=>{
  const operation=h.connection.restoreReadings();await started;
  const setWork=workId=>h.changeView(v=>{v.workId=v.kernel.result.workId=v.kernel.result.state.workId=v.kernel.result.summary.workId=workId;});
  setWork(id(99));if(returnToOriginal)setWork(fixture.workId);
  release();await assert.rejects(operation,{code:'FIELD_READING_RECOVERY_REQUIRED'});
  assert.ok(h.connection.getReadingDrafts().every(row=>row.state.lineId===null),'no late original stable child may attach');
  assert.equal(h.writes.length,0);assert.equal(h.queries.length,0);
  assert.equal((await h.journal.read({workId:fixture.workId,lineId:'seed-line',readingId:'seed-reading'})).original,null);
 },{contextTransform(value){return {...value,journal:{...value.journal,async readWorkRecovery(...args){const cut=await value.journal.readWorkRecovery(...args);if(armed){armed=false;entered();await gate;}return cut;}}};}});
});

test('readonly recovered selection shows the exact original draft without routing through lease-acquiring resume',async()=>{
 await harness(async h=>{
  const first=h.connection.getReadingController();await h.connection.startReading(null,first);await first.setInput('weight','12.');
  await h.connection.startAdditionalReading(null,first);const second=h.connection.getReadingController();await second.setInput('weight','');
  const readingId=first.getSnapshot().readingId,before=h.writes.length,c=h.reopen();await c.restoreReadings();
  const rows=c.getReadingDrafts(),target=rows.find(r=>r.state.readingId===readingId)?.controller;
  assert.ok(target);await c.selectReading(target,c.getReadingController());assert.strictEqual(c.getReadingController(),target);
  assert.equal(target.getSnapshot().draft.weight,'12.');assert.equal(target.getSnapshot().canEdit,false);assert.equal(h.writes.length,before);assert.equal(h.queries.length,0);
 });
});

test('full-cut storage failure stays closed and cannot publish private exception text or arbitrary private error codes',async()=>{
 await harness(async h=>{
  await assert.rejects(h.connection.restoreReadings(),error=>error.code==='FIELD_READING_RECOVERY_REQUIRED'&&!error.message.includes('private'));
  assert.equal(h.connection.getReadingController(),null);assert.equal(h.connection.getReadingDrafts().length,0);assert.equal(h.writes.length,0);assert.equal(h.queries.length,0);
 },{contextTransform(value){return {...value,journal:{...value.journal,async readWorkRecovery(){throw Object.assign(Error('synthetic-private store error'),{code:'FIELD_private'});}}};}});
});

test('selected settled recovered reading reacquires on its original IDs and durable work sequence before further input',async()=>{
 await harness(async h=>{
  const original=h.connection.getReadingController();await h.connection.startReading(null,original);await original.setInput('weight','12.');
  const before=original.getSnapshot(),count=h.writes.length,c=h.reopen();await c.restoreReadings();
  const target=c.getReadingDrafts().find(r=>r.state.readingId===before.readingId).controller;
  await c.selectReading(target,c.getReadingController());assert.equal(typeof c.resumeReading,'function','missing original-reading continuation');
  await c.resumeReading(target);assert.equal(h.writes.length,count+1);assert.equal(h.writes.at(-1).requestKind,'lease');
  assert.equal(h.writes.at(-1).command.action,'acquire');assert.equal(h.writes.at(-1).command.lineId,before.lineId);
  assert.equal(h.writes.at(-1).command.clientSeq,4);assert.equal(target.getSnapshot().draft.weight,'12.');
  assert.equal(target.getSnapshot().canEdit,true);assert.equal(target.getSnapshot().canRecord,false);
  await target.setInput('weight','');assert.equal(h.writes.at(-1).command.readingId,before.readingId);assert.equal(h.writes.at(-1).command.clientSeq,5);
  assert.equal(c.getReadingDrafts().length,2);assert.equal(h.writes.filter(p=>p.command.type==='appendReading').length,1);
  const row=await h.journal.read({workId:fixture.workId,lineId:before.lineId,readingId:before.readingId});
  assert.equal(row.latestIntent.raw.weight,'');assert.equal(row.acceptedRaw.weight,'');assert.equal(row.original,null);
 });
});
test('explicit first-draft continuation appends original stable IDs and exact captured raw only once before a fresh lease',async()=>{
 await harness(async h=>{
  const identity={workId:fixture.workId,lineId:'first-draft-line',readingId:'first-draft-reading'};
  await h.journal.create({...identity,creationEpoch:2,acceptedRaw:blank,latestIntent:{intentId:'first-draft-intent',revision:1,raw:{...blank,weight:'12.',deductionWeight:'0'}}});
  const c=h.reopen();await c.restoreReadings();const child=c.getReadingDrafts().find(r=>r.state.readingId===identity.readingId).controller;
  assert.equal(child.getSnapshot().draft.weight,'12.');assert.equal(child.getSnapshot().canEdit,false);assert.equal(h.writes.length,0);
  await c.selectReading(child,c.getReadingController());await c.resumeReading(child);
  assert.deepEqual(h.writes.map(p=>p.command.clientSeq),[1,2]);
  assert.equal(h.writes[0].command.type,'appendReading');assert.equal(h.writes[0].requestId,'first-draft-intent');
  assert.equal(h.writes[0].command.lineId,identity.lineId);assert.equal(h.writes[0].command.readingId,identity.readingId);
  assert.deepEqual(h.writes[0].command.payload.inputs,{...blank,weight:'12.',deductionWeight:'0'});
  assert.equal(h.writes[1].command.action,'acquire');assert.equal(child.getSnapshot().canEdit,true);assert.equal(child.getSnapshot().canRecord,false);
  await child.setInput('weight','');const row=await h.journal.read(identity);assert.equal(row.latestIntent.revision,2);assert.equal(row.acceptedRaw.weight,'');
  assert.equal(h.writes.filter(p=>p.command.type==='appendReading').length,1);
 });
});
for(const cause of ['legacy','epoch','line-tombstone','reading-tombstone','unresolved-original','missing-sequence'])test(`first-draft continuation refuses ${cause} without a new append or sequence reset`,async()=>{
 await harness(async h=>{
  const {c,child}=await stageFirstDraft(h,{legacy:cause==='legacy',epoch:cause==='epoch'?1:2});
  if(cause==='line-tombstone')h.changeView(v=>v.kernel.result.state.deletedLineIds.push(firstDraftIdentity.lineId));
  if(cause==='reading-tombstone')h.changeView(v=>v.kernel.result.state.deletedReadingIds.push(firstDraftIdentity.readingId));
  if(cause==='unresolved-original')await h.stageUnknown();
  if(cause==='missing-sequence')h.idb.stores.get('sequences').clear();
  await assert.rejects(c.resumeReading(child));assert.equal(h.writes.length,0);assert.equal(h.queries.length,0);
  const row=await h.journal.read(firstDraftIdentity);assert.equal(row.original,null);assert.equal(row.latestIntent.raw.weight,'12.');assert.equal(child.getSnapshot().canEdit,false);
 });
});
test('first-draft append ACK unknown reopens query-only on the original intent key instead of appending another reading',async()=>{
 await harness(async h=>{
  const {c,child}=await stageFirstDraft(h);h.lose();await assert.rejects(c.resumeReading(child));
  assert.equal(h.writes.length,1);assert.equal(child.getSnapshot().status,'unknown');
  const row=await h.journal.read(firstDraftIdentity);assert.equal(row.original.requestId,'first-draft-intent');assert.equal(row.original.command.clientSeq,1);
  const reopened=h.reopen();await reopened.restoreReadings();const restored=reopened.getReadingDrafts().find(r=>r.state.readingId===firstDraftIdentity.readingId).controller;
  assert.equal(h.writes.length,1);assert.equal(restored.getSnapshot().draft.weight,'12.');await restored.queryPending();
  assert.equal(h.queries.at(-1).requestId,'first-draft-intent');assert.equal(h.writes.length,1);assert.equal(await h.journal.readNextSeq(fixture.workId,{requireExisting:true}),2);
 });
});
test('a first-draft intent changed after its authorization cut cannot dispatch stale captured raw',async()=>{
 let armed=false,release,entered;const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{entered=r;});
 await harness(async h=>{
  const {c,child}=await stageFirstDraft(h);armed=true;const pending=c.resumeReading(child);await started;
  const row=await h.journal.read(firstDraftIdentity);await h.journal.saveIntent({identity:firstDraftIdentity,expectedRevision:row.revision,intent:{intentId:'intervening-first',revision:2,raw:{...row.latestIntent.raw,weight:'99'}}});
  release();await assert.rejects(pending);assert.equal(h.writes.length,0);assert.equal((await h.journal.read(firstDraftIdentity)).latestIntent.raw.weight,'99');
 },{contextTransform(value){return {...value,journal:{...value.journal,async readWorkRecovery(...args){const cut=await value.journal.readWorkRecovery(...args);if(armed){armed=false;entered();await gate;}return cut;}}};}});
});
for(const cause of ['epoch','line-collision','selection','qualification'])test(`late first-draft continuation loses ${cause} and cannot append its captured intent`,async()=>{
 let armed=false,release,entered;const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{entered=r;});
 await harness(async h=>{
  const {c,child}=await stageFirstDraft(h);armed=true;const pending=c.resumeReading(child);await started;
  if(cause==='epoch')h.changeView(v=>{v.atCursor.epoch=v.kernel.result.cursor.epoch=v.kernel.result.state.epoch=v.kernel.result.summary.epoch=3;});
  if(cause==='line-collision')h.changeView(v=>{v.kernel.result.state.lines[firstDraftIdentity.lineId]={lineId:firstDraftIdentity.lineId,version:1,fence:1,readings:{}};});
  if(cause==='selection')await c.selectReading(c.getReadingDrafts().find(r=>r.controller!==child).controller,child);
  if(cause==='qualification')h.requalify();
  release();await assert.rejects(pending);assert.equal(h.writes.length,0);assert.equal(h.queries.length,0);
  assert.equal((await h.journal.read(firstDraftIdentity)).original,null);assert.equal(await h.journal.readNextSeq(fixture.workId,{requireExisting:true}),1);
 },{contextTransform(value){return {...value,journal:{...value.journal,async readWorkRecovery(...args){const cut=await value.journal.readWorkRecovery(...args);if(armed){armed=false;entered();await gate;}return cut;}}};}});
});
test('recovered newer local intention stays visible through fresh continuation without automatically replaying or replacing it',async()=>{
 await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);const s=child.getSnapshot();
  const identity={workId:fixture.workId,lineId:s.lineId,readingId:s.readingId},row=await h.journal.read(identity);
  await h.journal.saveIntent({identity,expectedRevision:row.revision,intent:{intentId:'newer-local',revision:row.latestIntent.revision+1,raw:{...row.latestIntent.raw,weight:'55.7'}}});
  const count=h.writes.length,c=h.reopen();await c.restoreReadings();const target=c.getReadingDrafts().find(r=>r.state.readingId===s.readingId).controller;
  await c.selectReading(target,c.getReadingController());await c.resumeReading(target);
  assert.equal(target.getSnapshot().draft.weight,'55.7');assert.equal(target.getSnapshot().canEdit,true);assert.equal(h.writes.length,count+1);
  assert.equal(h.writes.at(-1).requestKind,'lease');assert.equal(target.getSnapshot().canRecord,false);
  assert.equal((await h.journal.read(identity)).latestIntent.raw.weight,'55.7');
  assert.equal((await h.journal.read(identity)).acceptedRaw.weight,'');
  await target.setInput('weight','55.7');assert.equal(h.writes.at(-1).command.payload.value,'55.7');
  assert.equal(h.writes.at(-1).command.readingId,s.readingId);assert.equal((await h.journal.read(identity)).acceptedRaw.weight,'55.7');
 });
});
test('an unresolved original on a different recovered reading blocks continuation of the selected settled reading',async()=>{
 await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);const s=child.getSnapshot(),count=h.writes.length;
  await h.stageUnknown();const c=h.reopen();await c.restoreReadings();const target=c.getReadingDrafts().find(r=>r.state.readingId===s.readingId).controller;
  await c.selectReading(target,c.getReadingController());assert.equal(typeof c.resumeReading,'function');await assert.rejects(c.resumeReading(target));
  assert.equal(h.writes.length,count);assert.equal(h.queries.length,0);assert.equal(target.getSnapshot().canEdit,false);
  assert.equal((await h.journal.read({workId:fixture.workId,lineId:'seed-line',readingId:'seed-reading'})).original.requestId,'seed-unknown');
 });
});

test('a continued recovered reading is no longer selected through the readonly shortcut and gets a fresh lease on return',async()=>{
 await harness(async h=>{
  const first=h.connection.getReadingController();await h.connection.startReading(null,first);
  await h.connection.startAdditionalReading(null,first);const second=h.connection.getReadingController();
  const ids=[first.getSnapshot().readingId,second.getSnapshot().readingId],c=h.reopen();await c.restoreReadings();
  const rows=c.getReadingDrafts(),a=rows.find(r=>r.state.readingId===ids[0]).controller,b=rows.find(r=>r.state.readingId===ids[1]).controller;
  await c.selectReading(a,c.getReadingController());await c.resumeReading(a);await c.selectReading(b,a);
  const before=h.writes.length;await c.selectReading(a,b);
  assert.equal(h.writes.length,before+1,'returning to a continued reading must not reuse its old lease');
  assert.equal(h.writes.at(-1).command.action,'acquire');assert.equal(h.writes.at(-1).command.lineId,a.getSnapshot().lineId);
 });
});

test('a lost fresh-acquire ACK retains its original and cannot escape through selection of a readonly recovered row',async()=>{
 await harness(async h=>{
  const first=h.connection.getReadingController();await h.connection.startReading(null,first);const id=first.getSnapshot().readingId;
  const before=h.writes.length,c=h.reopen();await c.restoreReadings();const rows=c.getReadingDrafts(),target=rows.find(r=>r.state.readingId===id).controller,other=rows.find(r=>r.controller!==target).controller;
  await c.selectReading(target,c.getReadingController());h.lose();await assert.rejects(c.resumeReading(target));
  assert.equal(h.writes.length,before+1);assert.equal(target.getSnapshot().status,'unknown');
  await assert.rejects(c.selectReading(other,target));assert.strictEqual(c.getReadingController(),target);
  const s=target.getSnapshot(),row=await h.journal.read({workId:fixture.workId,lineId:s.lineId,readingId:s.readingId});
  assert.equal(row.original.requestId,h.writes.at(-1).requestId);assert.equal(row.original.command.action,'acquire');
  await target.queryPending();assert.equal(h.queries.at(-1).requestId,row.original.requestId);assert.equal(h.writes.length,before+1);
 });
});

test('a durable intent changed after the resume cut was read cannot authorize a stale recovered controller lease',async()=>{
 let armed=false,release,entered;const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{entered=r;});
 await harness(async h=>{
  const first=h.connection.getReadingController();await h.connection.startReading(null,first);const s=first.getSnapshot();
  const c=h.reopen();await c.restoreReadings();const target=c.getReadingDrafts().find(r=>r.state.readingId===s.readingId).controller;
  await c.selectReading(target,c.getReadingController());const before=h.writes.length;armed=true;
  const pending=c.resumeReading(target);await started;
  const identity={workId:fixture.workId,lineId:s.lineId,readingId:s.readingId},row=await h.journal.read(identity);
  await h.journal.saveIntent({identity,expectedRevision:row.revision,intent:{intentId:'intervening-local',revision:row.latestIntent.revision+1,raw:{...row.latestIntent.raw,weight:'99'}}});
  release();await assert.rejects(pending);assert.equal(h.writes.length,before);assert.equal(target.getSnapshot().canEdit,false);
  assert.equal((await h.journal.read(identity)).latestIntent.raw.weight,'99');
 },{contextTransform(value){return {...value,journal:{...value.journal,async readWorkRecovery(...args){const cut=await value.journal.readWorkRecovery(...args);if(armed){armed=false;entered();await gate;}return cut;}}};}});
});

for(const cause of ['selection','qualification'])test(`late recovered continuation loses ${cause} before its first fresh lease and cannot dispatch`,async()=>{
 let armed=false,release,entered;const gate=new Promise(r=>{release=r;}),started=new Promise(r=>{entered=r;});
 await harness(async h=>{
  const first=h.connection.getReadingController();await h.connection.startReading(null,first);const id=first.getSnapshot().readingId;
  const before=h.writes.length,c=h.reopen();await c.restoreReadings();const rows=c.getReadingDrafts(),target=rows.find(r=>r.state.readingId===id).controller,other=rows.find(r=>r.controller!==target).controller;
  await c.selectReading(target,c.getReadingController());armed=true;const pending=c.resumeReading(target);await started;
  if(cause==='selection')await c.selectReading(other,target);else h.requalify();
  release();await assert.rejects(pending);assert.equal(h.writes.length,before);assert.equal(target.getSnapshot().canEdit,false);
  assert.equal(h.queries.length,0);
 },{contextTransform(value){return {...value,journal:{...value.journal,async readWorkRecovery(...args){const cut=await value.journal.readWorkRecovery(...args);if(armed){armed=false;entered();await gate;}return cut;}}};}});
});

test('restored latest gross not yet accepted cannot record even after a current master selection; an actual new input event reconciles it',async()=>{
 await harness(async h=>{
  const first=h.connection.getReadingController();await h.connection.startReading(null,first);await first.setInput('weight','55.6');const s=first.getSnapshot();
  const identity={workId:fixture.workId,lineId:s.lineId,readingId:s.readingId},row=await h.journal.read(identity);
  await h.journal.saveIntent({identity,expectedRevision:row.revision,intent:{intentId:'latest-gross',revision:row.latestIntent.revision+1,raw:{...row.latestIntent.raw,weight:'55.7'}}});
  const c=h.reopen();await c.restoreReadings();const target=c.getReadingDrafts().find(r=>r.state.readingId===s.readingId).controller;
  await c.selectReading(target,c.getReadingController());await c.resumeReading(target);
  const product={productId:'7',name:'合成品目',categoryId:null,category:null,unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'12',masterRevision:'b'.repeat(64)};
  await c.selectReadingProduct(product,target);assert.equal(target.getSnapshot().draft.weight,'55.7');assert.equal(target.getSnapshot().canRecord,false);
  await assert.rejects(target.completeReading());assert.equal(h.writes.filter(p=>p.requestKind==='producer').length,0);
  await target.setInput('weight','55.7');assert.equal(target.getSnapshot().canRecord,true);
  assert.equal((await h.journal.read(identity)).acceptedRaw.weight,'55.7');assert.equal(target.getSnapshot().readingId,s.readingId);
 });
});

test('restored latest nonzero unsent deduction cannot be silently converted by selecting a count master',async()=>{
 await harness(async h=>{
  const first=h.connection.getReadingController();await h.connection.startReading(null,first);const s=first.getSnapshot();
  const identity={workId:fixture.workId,lineId:s.lineId,readingId:s.readingId},row=await h.journal.read(identity);
  await h.journal.saveIntent({identity,expectedRevision:row.revision,intent:{intentId:'latest-deduction',revision:row.latestIntent.revision+1,raw:{...row.latestIntent.raw,deductionWeight:'2'}}});
  const c=h.reopen();await c.restoreReadings();const target=c.getReadingDrafts().find(r=>r.state.readingId===s.readingId).controller;
  await c.selectReading(target,c.getReadingController());await c.resumeReading(target);const before=h.writes.length;
  const product={productId:'8',name:'合成本数品目',categoryId:null,category:null,unitCode:'本',unitState:'RESOLVED',defaultWeightDeductionRaw:null,masterRevision:'c'.repeat(64)};
  await assert.rejects(c.selectReadingProduct(product,target),{code:'FIELD_READING_UNIT_CONFLICT'});
  assert.equal(h.writes.length,before);assert.equal(target.getSnapshot().draft.deductionWeight,'2');assert.equal(target.getSnapshot().draft.itemId,'');
  assert.equal((await h.journal.read(identity)).acceptedRaw.deductionWeight,'0');
 });
});

test('known-result original must settle its full view before newer restored intent can resume; continuation itself sends only a fresh lease',async()=>{
 await harness(async h=>{
  const p=await h.stageUnknown(true),identity={workId:fixture.workId,lineId:'seed-line',readingId:'seed-reading'},row=await h.journal.read(identity);
  await h.journal.saveIntent({identity,expectedRevision:row.revision,intent:{intentId:'newer-after-ACK',revision:row.latestIntent.revision+1,raw:{...row.latestIntent.raw,weight:'55.7'}}});
  const c=h.reopen();await c.restoreReadings();const target=c.getReadingDrafts()[0].controller;
  await assert.rejects(c.resumeReading(target));assert.equal(h.writes.length,0);assert.equal(h.queries.length,0);
  await target.refresh();assert.equal((await h.journal.readOperation(p)).phase,'settled');
  assert.equal(target.getSnapshot().draft.weight,'55.7');await c.resumeReading(target);
  assert.deepEqual(h.writes.map(p=>[p.requestKind,p.command.clientSeq]),[['lease',2]]);assert.equal(h.queries.length,0);
  const saved=await h.journal.read(identity);assert.equal(saved.latestIntent.raw.weight,'55.7');assert.equal(saved.acceptedRaw.weight,'55.6');
  await target.setInput('weight','55.7');assert.deepEqual(h.writes.map(p=>p.command.clientSeq),[2,3]);
  assert.equal((await h.journal.read(identity)).acceptedRaw.weight,'55.7');
 });
});
test('a request committed to the journal but stopped before the network is released, not parked as an unknown that no one can resolve',async()=>{
 await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);
  const id0=child.getSnapshot(),identity={workId:fixture.workId,lineId:id0.lineId,readingId:id0.readingId},count=h.writes.length;
  const real=h.journal.commitPrepared.bind(h.journal);
  // The work stops being writable in the window between the journal commit and the network call.
  h.journal.commitPrepared=async(...args)=>{const row=await real(...args);h.changeView(w=>{w.kernel.result.state.lifecycle='closed';});return row;};
  await assert.rejects(child.setInput('weight','55.7'));
  h.journal.commitPrepared=real;
  assert.equal(h.writes.length,count,'nothing reached the network');
  const row=await h.journal.read(identity);
  assert.equal(row.original,null,'the never-sent original is released so it cannot block the work forever');
  assert.equal(row.latestIntent.raw.weight,'55.7','the typed value is still the local draft');
  assert.notEqual(child.getSnapshot().status,'unknown');
  h.changeView(w=>{w.kernel.result.state.lifecycle='open';});
  const again=h.reopen();await again.restoreReadings();
  const restored=again.getReadingDrafts().find(r=>r.state.readingId===identity.readingId);
  assert.ok(restored,'a reload brings the reading back with its draft');
 });
});
test('a work this qualification has never written to gets its client sequence established when it is restored, so the first write and a reload both work',async()=>{
 await harness(async h=>{
  await h.connection.restoreReadings();
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);
  assert.equal(h.writes[0].command.clientSeq,0,'the first durable request of an existing work is sequence zero');
  await child.setInput('weight','74');
  assert.deepEqual(h.writes.map(p=>p.command.clientSeq),h.writes.map((_,i)=>i),'sequence runs 0,1,2 with no gap or repeat');
  const s=child.getSnapshot();
  const again=h.reopen();await again.restoreReadings();
  const restored=again.getReadingDrafts().find(r=>r.state.readingId===s.readingId);
  assert.ok(restored,'the reading comes back after a reload');
  assert.equal(restored.state.draft.weight,'74');
 },{seed:false});
});

test('a request committed to the journal when the lock holder then fails is provably unsent, and the next lock holder releases it instead of finding an unknown that blocks the work',async()=>{
 await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);
  const id0=child.getSnapshot(),identity={workId:fixture.workId,lineId:id0.lineId,readingId:id0.readingId},count=h.writes.length;
  const real=h.journal.commitPrepared.bind(h.journal);
  // The lock holder dies in the window between the journal commit and the network call.
  h.journal.commitPrepared=async(...args)=>{const row=await real(...args);h.disable();return row;};
  await assert.rejects(child.setInput('weight','55.7'));
  h.journal.commitPrepared=real;
  assert.equal(h.writes.length,count,'nothing reached the network');
  h.enable();
  const again=h.reopen();await again.restoreReadings();
  const row=await h.journal.read(identity);
  assert.equal(row.original,null,'the new lock holder released the never-dispatched original');
  const restored=again.getReadingDrafts().find(r=>r.state.readingId===identity.readingId);
  assert.ok(restored);
  assert.notEqual(restored.state.status,'unknown');
  await again.selectReading(restored.controller,again.getReadingController());await again.resumeReading(restored.controller);
  await restored.controller.setInput('weight','55.8');
  assert.ok(h.writes.length>count,'the work accepts writes again');
 });
});
test('once the dispatch marker is written the original may have gone out, so a new lock holder keeps it for query and never releases it',async()=>{
 await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);
  const id0=child.getSnapshot(),identity={workId:fixture.workId,lineId:id0.lineId,readingId:id0.readingId};
  h.lose();await assert.rejects(child.setInput('weight','55.7'));
  h.enable();
  const again=h.reopen();await again.restoreReadings();
  const row=await h.journal.read(identity);
  assert.notEqual(row.original,null,'a possibly-sent original stays parked');
 });
});
test('if the dispatch marker cannot be written nothing is sent',async()=>{
 await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);const count=h.writes.length;
  h.journal.markDispatching=async()=>{throw Object.assign(new Error('quota'),{code:'FIELD_JOURNAL_TRANSACTION_FAILED'});};
  await assert.rejects(child.setInput('weight','55.7'));
  assert.equal(h.writes.length,count,'fail closed: the request was not sent');
 });
});

test('a client-sequence conflict from the server blocks the reading with an explicit error and is never retried',async()=>{
 await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);
  h.reject('CLIENT_SEQUENCE_CONFLICT');
  await assert.rejects(child.setInput('weight','55.7'),{code:'FIELD_CLIENT_SEQUENCE_CONFLICT'});
  assert.equal(child.getSnapshot().status,'blocked');assert.equal(child.getSnapshot().error,'FIELD_CLIENT_SEQUENCE_CONFLICT');
  const count=h.writes.length;
  await assert.rejects(child.setInput('weight','55.8'));
  assert.equal(h.writes.length,count,'no blind retry after the conflict');
 });
});
test('a reading whose possibly-sent request can never be resolved is abandoned on confirmation: the draft stays marked as needing reconciliation and the work accepts writes again',async()=>{
 await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);
  const s=child.getSnapshot(),identity={workId:fixture.workId,lineId:s.lineId,readingId:s.readingId};
  h.lose();await assert.rejects(child.setInput('weight','55.7'));
  assert.equal(child.getSnapshot().status,'unknown');
  await h.connection.abandonUnresolved(child);
  const row=await h.journal.read(identity);
  assert.equal(row.original,null);assert.equal(row.latestIntent.raw.weight,'55.7','the typed value stays as the draft');
  const [record]=await h.journal.readAbandonments(fixture.workId);
  assert.equal(record.terminal.deviceKey,binding.deviceKey);assert.equal(typeof record.requestId,'string');
  const draft=h.connection.getReadingDrafts().find(r=>r.state.readingId===identity.readingId);
  assert.ok(draft,'the draft is still listed');
  assert.equal(draft.needsReview,true,'and marked as needing reconciliation');
  assert.notEqual(draft.state.status,'unknown');assert.equal(draft.state.status,'blocked');assert.equal(draft.state.error,'FIELD_READING_NEEDS_REVIEW');
  const count=h.writes.length;h.unlose();
  const other=h.connection.getReadingDrafts().find(r=>!r.needsReview);assert.ok(other,'the work\'s other reading is still there');
  await h.connection.selectReading(other.controller,h.connection.getReadingController());await h.connection.resumeReading(other.controller);
  await other.controller.setInput('weight','12');
  assert.ok(h.writes.length>count,'the work is no longer blocked: another reading writes again');
 });
});
test('only an unknown reading can be abandoned',async()=>{
 await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);
  await assert.rejects(h.connection.abandonUnresolved(child),{code:'FIELD_ABANDON_REFUSED'});
 });
});

test('giving up is only offered after two consecutive cannot-tell answers and five minutes, and the policy is enforced in logic, not only on screen',async()=>{
 let clock=1760000000000;
 await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);
  h.lose();await assert.rejects(child.setInput('weight','55.7'));
  assert.equal(h.connection.canAbandonReading(child),false);
  await assert.rejects(h.connection.abandonUnresolved(child),{code:'FIELD_ABANDON_REFUSED'});
  await child.queryPending().catch(()=>{});assert.equal(h.connection.canAbandonReading(child),false,'one answer');
  await child.queryPending().catch(()=>{});assert.equal(h.connection.canAbandonReading(child),false,'two answers but the request is young');
  clock+=5*60*1000;assert.equal(h.connection.canAbandonReading(child),true);
  await h.connection.abandonUnresolved(child);
  const [record]=await h.journal.readAbandonments(fixture.workId);assert.ok(record);
 },{abandonPolicy:{minUnknownQueries:2,minAgeMs:5*60*1000},now:()=>clock});
});
test('the field staff clear the needs-review mark themselves; the clearing is recorded and the reading stays a read-only record',async()=>{
 await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);
  const st=child.getSnapshot();h.lose();await assert.rejects(child.setInput('weight','55.7'));
  await h.connection.abandonUnresolved(child);
  const draft=h.connection.getReadingDrafts().find(r=>r.state.readingId===st.readingId);assert.equal(draft.needsReview,true);
  await h.connection.acknowledgeReview(draft.controller);
  const after=h.connection.getReadingDrafts().find(r=>r.state.readingId===st.readingId);
  assert.equal(after.needsReview,false);
  const [record]=await h.journal.readAbandonments(fixture.workId);assert.equal(typeof record.acknowledgedAt,'number');
  const again=h.reopen();await again.restoreReadings();
  const restored=again.getReadingDrafts().find(r=>r.state.readingId===st.readingId);
  assert.ok(restored,'it is still there after a reload');assert.equal(restored.needsReview,false);assert.equal(restored.state.status,'blocked');
 });
});

// A lease lives 60 s on the server. Editing "any line any time" means the page keeps its own lease alive while the reading is
// open and idle, instead of failing the first edit after a pause.
function fakeClock(){let t=0,n=0;const timers=new Map();return {setTimeout(fn,ms){const id=++n;timers.set(id,{at:t+ms,fn});return id;},clearTimeout(id){timers.delete(id);},pending:()=>timers.size,
 async advance(ms){const end=t+ms;for(;;){const due=[...timers].filter(([,v])=>v.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!due)break;timers.delete(due[0]);t=due[1].at;due[1].fn();for(let i=0;i<600;i++)await new Promise(r=>setImmediate(r));}t=end;}};}
const renews=h=>h.writes.filter(p=>p.requestKind==='lease'&&p.command.action==='renew');
// Each write hashes on the crypto thread pool (real time, not this clock): a loaded CI runner can take longer than any fixed
// number of turns (#996 run 39308100183 saw 1 of 2). This clock then jumps 25 s while the reply is still being handled, which real
// time never does. Wait in real time, bounded, until the reading is idle again (renewal sent, reply handled, timer re-armed).
async function settle(cond,ms=5000){const end=Date.now()+ms;while(!cond()&&Date.now()<end)await new Promise(r=>setImmediate(r));}
test('an open idle reading renews its lease on its own before it can expire, and keeps doing so',async()=>{
 const clock=fakeClock();
 // Every hash takes 30 ms here, as on a loaded runner: without settle() this run fails every time, not one run in many.
 const subtle=globalThis.crypto.subtle,digest=subtle.digest;Object.defineProperty(subtle,'digest',{configurable:true,value:(...a)=>new Promise(r=>setTimeout(r,30)).then(()=>digest.apply(subtle,a))});
 try{await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);
  const idle=n=>()=>{const v=child.getSnapshot();return renews(h).length>=n&&clock.pending()>0&&v.status==='ready'&&!v.pendingCount;};
  await settle(idle(0));assert.equal(renews(h).length,0);
  await clock.advance(26000);await settle(idle(1));assert.equal(renews(h).length,1,'first renew inside the 60 s lease');
  await clock.advance(26000);await settle(idle(2));assert.equal(renews(h).length,2,'and again');
  await child.setInput('weight','12');
  assert.equal(child.getSnapshot().status,'ready','editing after pauses still works because the lease was kept');
 },{clock});}finally{delete subtle.digest;}
});
test('a reading that is finished with does not keep renewing',async()=>{
 const clock=fakeClock();
 await harness(async h=>{
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);
  child.invalidate();const before=h.writes.length;
  await clock.advance(120000);assert.equal(h.writes.length,before,'no request after the reading is gone');
 },{clock});
});

// Real-backend find (isolated #549 run): a brand-new work has nothing in the journal. Hydration ended with a notification while it was
// still marked as restoring, so a screen that re-read the reading controller then got null and showed "could not open the work"
// until the next poll. The last notification must be one a listener can act on.
test('after hydration of a work with no journalled readings, the last notification sees a usable reading controller',async()=>{
 await harness(async h=>{
  const c=h.connection;const seen=[];
  c.subscribeReadings(()=>seen.push(c.getReadingController()));
  await c.restoreReadings();await new Promise(resolve=>setImmediate(resolve));
  assert.ok(seen.length>0,'hydration must notify');
  assert.notEqual(seen[seen.length-1],null,'the last notification must see a reading controller, not the restoring placeholder');
 },{seed:false});
});

// Real-backend find (P1-2): after a reload a restored draft sat behind "確認中 / いまは入力できません" with no way out. The connection now says
// when a restored reading can be continued (the notice shows one button); a fresh reading cannot be "resumed".
test('a reading restored after a reload can be resumed from the screen; a fresh one cannot',async()=>{
 await harness(async h=>{
  const live=h.connection.getReadingController();
  assert.equal(h.connection.canResumeReading(live),false,'a live, never-restored reading is not offered "resume"');
  const c=h.reopen();await c.restoreReadings();
  const restored=c.getReadingDrafts().find(r=>r.state.readingId==='seed-reading').controller;
  assert.equal(restored.getSnapshot().status,'blocked');
  assert.equal(restored.getSnapshot().error,'FIELD_READING_RECOVERY_REQUIRED');
  assert.equal(c.canResumeReading(restored),true,'the restored draft can be continued');
  await c.selectReading(restored,c.getReadingController());
  await c.resumeReading(restored);
  assert.equal(restored.getSnapshot().canEdit,true,'after "continue" the person can type again');
 });
});

for(const [field,value] of [['tareWeight','5.200'],['tareWeight',''],['dustRate','5'],['dustRate','']])test(`restored optional ${field}=${JSON.stringify(value)} needs its own ACK before recording a legacy four-key reading`,async()=>{
 await harness(async h=>{
  const saved=await productDraft(h),identity={workId:fixture.workId,lineId:saved.lineId,readingId:saved.readingId},row=await h.journal.read(identity);
  assert.equal(Object.hasOwn(row.acceptedRaw,field),false);
  await h.journal.saveIntent({identity,expectedRevision:row.revision,intent:{intentId:'latest-optional',revision:row.latestIntent.revision+1,raw:{...row.latestIntent.raw,[field]:value}}});
  h.setCatalog([{...resumeProduct,defaultDustRateRaw:'7.5'}]);
  const {connection,child}=await restoredProductDraft(h,saved);await connection.resumeReading(child);
  assert.equal(child.getSnapshot().draft[field],value);assert.equal(child.getSnapshot().canRecord,false);
  assert.equal(Object.hasOwn((await h.journal.read(identity)).acceptedRaw,field),false);
  await assert.rejects(child.completeReading());assert.equal(h.writes.filter(p=>p.requestKind==='producer').length,0);
  await child.setInput(field,value);
  assert.equal(child.getSnapshot().canRecord,true);assert.equal((await h.journal.read(identity)).acceptedRaw[field],value);
  assert.equal(h.writes.at(-1).command.payload.field,field);assert.equal(h.writes.at(-1).command.payload.value,value);
 });
});
// DT3 2026-10-13 14:20 (production): a correction the server refused before #823 stayed parked in the device journal and the car
// refused every later write. The refusal changed nothing, so the next write lets it go and goes ahead.
test('a refused correction parked by an earlier release no longer locks the car',async()=>{
 await harness(async h=>{
  const identity={workId:fixture.workId,lineId:'seed-line',readingId:'seed-reading'},row=await h.journal.read(identity);
  const clientSeq=await h.journal.readNextSeq(fixture.workId,{requireExisting:true});
  const p={requestKind:'producer',requestId:'parked-correct',workId:identity.workId,digest:'d'.repeat(64),command:{requestId:'parked-correct',...identity,epoch:2,expectedVersion:1,fence:1,clientSeq,type:'correctReading',payload:{inputs:blank,reason:null,masterRevision:'f'.repeat(64),target:null,pendingContext:null}}};
  const refused={action:'correctReading',requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'INVALID_READING',changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null};
  await h.journal.commitPrepared({identity,expectedRevision:row.revision,prepared:p},()=>{});
  await h.journal.markResolved({identity,expectedRevision:row.revision+1,prepared:p,result:refused});
  const child=h.connection.getReadingController();await h.connection.startReading(null,child);
  assert.ok(h.writes.length>0,'the new reading is written');
  assert.equal((await h.journal.read(identity)).original,null,'the refused correction is let go');
 });
});
test('an unknown original is still never let go by that release',async()=>{
 await harness(async h=>{
  await h.stageUnknown();const child=h.connection.getReadingController();
  await assert.rejects(h.connection.startReading(null,child));assert.equal(h.writes.length,0);
 });
});
