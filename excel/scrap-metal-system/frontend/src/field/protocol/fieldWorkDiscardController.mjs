import { decodeFieldProducerReply } from './fieldProducerReply.mjs';
import { producerBusinessArray } from './fieldProducerCommand.mjs';
import { assertFieldJournalOriginalEqual } from './fieldJournalRecovery.mjs';
import { decodeFieldWorkDiscardEligibility } from './fieldWorkDiscardEligibility.mjs';
const fail=code=>Object.assign(new Error(code),{code});
const sameCursor=(a,b)=>a?.epoch===b?.epoch&&a?.seq===b?.seq;
export function createFieldWorkDiscardController({client,summary,sequenceTurn,persistence,metadata,canUse=()=>true,allocateId=()=>crypto.randomUUID(),now=()=>Date.now()}){
 if(!client||['prepare','send','queryOutcome','readSnapshotV2'].some(k=>typeof client[k]!=='function')||!summary||typeof sequenceTurn!=='function'||!persistence||['restore','beforeSend','markDispatching','releaseUnsent','markResolved','settle','releaseRejected','releaseHttpRefusal'].some(k=>typeof persistence[k]!=='function')||!metadata||typeof canUse!=='function')throw fail('FIELD_DISCARD_UNAVAILABLE');
 const workId=summary.workId,listeners=new Set();let state=Object.freeze({status:'checking',eligible:false,submitted:null,productCount:0,atCursor:null,error:''}),original=null,pendingKnown=null,flight=null,restored=false,restoreFlight=null,active=true,currentSummary=summary,eligibilityRevision=0;
 const publish=patch=>{state=Object.freeze({...state,...patch});for(const l of [...listeners]){try{l();}catch{}}};
 const check=()=>{if(!active||!canUse())throw fail('FIELD_DISCARD_INACTIVE');};
 const expected=p=>({action:'discardWork',requestId:p.requestId,workId,digest:p.digest});
 function decode(p,r){return r?.outcome==='unknown'?decodeFieldProducerReply({wireVersion:'field-producer/1',kind:'query',result:{requestKind:'producer',reply:r}},expected(p),true):decodeFieldProducerReply({wireVersion:'field-producer/1',kind:'write',result:r,digestVersion:'sw-digest/2',digest:p.digest},expected(p));}
 async function read(minCursor=null){check();const v=await client.readSnapshotV2({workId,minCursor});check();if(v?.kernel?.result?.summary?.workId!==workId||v.atCursor.epoch!==(minCursor?.epoch??currentSummary.epoch)||v.atCursor.seq<(minCursor?.seq??currentSummary.seq))throw fail('FIELD_DISCARD_SNAPSHOT_FAILED');return v;}
 async function readEligibility(view){
  try{check();if(typeof client.readDiscardEligibility!=='function')throw fail('FIELD_DISCARD_ELIGIBILITY_FAILED');
   const result=await client.readDiscardEligibility({workId});check();
   return decodeFieldWorkDiscardEligibility(result,{workId,minCursor:view.atCursor});
  }catch{throw fail('FIELD_DISCARD_ELIGIBILITY_FAILED');}
 }
 async function removeMetadata(p){metadata.remove(workId,p.requestId);check();}
 async function consume(p,result){
  if(result.outcome==='unknown'){publish({status:'unknown',eligible:false,error:'FIELD_DISCARD_UNKNOWN'});return false;}
  if(result.outcome==='accepted'&&result.cursor.epoch!==p.command.epoch)throw fail('FIELD_DISCARD_REPLY_INVALID');
  pendingKnown=result;
  // Settlement can already be durable while removal of the display index failed. Reuse that verified journal evidence.
  const cut=await persistence.restore();check();
  const archived=cut?.operations.find(o=>o.prepared.requestId===p.requestId);
  if(cut?.record.original===null&&archived&&['settled','quarantined'].includes(archived.phase)){
   assertFieldJournalOriginalEqual(p,archived.prepared);const stored=decode(p,archived.result);
   await removeMetadata(p);original=null;pendingKnown=null;
   if(archived.phase==='settled'&&stored.outcome==='accepted'){publish({status:'deleted',eligible:false,error:''});return true;}
   if(archived.phase==='quarantined'&&stored.outcome==='rejected'){publish({status:'rejected',eligible:false,error:'FIELD_'+stored.reasonCode});throw fail(state.error);}
   throw fail('FIELD_DISCARD_PERSISTENCE_FAILED');
  }
  try{await persistence.markResolved(p,result);check();}catch{publish({status:'unknown',eligible:false,error:'FIELD_DISCARD_PERSISTENCE_FAILED'});throw fail('FIELD_DISCARD_PERSISTENCE_FAILED');}
  if(result.outcome==='rejected'){
   try{await persistence.releaseRejected(p);check();await removeMetadata(p);}catch{publish({status:'blocked',eligible:false,error:'FIELD_DISCARD_PERSISTENCE_FAILED'});throw fail('FIELD_DISCARD_PERSISTENCE_FAILED');}
   original=null;pendingKnown=null;publish({status:'rejected',eligible:false,...(result.reasonCode==='WORK_ALREADY_SUBMITTED'?{submitted:true}:{}),error:'FIELD_'+result.reasonCode});throw fail(state.error);
  }
  try{const v=await read(result.cursor);if(v.kernel.result.state.lifecycle!=='final')throw fail('FIELD_DISCARD_SNAPSHOT_FAILED');await persistence.settle(p,v);check();await removeMetadata(p);}
  catch{publish({status:'blocked',eligible:false,error:'FIELD_DISCARD_SNAPSHOT_FAILED'});throw fail('FIELD_DISCARD_SNAPSHOT_FAILED');}
  original=null;pendingKnown=null;publish({status:'deleted',eligible:false,error:''});return true;
 }
 async function restore(){
  check();if(restored)return;if(restoreFlight)return restoreFlight;
  restoreFlight=(async()=>{const cut=await persistence.restore();check();const p=cut?.record.original;
   if(p){if(p.command.type!=='discardWork'){publish({status:'blocked',eligible:false,error:'FIELD_DISCARD_RECOVERY_REQUIRED'});restored=true;return;}
    const rebound=await client.prepare('producer',p.command,{queryOnly:true});check();assertFieldJournalOriginalEqual(p,rebound);
    const known=cut.operations.find(o=>o.phase!=='settled'&&o.phase!=='http-refused'&&o.prepared.requestId===p.requestId);
    original=rebound;pendingKnown=known?decode(rebound,known.result):null;
    // Unmarked means no network call was handed out. Release only via the original journal gate.
    if(!known){try{await persistence.releaseUnsent(p);check();original=null;}catch{/* a marked original stays query-only */}
     if(!original)await removeMetadata(p);}
    if(original)publish({status:pendingKnown?'blocked':'unknown',eligible:false,error:pendingKnown?'FIELD_DISCARD_SNAPSHOT_FAILED':'FIELD_DISCARD_UNKNOWN'});
   }else{
    const cached=metadata.read().find(x=>x.summary.workId===workId),known=cached&&cut?.operations.find(o=>o.prepared.requestId===cached.requestId);
    if(cached){if(known?.phase==='settled'&&known.result.outcome==='accepted'){metadata.remove(workId,cached.requestId);publish({status:'deleted',eligible:false,error:''});}
     else if(known?.phase==='http-refused'){metadata.remove(workId,cached.requestId);publish({status:'rejected',eligible:false,error:'FIELD_HTTP_REJECTED'});}
     else if(known?.result.outcome==='rejected'||!cut||!known){metadata.remove(workId,cached.requestId);}}
   }
   restored=true;
  })().catch(e=>{publish({status:'blocked',eligible:false,error:'FIELD_DISCARD_PERSISTENCE_FAILED'});throw e;}).finally(()=>{restoreFlight=null;});return restoreFlight;
 }
 async function refreshEligibility(nextSummary=currentSummary){
  const revision=++eligibilityRevision;currentSummary=nextSummary;await restore();check();if(revision!==eligibilityRevision||original||flight||['deleted','unsupported'].includes(state.status)||state.error==='FIELD_DISCARD_RECOVERY_REQUIRED')return state;
  try{const v=await read();const eligibility=await readEligibility(v);const part=v.fieldState.fieldPart, linked=v.fieldState.sourceStates.some(s=>s.coreGate!=='UNADOPTED'||s.pendingContext!==null);
    if(revision!==eligibilityRevision||original||flight)return state;
    if(!sameCursor(v.atCursor,eligibility.atCursor)){publish({status:'blocked',eligible:false,error:'FIELD_VERSION_CONFLICT'});return state;}
    const submitted=part.status==='complete'||part.version>1;
    const productCount=new Set(v.readingSources.filter(s=>s.sourceStatus==='AUTHORITATIVE'&&s.recordedSource).map(s=>s.recordedSource.productId)).size;
    publish({status:'ready',submitted,productCount,atCursor:Object.freeze({...eligibility.atCursor}),eligible:eligibility.eligible&&v.kernel.result.state.lifecycle==='open'&&!linked,error:eligibility.eligible?'':'FIELD_'+eligibility.reasonCode});}
  catch{if(revision===eligibilityRevision&&active)publish({status:'blocked',eligible:false,error:'FIELD_DISCARD_ELIGIBILITY_FAILED'});}return state;
 }
 function start(operation){eligibilityRevision++;flight=Promise.resolve().then(operation).catch(e=>{if(active&&!['unknown','blocked','rejected','unsupported'].includes(state.status))publish({status:'rejected',eligible:false,error:e?.code||'FIELD_DISCARD_UNAVAILABLE'});throw e;}).finally(()=>{flight=null;if(active)publish({});});publish({status:'deleting',eligible:false,error:''});return flight;}
 return Object.freeze({getSnapshot:()=>state,subscribe(l){listeners.add(l);return()=>listeners.delete(l);},restore,refreshEligibility,
  discard(){if(flight||original)return Promise.reject(fail('FIELD_DISCARD_BUSY'));const confirmedCut=state.atCursor;return start(async()=>{
   await restore();check();if(original||state.status==='blocked'||state.status==='unsupported')throw fail('FIELD_DISCARD_RECOVERY_REQUIRED');
   const view=await read();let eligibility;
   try{eligibility=await readEligibility(view);}catch(e){publish({status:'blocked',eligible:false,error:e.code});throw e;}
   if(!eligibility.eligible){publish({status:'rejected',eligible:false,error:'FIELD_'+eligibility.reasonCode});throw fail(state.error);}
   if(!sameCursor(view.atCursor,eligibility.atCursor)||confirmedCut&&!sameCursor(confirmedCut,eligibility.atCursor)){publish({status:'rejected',eligible:false,error:'FIELD_VERSION_CONFLICT'});throw fail(state.error);}
   if(view.kernel.result.state.lifecycle!=='open'||view.fieldState.sourceStates.some(s=>s.coreGate!=='UNADOPTED'||s.pendingContext!==null))throw fail('FIELD_DISCARD_UNAVAILABLE');
   return sequenceTurn(async seq=>{check();const c={requestId:allocateId(),workId,epoch:view.atCursor.epoch,expectedWorkSeq:view.atCursor.seq,clientSeq:seq,type:'discardWork',payload:{pendingContext:null}};producerBusinessArray(c);const p=await client.prepare('producer',c);check();
    try{metadata.save(currentSummary,p.requestId);await persistence.beforeSend(p);check();original=p;await persistence.markDispatching(p,now());check();}
    catch{try{if(original)await persistence.releaseUnsent(p);metadata.remove(workId,p.requestId);original=null;}catch{}publish({status:'blocked',eligible:false,error:'FIELD_DISCARD_PERSISTENCE_FAILED'});throw fail('FIELD_DISCARD_PERSISTENCE_FAILED');}
    let result;
    try{result=decode(p,await client.send(p));check();}
    catch(e){check();if(e?.code==='FIELD_HTTP_REJECTED'&&[400,404,405].includes(e.status)&&['unsupported','not-authorized'].includes(e.discardDisposition)){
      try{await persistence.releaseHttpRefusal(p,e.status);check();await removeMetadata(p);original=null;pendingKnown=null;publish({status:e.discardDisposition==='not-authorized'?'rejected':'unsupported',eligible:false,error:e.discardDisposition==='not-authorized'?'FIELD_NOT_AUTHORIZED':'FIELD_DISCARD_UNSUPPORTED'});}catch{publish({status:'blocked',eligible:false,error:'FIELD_DISCARD_PERSISTENCE_FAILED'});}throw fail(state.error);
     }publish({status:'unknown',eligible:false,error:'FIELD_DISCARD_UNKNOWN'});throw fail('FIELD_DISCARD_UNKNOWN');}
    return consume(p,result);
   });
  });},
  queryPending(){if(flight)return flight;return start(async()=>{await restore();check();if(!original){if(state.status==='deleted')return true;const cached=metadata.read().find(x=>x.summary.workId===workId),cut=await persistence.restore();check();if(cached&&cut?.record.original===null&&!cut.operations.some(o=>o.prepared.requestId===cached.requestId)){metadata.remove(workId,cached.requestId);publish({status:'ready',eligible:false,error:''});return false;}throw fail('FIELD_DISCARD_QUERY_UNAVAILABLE');}const p=original;let r;
   try{r=pendingKnown??decode(p,await client.queryOutcome(p));check();}catch{publish({status:'unknown',eligible:false,error:'FIELD_DISCARD_UNKNOWN'});throw fail('FIELD_DISCARD_UNKNOWN');}return consume(p,r);});},
  hasPending:()=>!!(flight||original),invalidate(){active=false;eligibilityRevision++;publish({status:'inactive',eligible:false,error:'FIELD_DISCARD_INACTIVE'});},
 });
}
