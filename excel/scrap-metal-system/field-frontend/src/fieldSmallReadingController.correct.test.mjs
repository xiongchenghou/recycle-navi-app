import test from 'node:test';
import {calculateFieldFiveMeasurement} from './fieldFiveMeasurement.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFieldSmallReadingController } from './fieldSmallReadingController.mjs';
import { openFieldRecoveryJournal } from './fieldRecoveryJournal.mjs';
import { createFieldReadingJournalLane } from './fieldReadingJournalLane.mjs';
import { createFieldWorkSequenceLane } from './fieldWorkSequenceLane.mjs';
import { makeIdbDouble } from './test-support/fieldIdbDouble.mjs';
const fixture=JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json',import.meta.url),'utf8')).result;
const product={productId:'9007199254740993',name:'銅',categoryId:null,category:null,unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'12',masterRevision:'b'.repeat(64)},productWithFixed=product;
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
function setup(options={}){
 let view=structuredClone(fixture),state={status:'ready',workId:view.workId,view},seq=0,ids=0,version=1,fence=1,cursor=20;const sent=[],prepared=[],queries=[],listeners=new Set(),conflicts=[],replays=[];
 const currentRaw=()=>{const raw={...prepared.find(p=>p.command.type==='appendReading')?.command.payload.inputs};for(const p of sent){if(p.command.type==='inputChanged')raw[p.command.payload.field]=p.command.payload.value;if(p.command.type==='correctReading')Object.assign(raw,p.command.payload.inputs);}return raw;};
 const fullSource=()=>{const raw=currentRaw();if(!Object.hasOwn(raw,'tareWeight')&&!Object.hasOwn(raw,'dustRate'))return {};const {grossDecimal,tareDecimal,dustRateDecimal,deductionDecimal}=calculateFieldFiveMeasurement(raw);return {measurementVersion:2,grossDecimal,tareDecimal,dustRateDecimal,deductionDecimal};};
 const work={getSnapshot:()=>state,subscribe:f=>{listeners.add(f);return()=>listeners.delete(f);},observeWriteCursor(c){cursor=Math.max(cursor,c.seq);},async refresh(){
  const p=prepared.find(p=>p.command.type==='appendReading'),c=p?.command;if(c){
   const values={...c.payload.inputs};for(const r of sent)if(r.command.type==='inputChanged')values[r.command.payload.field]=r.command.payload.value;
   const done=sent.filter(r=>['completeReading','correctReading'].includes(r.command.type)).at(-1),corr=sent.filter(r=>r.command.type==='correctReading').at(-1);if(corr)Object.assign(values,corr.command.payload.inputs);
   view=structuredClone(fixture);view.atCursor=view.kernel.result.cursor={epoch:2,seq:cursor};view.kernel.result.state.seq=view.kernel.result.summary.seq=cursor;
   view.kernel.result.state.lines[c.lineId]={lineId:c.lineId,version,fence,readings:{[c.readingId]:{inputs:values,recorded:done?{readingId:c.readingId,value:Object.hasOwn(values,'tareWeight')||Object.hasOwn(values,'dustRate')?Number(calculateFieldFiveMeasurement(values).netDecimal):Number(values.weight)-Number(values.deductionWeight||'0'),unitCode:'kg',source:'small'}:null,createdByRequestId:c.requestId}}};
   view.kernel.result.leases.push({lineId:c.lineId,held:true,holderRef:'現場',expiresAtMs:view.kernel.result.leaseAsOfMs+60000});
   view.fieldState.sourceStates.push({lineId:c.lineId,rawLineVersion:version,latestSourceVersion:done?cursor:null,rawDirty:!done,pendingContext:null,coreGate:'UNADOPTED'});
   view.readingSources.push({lineId:c.lineId,readingId:c.readingId,currentLineVersion:version,sourceStatus:done?'AUTHORITATIVE':'UNRECORDED',recordedSource:done?{sourceVersion:cursor,sourceEpoch:2,sourceLineId:c.lineId,sourceLineVersion:version,productId:values.itemId||product.productId,source:'small',unitCode:values.unitCode||'kg',masterRevision:corr?corr.command.payload.masterRevision:product.masterRevision,grossDecimal:values.weight,deductionDecimal:values.deductionWeight||'0',...fullSource()}:null});
   view.readingSources.sort((a,b)=>a.lineId<b.lineId?-1:a.lineId>b.lineId?1:a.readingId<b.readingId?-1:1);
  }
  if(options.mutateView)options.mutateView(view);state={...state,view};for(const f of listeners)f();
 }};
 const accepted=p=>{
  const c=p.command;cursor++;if(c.type==='inputChanged'||p.requestKind==='producer')version++;
  if(p.requestKind==='producer')return {action:c.type,requestId:p.requestId,workId:state.workId,outcome:'accepted',reasonCode:null,changed:true,cursor:{epoch:2,seq:cursor},affectedLines:[{lineId:c.lineId,lineVersion:version,fence}],recordedSources:[{readingId:c.readingId,sourceVersion:cursor,grossDecimal:currentRaw().weight,deductionDecimal:currentRaw().deductionWeight||'0',unitCode:'kg',...fullSource()}],tombstones:null,fieldState:{fieldPart:{status:'weighing',version:1,changedAtCursor:{epoch:2,seq:20}},sourceStates:[{lineId:c.lineId,rawLineVersion:version,latestSourceVersion:cursor,rawDirty:false,pendingContext:null,coreGate:'UNADOPTED'}]}};
  return {requestId:p.requestId,workId:state.workId,outcome:'accepted',reasonCode:null,cursor:{epoch:2,seq:cursor},lineVersion:version,fence,...(p.requestKind==='lease'?{lease:{held:true,holderRef:'現場',expiresAtMs:1790985660000}}:{})};
 };
 const client={async prepare(kind,command){const p=Object.freeze({requestKind:kind,requestId:command.requestId,workId:state.workId,command:structuredClone(command),digest:'a'.repeat(64)});prepared.push(p);return p;},async send(p){
  if(options.beforeCas)options.beforeCas(p);
  // cas: 後端と同じく版で判定する（同時編集 #1478・借りは見ない）
  if(options.cas&&p.requestKind!=='lease'&&p.command.expectedVersion!==null&&p.command.expectedVersion!==undefined&&p.command.expectedVersion!==version){conflicts.push(p);return p.requestKind==='producer'?{action:p.command.type,requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'VERSION_CONFLICT',changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null}:{requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'VERSION_CONFLICT',cursor:null,lineVersion:null,fence:null};}
  sent.push(p);return options.send?options.send(p,accepted):accepted(p);},async queryOutcome(p){queries.push(p);return options.query?options.query(p,accepted):accepted(p);},...(options.replay?{async replay(p){replays.push(p);return options.replay(p,accepted);}}:{})};
 const controller=createFieldSmallReadingController({client,workController:work,allocateId:()=>`new-${++ids}`,allocateClientSeq:options.allocateClientSeq??(()=>seq++),...(options.canWrite?{canWrite:options.canWrite}:{}),...(options.persistence?{persistence:options.persistence}:{}),...(options.sequenceTurn?{sequenceTurn:options.sequenceTurn}:{}),...(options.timers?{timers:options.timers}:{}),...(options.leaseRenewMs?{leaseRenewMs:options.leaseRenewMs}:{}),...(options.leaseWrites===false?{leaseWrites:false}:{})});
 // 内場（別の書き手）が同じ行へ書いた: 版が進み、値は送った順に重なる（sent に印つきで並べる）
 // asInput: 未記録の読みには内場も格ごとの inputChanged で書く
 const officeWrite=(inputs,{asInput=false,masterRevision}={})=>{const c=prepared.find(p=>p.command.type==='appendReading')?.command;
  if(asInput)for(const [field,value] of Object.entries(inputs))sent.push({office:true,requestKind:'line',command:{type:'inputChanged',lineId:c.lineId,readingId:c.readingId,payload:{field,value}}});
  else sent.push({office:true,requestKind:'producer',command:{type:'correctReading',lineId:c.lineId,readingId:c.readingId,payload:{inputs,...(masterRevision?{masterRevision}:{})}}});
  version++;cursor++;};
 return {controller,sent,prepared,queries,replays,work,accepted,conflicts,officeWrite,getView:()=>view};
}
const initial={weight:'',deductionWeight:'0'};

async function recorded(options={}){
 const h=setup(options);await h.controller.start(product,initial);await h.controller.setInput('weight','55');await h.controller.setInput('deductionWeight','2');
 await h.controller.completeReading();assert.equal(h.controller.getSnapshot().status,'recorded');return h;
}
const writes=h=>h.sent.length;
const correctionOf=h=>h.sent.filter(r=>!r.office&&r.command.type==='correctReading');

test('a recorded reading on an unadopted line can be corrected: edits stay local, one confirmation sends lease + correctReading',async()=>{
 const h=await recorded();
 await h.controller.beginCorrection();
 assert.equal(h.controller.getSnapshot().status,'ready');assert.equal(h.controller.getSnapshot().canEdit,true);
 const before=writes(h);
 await h.controller.setInput('weight','60');
 assert.equal(writes(h),before,'typing a correction sends nothing');
 assert.equal(h.controller.getSnapshot().canRecord,true);
 await h.controller.submitCorrection();
 const c=correctionOf(h);assert.equal(c.length,1);
 const cmd=c[0].command;
 assert.deepEqual(cmd.payload.inputs,{itemId:product.productId,unitCode:'kg',weight:'60',deductionWeight:'2'});
 assert.equal(cmd.payload.reason,null);assert.equal(cmd.payload.target,null);assert.equal(cmd.payload.pendingContext,null);
 assert.equal(cmd.payload.masterRevision,product.masterRevision);
 assert.ok(h.sent.some(r=>r.requestKind==='lease'&&r.command.action==='acquire'&&h.sent.indexOf(r)>h.sent.findIndex(x=>x.command.type==='completeReading')),'a lease is taken before the correction');
 assert.equal(h.controller.getSnapshot().status,'recorded');
 assert.equal(h.getView().readingSources.find(s=>s.readingId===cmd.readingId).recordedSource.grossDecimal,'60');
});
test('correcting can change the product; the new product\'s master revision is what is recorded',async()=>{
 const h=await recorded();await h.controller.beginCorrection();
 const other={...product,productId:'9007199254740994',name:'鉄',masterRevision:'c'.repeat(64)};
 await h.controller.selectProduct(other);
 assert.equal(h.controller.getSnapshot().draft.itemId,other.productId);
 await h.controller.submitCorrection();
 assert.equal(correctionOf(h)[0].command.payload.masterRevision,other.masterRevision);
 assert.equal(correctionOf(h)[0].command.payload.inputs.itemId,other.productId);
});
test('nothing to send when nothing changed; a reading that is not recorded cannot be corrected',async()=>{
 const h=await recorded();await h.controller.beginCorrection();
 assert.equal(h.controller.getSnapshot().canRecord,false);
 await assert.rejects(h.controller.submitCorrection(),{code:'FIELD_READING_UNAVAILABLE'});
 const fresh=setup();await fresh.controller.start(product,initial);
 await assert.rejects(fresh.controller.beginCorrection(),{code:'FIELD_READING_UNAVAILABLE'});
});
test('a line that has been adopted by the office is not corrected here (the pending-revision path is separate)',async()=>{
 let adopted=false;
 const h=await recorded({mutateView:view=>{if(!adopted)return;const s=view.fieldState.sourceStates[view.fieldState.sourceStates.length-1];
  s.coreGate='EDITABLE_PENDING';s.pendingContext={sourceId:s.lineId,activeAdoptionId:'00000000-0000-4000-8000-0000000000a1',pendingRevisionId:'00000000-0000-4000-8000-0000000000a2',pendingRawVersion:s.rawLineVersion,baseCoreSlipVersion:1,bindingId:'00000000-0000-4000-8000-0000000000a3',bindingVersion:1};}});
 adopted=true;const before=writes(h);
 await assert.rejects(h.controller.beginCorrection());
 assert.equal(writes(h),before);assert.equal(h.controller.getSnapshot().status,'recorded');
});
test('a correction the server rejects blocks with its reason, keeps the draft and sends nothing more',async()=>{
 const h=await recorded({send:async(p,accepted)=>p.command.type==='correctReading'?{action:'correctReading',requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'VERSION_CONFLICT',changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null}:accepted(p)});
 await h.controller.beginCorrection();await h.controller.setInput('weight','60');
 await assert.rejects(h.controller.submitCorrection());
 assert.equal(h.controller.getSnapshot().status,'blocked');assert.equal(h.controller.getSnapshot().error,'FIELD_VERSION_CONFLICT');
 assert.equal(h.controller.getSnapshot().draft.weight,'60');
 const before=writes(h);await assert.rejects(h.controller.submitCorrection());assert.equal(writes(h),before);
});
test('a correction whose outcome is unknown is queried, never re-sent',async()=>{
 let lost=true;
 const h=await recorded({send:async(p,accepted)=>{if(p.command.type==='correctReading'&&lost)throw Error('ACK lost');return accepted(p);},
  query:async(p,accepted)=>accepted(p)});
 await h.controller.beginCorrection();await h.controller.setInput('weight','60');
 await assert.rejects(h.controller.submitCorrection());
 assert.equal(h.controller.getSnapshot().status,'unknown');
 const sentBefore=correctionOf(h).length;lost=false;
 await h.controller.queryPending();
 assert.equal(correctionOf(h).length,sentBefore,'the same request is queried, not sent again');
 assert.equal(h.controller.getSnapshot().status,'recorded');
});

test('the snapshot says when a reading is being corrected (begin → true; cancel or a recorded correction → false)',async()=>{
 const h=await recorded();assert.equal(h.controller.getSnapshot().correcting,false);
 await h.controller.beginCorrection();assert.equal(h.controller.getSnapshot().correcting,true);
 await h.controller.cancelCorrection();assert.equal(h.controller.getSnapshot().correcting,false);
 await h.controller.beginCorrection();await h.controller.setInput('weight','60');await h.controller.submitCorrection();
 assert.equal(h.controller.getSnapshot().correcting,false);assert.equal(h.controller.getSnapshot().status,'recorded');
});

test('a lease renewal that finishes while a correction is being typed does not switch 修正を送る off (canRecord follows the correction, not the unchanged accepted draft)',async()=>{
 let renew=null;const timers={setTimeout:(fn)=>{renew=fn;return 1;},clearTimeout(){renew=null;}};
 const h=await recorded({timers,leaseRenewMs:1000});
 await h.controller.beginCorrection();await h.controller.setInput('weight','60');
 assert.equal(h.controller.getSnapshot().canRecord,true,'typed correction is ready to send');
 assert.equal(typeof renew,'function','the renewal timer is armed while the correction is open');
 renew();await new Promise(r=>setTimeout(r,50));
 assert.equal(h.controller.getSnapshot().status,'ready');
 assert.equal(h.controller.getSnapshot().canRecord,true,'still ready to send after the renewal settled');
});


test('explicit correction initializes missing full-measurement keys with historical zero; cancel restores legacy raw',async()=>{
 const h=await recorded(),before=writes(h),legacy=structuredClone(h.controller.getSnapshot().draft);
 await h.controller.beginCorrection({...product,defaultDustRateRaw:'5.00'});
 assert.equal(h.controller.getSnapshot().draft.tareWeight,'0');
 assert.equal(h.controller.getSnapshot().draft.dustRate,'0');
 assert.equal(h.controller.getSnapshot().canRecord,true);
 assert.equal(writes(h),before);
 await h.controller.setInput('dustRate','');
 await h.controller.selectProduct({...product,defaultDustRateRaw:'8'});
 assert.equal(h.controller.getSnapshot().draft.dustRate,'');
 await h.controller.cancelCorrection();assert.deepEqual(h.controller.getSnapshot().draft,legacy);
 assert.equal(writes(h),before);h.controller.invalidate();
});


test('full four raw values reach one complete and one correction on the same reading with v2 source verification',async()=>{
 const h=setup(),p={...product,defaultDustRateRaw:'5.00'};
 await h.controller.start(p,{weight:'85.20',deductionWeight:'3.20',tareWeight:'5.200'});
 assert.equal(h.controller.getSnapshot().canRecord,true);await h.controller.completeReading();
 assert.equal(h.controller.getSnapshot().status,'recorded');
 const lineId=h.controller.getSnapshot().lineId,readingId=h.controller.getSnapshot().readingId;
 assert.equal(h.getView().kernel.result.state.lines[lineId].readings[readingId].recorded.value,72.8);
 assert.equal(h.getView().readingSources.find(s=>s.readingId===readingId).recordedSource.tareDecimal,'5.200');
 await h.controller.beginCorrection(p);await h.controller.setInput('dustRate','');
 await h.controller.selectProduct({...p,defaultDustRateRaw:'9'});
 assert.equal(h.controller.getSnapshot().draft.dustRate,'');await h.controller.submitCorrection();
 const cmd=correctionOf(h)[0].command;assert.equal(cmd.lineId,lineId);assert.equal(cmd.readingId,readingId);
 assert.deepEqual(cmd.payload.inputs,{itemId:p.productId,unitCode:'kg',weight:'85.20',deductionWeight:'3.20',tareWeight:'5.200',dustRate:''});
 assert.equal(h.getView().kernel.result.state.lines[lineId].readings[readingId].recorded.value,76.8);
 assert.equal(h.controller.getSnapshot().status,'recorded');h.controller.invalidate();
});


test('legacy 100 kg correction keeps historical zero tare and rate despite a current master rate of 5 percent',async()=>{
 const product={...productWithFixed,defaultWeightDeductionRaw:null};
 const h=setup();await h.controller.start(product,{weight:'100',deductionWeight:'0'});await h.controller.completeReading();
 const before=structuredClone(h.controller.getSnapshot().draft),lineId=h.controller.getSnapshot().lineId,readingId=h.controller.getSnapshot().readingId;
 assert.equal(h.getView().kernel.result.state.lines[lineId].readings[readingId].recorded.value,100);
 assert.equal(Object.hasOwn(h.getView().readingSources.find(s=>s.readingId===readingId).recordedSource,'measurementVersion'),false);
 await h.controller.beginCorrection({...product,defaultDustRateRaw:'5'});
 assert.deepEqual(h.controller.getSnapshot().draft,{...before,tareWeight:'0',dustRate:'0'});
 assert.equal(calculateFieldFiveMeasurement(h.controller.getSnapshot().draft).netDecimal,'100');
 await h.controller.submitCorrection();
 assert.deepEqual(correctionOf(h)[0].command.payload.inputs,{...before,tareWeight:'0',dustRate:'0'});
 assert.equal(h.getView().kernel.result.state.lines[lineId].readings[readingId].recorded.value,100);
 h.controller.invalidate();
});


test('choosing a full-contract product during a legacy correction also retains zero-compatible history',async()=>{
 const h=await recorded();await h.controller.beginCorrection();
 assert.equal(Object.hasOwn(h.controller.getSnapshot().draft,'dustRate'),false);
 await h.controller.selectProduct({...product,defaultDustRateRaw:'7.5'});
 assert.equal(h.controller.getSnapshot().draft.tareWeight,'0');assert.equal(h.controller.getSnapshot().draft.dustRate,'0');
 await h.controller.setInput('dustRate','');await h.controller.selectProduct({...product,defaultDustRateRaw:'9'});
 assert.equal(h.controller.getSnapshot().draft.dustRate,'');
 await h.controller.cancelCorrection();assert.equal(Object.hasOwn(h.controller.getSnapshot().draft,'dustRate'),false);h.controller.invalidate();
});

test('an earlier row whose idle lease renewal falls due after the next row started stays quiet and never blocks the current row (real backend: the 5th 1-2-Enter froze)',async()=>{
 // Durable composition: a write needs the work-sequence turn, and only the current reading may write.
 let renew=null,current=true,turn=0;const timers={setTimeout:(fn)=>{renew=fn;return 1;},clearTimeout(){renew=null;}};
 const h=setup({timers,leaseRenewMs:1000,canWrite:()=>current,sequenceTurn:op=>op(turn++)});
 await h.controller.start(product,initial);await h.controller.setInput('weight','12');
 assert.equal(h.controller.getSnapshot().status,'ready');assert.equal(typeof renew,'function','the idle renewal is armed');
 const before=h.prepared.length;
 current=false; // the operator picked the next item: another reading is now the current one
 renew();await new Promise(r=>setTimeout(r,50));
 assert.equal(h.prepared.length,before,'no lease renewal is prepared for a reading that is not the current one');
 assert.equal(h.controller.hasPending(),false,'nothing is left queued, so the current row is not held back');
 assert.equal(h.controller.getSnapshot().status,'ready','the earlier row is not marked unverified');
 current=true;assert.equal(typeof renew,'function','the renewal is re-armed for when this row becomes current again');
 renew();await new Promise(r=>setTimeout(r,50));
 assert.equal(h.sent.filter(p=>p.requestKind==='lease'&&p.command.action==='renew').length,1,'once current again, the idle renewal goes out');
 assert.equal(h.controller.getSnapshot().status,'ready');
});
// DT3 2026-10-13: a refused correction parked in the journal froze the car; the screen offered 修正をやめる but it could not run.
test('a refused correction is let go by the journal and 修正をやめる returns to the recorded reading',async()=>{
 const released=[];
 const h=await recorded({persistence:{async markResolved(){},async settle(){},async releaseRejected(p){released.push(p.command.type);}},
  send:async(p,accepted)=>p.command.type==='correctReading'?{action:'correctReading',requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'INVALID_READING',changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null}:accepted(p)});
 const before=structuredClone(h.controller.getSnapshot().draft);
 await h.controller.beginCorrection();await h.controller.setInput('weight','60');
 await assert.rejects(h.controller.submitCorrection(),{code:'FIELD_INVALID_READING'});
 assert.deepEqual(released,['correctReading']);assert.equal(h.controller.hasPending(),false);
 await h.controller.cancelCorrection();
 assert.equal(h.controller.getSnapshot().status,'recorded');assert.deepEqual(h.controller.getSnapshot().draft,before);
});

// ── 同時編集（設計 v3 §1・§4・#1478）: leaseWrites=false ──
test('coedit: a correction sends no lease (the server judges the cell by version only)',async()=>{
 const h=await recorded({leaseWrites:false,cas:true});
 assert.equal(h.sent.filter(r=>r.requestKind==='lease').length,0,'no lease while recording either');
 await h.controller.beginCorrection();await h.controller.setInput('weight','60');await h.controller.submitCorrection();
 assert.equal(h.sent.filter(r=>r.requestKind==='lease').length,0);
 assert.equal(correctionOf(h).length,1);assert.equal(h.controller.getSnapshot().status,'recorded');
});
test('coedit: VERSION_CONFLICT on a correction re-reads, overlays only the cells this device changed, and resends with a new requestId',async()=>{
 const h=await recorded({leaseWrites:false,cas:true});
 await h.controller.beginCorrection();await h.controller.setInput('weight','60');
 h.officeWrite({itemId:product.productId,unitCode:'kg',weight:'55',deductionWeight:'7'}); // 内場は控除を直した（重量は触っていない）
 await h.controller.submitCorrection();
 assert.equal(h.conflicts.length,1,'the first send hit the newer version');
 const c=correctionOf(h);assert.equal(c.length,1,'one accepted correction');
 assert.notEqual(c[0].requestId,h.conflicts[0].requestId,'a new requestId, never a replay');
 assert.deepEqual(c[0].command.payload.inputs,{itemId:product.productId,unitCode:'kg',weight:'60',deductionWeight:'7'},'mine (weight) over theirs (deduction kept)');
 assert.equal(h.queries.length,0,'not treated as unknown');
 const s=h.controller.getSnapshot();assert.equal(s.status,'recorded');assert.deepEqual(s.draft,{itemId:product.productId,unitCode:'kg',weight:'60',deductionWeight:'7'});
});
test('coedit: the office changed the product while this device changed only the weight — the resend carries the office product AND its master revision (Codex #1479 P2)',async()=>{
 const h=await recorded({leaseWrites:false,cas:true});
 await h.controller.beginCorrection();await h.controller.setInput('weight','60');
 const other='9007199254740995',otherRevision='c'.repeat(64);
 h.officeWrite({itemId:other,unitCode:'kg',weight:'55',deductionWeight:'2'},{masterRevision:otherRevision}); // 内場は品目だけ直した
 await h.controller.submitCorrection();
 assert.equal(h.conflicts.length,1);
 const c=correctionOf(h);assert.equal(c.length,1);
 assert.deepEqual(c[0].command.payload.inputs,{itemId:other,unitCode:'kg',weight:'60',deductionWeight:'2'},'office product kept, my weight on top');
 assert.equal(c[0].command.payload.masterRevision,otherRevision,'the revision follows the product actually sent (never A\'s revision with B\'s item)');
});
test('coedit: the office changed the product but the newer record has no master revision for it — do not resend a product without its own revision (A #1479 F17)',async()=>{
 const h=await recorded({leaseWrites:false,cas:true});
 await h.controller.beginCorrection();await h.controller.setInput('weight','62');
 h.officeWrite({itemId:'9007199254740996',unitCode:'kg',weight:'55',deductionWeight:'2'}); // 内場が品目を直したが、記録に品目の版が無い
 const out=await h.controller.submitCorrection().then(()=>null,e=>e);
 assert.equal(h.conflicts.length,1,'the first send hit the newer version');
 assert.equal(correctionOf(h).length,0,'never resent with a product whose revision is unknown');
 assert.equal(out?.code,'FIELD_VERSION_CONFLICT','stops as an ordinary conflict (the person sees the newer value)');assert.equal(h.controller.getSnapshot().draft.weight,'62','the typed weight is kept');
});
test('coedit: the office changed the product but the newer record still names another product (a revision is there) — do not resend that product with a revision that is not its own (A #1481 意見 1・F17b)',async()=>{
 // 行の値は内場の新しい品目、記録（recordedSource）は別の品目のまま版だけ持っている場面。版が有っても品目が食い違えば、その版はこの品目の物ではない
 const other='9007199254740997';let lagging=false;
 const h=await recorded({leaseWrites:false,cas:true,mutateView:v=>{if(lagging)for(const r of v.readingSources)if(r.recordedSource&&r.recordedSource.productId===other)r.recordedSource.productId=product.productId;}});
 await h.controller.beginCorrection();await h.controller.setInput('weight','63');
 h.officeWrite({itemId:other,unitCode:'kg',weight:'55',deductionWeight:'2'},{masterRevision:'d'.repeat(64)});lagging=true; // 内場が品目を直した・記録の品目は食い違う・版は有る
 const out=await h.controller.submitCorrection().then(()=>null,e=>e);
 assert.equal(h.conflicts.length,1,'the first send hit the newer version');
 const src=h.getView().readingSources.find(r=>r.recordedSource?.masterRevision==='d'.repeat(64))?.recordedSource;
 assert.equal(src?.productId,product.productId,'the scene really is: a revision is recorded, for a product other than the line\'s');
 assert.equal(correctionOf(h).length,0,'never resent with the office product under a revision recorded for another product');
 assert.equal(out?.code,'FIELD_VERSION_CONFLICT','stops as an ordinary conflict (the person sees the newer value)');assert.equal(h.controller.getSnapshot().draft.weight,'63','the typed weight is kept');
});
test('coedit: when this device changed the product itself, the resend keeps this device\'s product and its revision',async()=>{
 const h=await recorded({leaseWrites:false,cas:true});
 await h.controller.beginCorrection();
 const mine={...product,productId:'9007199254740997',masterRevision:'d'.repeat(64)};
 await h.controller.selectProduct(mine);
 h.officeWrite({itemId:product.productId,unitCode:'kg',weight:'55',deductionWeight:'7'},{masterRevision:product.masterRevision});
 await h.controller.submitCorrection();
 const c=correctionOf(h);assert.equal(c.length,1);
 assert.equal(c[0].command.payload.inputs.itemId,mine.productId);assert.equal(c[0].command.payload.inputs.deductionWeight,'7');
 assert.equal(c[0].command.payload.masterRevision,mine.masterRevision);
});
test('coedit: three conflicts in a row stop with FIELD_READING_COEDIT_STOPPED and keep the typed value',async()=>{
 let h;h=await recorded({leaseWrites:false,cas:true,beforeCas:p=>{if(!p.office&&p.command.type==='correctReading')h.officeWrite({itemId:product.productId,unitCode:'kg',weight:'55',deductionWeight:'2'});}}); // 内場が毎回先に書く
 await h.controller.beginCorrection();await h.controller.setInput('weight','61');
 await assert.rejects(h.controller.submitCorrection(),{code:'FIELD_READING_COEDIT_STOPPED'});
 assert.equal(h.conflicts.length,4,'first send + 3 resends, then stop');
 assert.equal(correctionOf(h).length,0);
 const s=h.controller.getSnapshot();assert.equal(s.error,'FIELD_READING_COEDIT_STOPPED');assert.equal(s.draft.weight,'61','the typed value stays');
 assert.equal(s.correcting,true,'still correcting: the screen can send again or cancel');
});
test('coedit: different cells of the same line edited alternately five times each never stop and lose nothing',async()=>{
 const h=await recorded({leaseWrites:false,cas:true});
 for(let i=0;i<5;i++){
  await h.controller.beginCorrection();await h.controller.setInput('weight',String(60+i));
  const latest=h.controller.getSnapshot().draft;h.officeWrite({...latest,weight:String(59+i),deductionWeight:String(3+i)}); // 内場が控除を直す
  await h.controller.submitCorrection();
  const s=h.controller.getSnapshot();assert.equal(s.status,'recorded',`round ${i}`);
  assert.equal(s.draft.weight,String(60+i));assert.equal(s.draft.deductionWeight,String(3+i),'office deduction kept');
 }
 assert.equal(h.conflicts.length,5,'one conflict per round, each resolved by one resend');
});
test('coedit: an inputChanged refused for version on an unrecorded reading is resent with the newer version',async()=>{
 const h=setup({leaseWrites:false,cas:true});await h.controller.start(product,initial);
 h.officeWrite({deductionWeight:'5'},{asInput:true});
 await h.controller.setInput('weight','40');
 assert.equal(h.conflicts.length,1);
 const sentWeight=h.sent.filter(r=>!r.office&&r.command.type==='inputChanged'&&r.command.payload.field==='weight');
 assert.equal(sentWeight.length,1);assert.notEqual(sentWeight[0].requestId,h.conflicts[0].requestId);
 const s=h.controller.getSnapshot();assert.equal(s.status,'ready');assert.equal(s.draft.weight,'40');assert.equal(s.draft.deductionWeight,'5','office value received');
 assert.equal(h.sent.filter(r=>r.requestKind==='lease').length,0);
});
test('coedit: with leases (default) a VERSION_CONFLICT still blocks as before (old backend / old page unchanged)',async()=>{
 let first=true,h;h=await recorded({cas:true,beforeCas:p=>{if(first&&!p.office&&p.command.type==='correctReading'){first=false;h.officeWrite({itemId:product.productId,unitCode:'kg',weight:'55',deductionWeight:'7'});}}});
 await h.controller.beginCorrection();await h.controller.setInput('weight','60');
 await assert.rejects(h.controller.submitCorrection(),{code:'FIELD_VERSION_CONFLICT'});
});
test('coedit: an unknown correction is replayed first; a VERSION_CONFLICT answer to the replay turns into a resend with a new requestId',async()=>{
 let lost=true,h;const rejected=p=>({action:p.command.type,requestId:p.requestId,workId:p.workId,outcome:'rejected',reasonCode:'VERSION_CONFLICT',changed:false,cursor:null,affectedLines:[],recordedSources:[],tombstones:null,fieldState:null});
 h=await recorded({leaseWrites:false,cas:true,
  send:async(p,accepted)=>{if(lost&&p.command.type==='correctReading'){lost=false;h.sent.pop();h.officeWrite({itemId:product.productId,unitCode:'kg',weight:'55',deductionWeight:'7'});throw Object.assign(new Error('net'),{code:'FIELD_NETWORK'});}return accepted(p);},
  replay:async p=>rejected(p)});
 await h.controller.beginCorrection();await h.controller.setInput('weight','60');
 await assert.rejects(h.controller.submitCorrection(),{code:'FIELD_READING_UNKNOWN'});
 assert.equal(h.controller.getSnapshot().status,'unknown');
 await h.controller.replayPending();
 assert.equal(h.replays.length,1,'the same original was replayed first');
 const c=correctionOf(h);assert.notEqual(c[0]?.requestId,h.replays[0].requestId,'then a new requestId');
 assert.equal(c.length,1,'one accepted resend');
 assert.deepEqual(c[0].command.payload.inputs,{itemId:product.productId,unitCode:'kg',weight:'60',deductionWeight:'7'});
 assert.equal(h.controller.getSnapshot().status,'recorded');
});
