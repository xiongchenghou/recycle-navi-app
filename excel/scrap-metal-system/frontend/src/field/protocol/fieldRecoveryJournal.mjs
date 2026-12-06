import { kernelCanonicalInput } from './fieldKernelDigestBytes.mjs';
import { normalizeFieldProducerEnvelope } from './fieldProducerCommand.mjs';
import { decodeFieldKernelReply } from './fieldKernelReply.mjs';
import { decodeFieldProducerReply } from './fieldProducerReply.mjs';
import { decodeFieldReadingSourceSnapshot } from './fieldReadingSourceSnapshot.mjs';

const SCHEMA = 'field-journal/1';
// Only new reading values use v2. Existing sequence and operation schemas,
// stores and legacy rows stay intact; a missing historical epoch is not filled
// from a later server snapshot.
const ANCHORED_SCHEMA = 'field-journal/2';
const bindingKeys = ['apiBaseUrl','mode','principalKind','principalId','deviceKey','qualificationId','shiftId'];
const rawKeys = ['itemId','unitCode','weight','deductionWeight'];
const measurementKeys=['tareWeight','dustRate'];
const sourceMeasurementKeys=['measurementVersion','tareDecimal','dustRateDecimal'];
const sameOptional=(a,b,keys)=>keys.every(k=>Object.hasOwn(a,k)===Object.hasOwn(b,k)&&a[k]===b[k]);
const identityKeys = ['workId','lineId','readingId'];
const recordKeys = ['schema','binding',...identityKeys,'acceptedRaw','latestIntent','original','revision'];
const fail = (code='FIELD_JOURNAL_INVALID') => { throw Object.assign(new Error(code),{code}); };
function exact(v,keys) {
  if (!v || ![Object.prototype,null].includes(Object.getPrototypeOf(v))) fail();
  const d=Object.getOwnPropertyDescriptors(v), names=Reflect.ownKeys(d);
  if (names.length!==keys.length || names.some(k=>!keys.includes(k)) || keys.some(k=>!d[k]?.enumerable || !Object.hasOwn(d[k],'value'))) fail();
}
// Validate before reading/cloning nested descriptors: never execute accessors.
function safe(v,depth=0,allowDecimals=false) {
  if (depth>16) fail();
  if (v===null || typeof v==='boolean') return;
  if (typeof v==='number') { if (!(allowDecimals?Number.isFinite(v):Number.isSafeInteger(v)) || Object.is(v,-0)) fail(); return; }
  if (typeof v==='string') {
    if (new TextEncoder().encode(v).length>4096 || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(v)) fail(); return;
  }
  if(Array.isArray(v)) {
    if(Object.getPrototypeOf(v)!==Array.prototype||Reflect.ownKeys(v).length!==v.length+1)fail();
    for(let i=0;i<v.length;i++){const d=Object.getOwnPropertyDescriptor(v,String(i));if(!d?.enumerable||!Object.hasOwn(d,'value'))fail();safe(d.value,depth+1,allowDecimals);}return;
  }
  if (!v || ![Object.prototype,null].includes(Object.getPrototypeOf(v))) fail();
  const d=Object.getOwnPropertyDescriptors(v);
  for (const k of Reflect.ownKeys(d)) {
    if (typeof k!=='string' || !d[k].enumerable || !Object.hasOwn(d[k],'value')) fail();
    safe(d[k].value,depth+1,allowDecimals);
  }
}
function capture(v,allowDecimals=false) { safe(v,0,allowDecimals); if(new TextEncoder().encode(JSON.stringify(v)).length>262144)fail();return structuredClone(v); }
// Shared descriptor-safe capture for private composition ports. This only
// bounds/clones data; the journal's exact codecs still validate every write.
export const captureFieldJournalValue = capture;
function n(v) { if(!Number.isSafeInteger(v)||v<0||Object.is(v,-0))fail(); }
function id(v) { if(typeof v!=='string'||!v||new TextEncoder().encode(v).length>128||/[\u0000-\u001f\u007f-\u009f]/u.test(v)||['__proto__','constructor','prototype'].includes(v))fail(); }
function work(v) { if(typeof v!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(v))fail(); }
function identity(v) { exact(v,identityKeys);if(v.workId===null){if(v.lineId!==null||v.readingId!==null)fail();}else{work(v.workId);id(v.lineId);id(v.readingId);} }
function raw(v) { const optional=measurementKeys.filter(k=>Object.hasOwn(v??{},k));exact(v,[...rawKeys,...optional]);for(const k of [...rawKeys,...optional])if(typeof v[k]!=='string')fail(); }
function intent(v) { if(v===null)return;exact(v,['intentId','revision','raw']);id(v.intentId);n(v.revision);raw(v.raw); }
function same(a,b,keys) {return keys.every(k=>a[k]===b[k]);}
// Work-level requests (markFieldPartCompleted = 送出, amendPlate = 補改車牌) name no line or reading. They are journalled under this reserved identity so
// they take the work's client sequence like every other request; nothing else may use it.
export const FIELD_WORK_ROW='__work__';
const workLevel=ids=>ids.lineId===FIELD_WORK_ROW&&ids.readingId===FIELD_WORK_ROW;
function prepared(v,ids,binding) {
  if(v===null)return;
  exact(v,['requestKind','requestId','workId','digest','command']);id(v.requestId);
  if(v.workId!==ids.workId||typeof v.digest!=='string'||!/^[0-9a-f]{64}$/.test(v.digest))fail();
  const c=v.command;
  if(c.requestId!==v.requestId)fail();
  // Canonical codecs validate exact command fields. Storage does not authenticate
  // the digest or import this value into the client's private WeakSet.
  const context={wireVersion:'sw-wire/1',deviceKey:binding.deviceKey,clientSessionKey:'journal-shape-validation'};
  const scope={principalKind:binding.principalKind,principalId:binding.principalId,boundDeviceKey:binding.deviceKey};
  if(v.requestKind==='producer')normalizeFieldProducerEnvelope({...context,wireVersion:'field-producer/1',command:c});
  else kernelCanonicalInput(v.requestKind,v.requestKind==='line'?{...context,command:c}:{...context,...c},scope);
  if(v.requestKind==='createWork'){if(ids.workId!==null)fail();}
  else if(['markFieldPartCompleted','discardWork','amendPlate'].includes(c.type)){if(v.requestKind!=='producer'||c.workId!==ids.workId||!workLevel(ids))fail();}
  else if(workLevel(ids))fail();
  else {
    if(c.workId!==ids.workId||c.lineId!==ids.lineId)fail();
    if(v.requestKind!=='lease'&&c.readingId!==ids.readingId)fail();
  }
}
function record(v,ids,binding) {
  safe(v);const anchored=v?.schema===ANCHORED_SCHEMA;
  exact(v,anchored?[...recordKeys,'creationEpoch']:recordKeys);exact(v.binding,bindingKeys);
  if((v.schema!==SCHEMA&&!anchored)||!same(v.binding,binding,bindingKeys)||!same(v,ids,identityKeys))fail('FIELD_JOURNAL_CORRUPT');
  identity(Object.fromEntries(identityKeys.map(k=>[k,v[k]])));raw(v.acceptedRaw);intent(v.latestIntent);n(v.revision);prepared(v.original,ids,binding);
  if(anchored){n(v.creationEpoch);if(ids.workId===null||v.original&&v.original.command.epoch!==v.creationEpoch)fail('FIELD_JOURNAL_CORRUPT');}
  return capture(v);
}
function equal(a,b){
  if(a===b)return true;if(!a||!b||typeof a!=='object'||typeof b!=='object')return false;
  const keys=Object.keys(a);return keys.length===Object.keys(b).length&&keys.every(k=>Object.hasOwn(b,k)&&equal(a[k],b[k]));
}
function knownResult(p,r){
  const envelope={wireVersion:p.requestKind==='producer'?'field-producer/1':'sw-wire/1',kind:p.requestKind==='producer'?'write':p.requestKind,result:r,digestVersion:'sw-digest/2',digest:p.digest};
  const result=p.requestKind==='producer'?decodeFieldProducerReply(envelope,{action:p.command.type,requestId:p.requestId,workId:p.workId,digest:p.digest}):
    decodeFieldKernelReply(envelope,{requestKind:p.requestKind,requestId:p.requestId,workId:p.workId,digest:p.digest});
  if(result.outcome==='unknown')fail('FIELD_JOURNAL_RESULT_UNKNOWN');
  if(result.outcome==='accepted'&&p.requestKind!=='createWork'&&result.cursor.epoch!==p.command.epoch)fail();
  return result;
}
// A readonly whole cut validates the accepted effect, not authentication, lease
// ownership or permission to send another command. No inferred outcome here.
function verifiedView(p,r,baseline,input,ids){
  if(r.outcome!=='accepted')fail('FIELD_JOURNAL_QUARANTINED');
  const v=decodeFieldReadingSourceSnapshot({wireVersion:'field-producer/1',kind:'snapshotV2',result:input},{workId:r.workId,minCursor:r.cursor});
  if(v.atCursor.epoch!==r.cursor.epoch)fail('FIELD_JOURNAL_VIEW_MISMATCH');
  const c=p.command,k=v.kernel.result;
  if(p.requestKind==='createWork'){
    if(!equal(k.summary.plate,c.plate)||k.summary.vehicleHint!==c.vehicleHint)fail('FIELD_JOURNAL_VIEW_MISMATCH');
    return {view:v,acceptedRaw:baseline};
  }
  if(p.requestKind==='producer'&&c.type==='discardWork'){
    if(k.state.lifecycle!=='final'||r.affectedLines.length!==0)fail('FIELD_JOURNAL_VIEW_MISMATCH');
    return {view:v,acceptedRaw:baseline};
  }
  if(p.requestKind==='producer'&&c.type==='amendPlate'){
    // 補改車牌 only rewrites the work's plate: at its own cut the view must show exactly that plate (a later cut may have moved on).
    if(r.affectedLines.length!==0||(v.atCursor.seq<=r.cursor.seq&&!equal(k.summary.plate,c.payload.plate)))fail('FIELD_JOURNAL_VIEW_MISMATCH');
    return {view:v,acceptedRaw:baseline};
  }
  if(p.requestKind==='producer'&&c.type==='markFieldPartCompleted'){
    // 送出 only flips the field part: the view must show it complete (or a later cut that moved it on), readings untouched.
    if(r.affectedLines.length!==0||(v.fieldState.fieldPart.status!=='complete'&&v.atCursor.seq<=r.cursor.seq))fail('FIELD_JOURNAL_VIEW_MISMATCH');
    return {view:v,acceptedRaw:baseline};
  }
  const readingId=p.requestKind==='lease'?ids.readingId:c.readingId;
  const line=k.state.lines[c.lineId],reading=line?.readings[readingId];
  const expected={...baseline};
  if(p.requestKind==='line'){
    if(c.type==='appendReading')Object.assign(expected,c.payload.inputs);
    else if(c.type==='inputChanged')expected[c.payload.field]=c.payload.value;
    else fail('FIELD_JOURNAL_EFFECT_UNSUPPORTED');
  }
  if(p.requestKind==='producer'&&c.type==='removeReading'){
    const effect=r.affectedLines.find(l=>l.lineId===c.lineId);
    if(!effect||r.tombstones?.readingId!==c.readingId||reading||!k.state.deletedReadingIds.includes(c.readingId)||
      !line||line.version<effect.lineVersion||line.fence<effect.fence||v.readingSources.some(s=>s.readingId===c.readingId))fail('FIELD_JOURNAL_VIEW_MISMATCH');
    return {view:v,acceptedRaw:expected};
  }
  if(p.requestKind==='producer'&&(c.type==='correctReading'||c.type==='reopenFieldPartOnNewGoods'))Object.assign(expected,c.payload.inputs);
  const effect=p.requestKind==='producer'?r.affectedLines.find(l=>l.lineId===c.lineId):r;
  if(!effect||!line||line.version<effect.lineVersion||line.fence<effect.fence||!reading||!same(reading.inputs,expected,rawKeys)||!sameOptional(reading.inputs,expected,measurementKeys)||
    ((c.type==='appendReading'||c.type==='reopenFieldPartOnNewGoods')&&reading.createdByRequestId!==p.requestId))fail('FIELD_JOURNAL_VIEW_MISMATCH');
  const source=v.readingSources.find(s=>s.lineId===c.lineId&&s.readingId===readingId);
  const state=v.fieldState.sourceStates.find(s=>s.lineId===c.lineId);
  if(k.state.lifecycle!=='open'||!state||state.pendingContext!==null||state.coreGate!=='UNADOPTED')fail('FIELD_JOURNAL_VIEW_MISMATCH');
  if(p.requestKind==='producer'&&c.type!=='reopenFieldPartOnNewGoods'){
    if(c.type!=='completeReading'&&c.type!=='correctReading')fail('FIELD_JOURNAL_EFFECT_UNSUPPORTED');
    const resultSource=r.recordedSources.find(s=>s.readingId===c.readingId),s=source?.recordedSource;
    if(!resultSource||source.sourceStatus!=='AUTHORITATIVE'||!s||s.sourceLineId!==c.lineId||s.sourceEpoch!==c.epoch||
      (s.productId??'')!==expected.itemId||s.masterRevision!==c.payload.masterRevision||!same(s,resultSource,['sourceVersion','grossDecimal','deductionDecimal','unitCode'])||!sameOptional(s,resultSource,sourceMeasurementKeys)||(measurementKeys.some(k=>Object.hasOwn(expected,k))&&s.measurementVersion!==2))fail('FIELD_JOURNAL_VIEW_MISMATCH');
  // A lease does not touch the source: it is taken on an unrecorded reading, or on a recorded one before its correction.
  }else if(p.requestKind!=='lease'&&(source?.sourceStatus!=='UNRECORDED'||source.recordedSource!==null))fail('FIELD_JOURNAL_VIEW_MISMATCH');
  return {view:v,acceptedRaw:expected};
}
function operation(v,p,binding){
  if(v===undefined)return null;
  const c=capture(v,true);exact(c,['schema','binding','identity','prepared','acceptedRaw','phase','result','view']);exact(c.binding,bindingKeys);identity(c.identity);
  prepared(c.prepared,c.identity,binding);raw(c.acceptedRaw);
  if(c.schema!=='field-journal-operation/1'||!same(c.binding,binding,bindingKeys)||!equal(c.prepared,p))fail('FIELD_JOURNAL_CORRUPT');
  if(c.phase==='http-refused'){
    exact(c.result,['outcome','status']);
    if(p.requestKind!=='producer'||p.command.type!=='discardWork'||c.result.outcome!=='not-sent'||![400,404,405].includes(c.result.status)||c.view!==null)fail();
    return c;
  }
  const r=knownResult(p,c.result);
  if(c.phase==='settled'){if(c.view===null)fail();verifiedView(p,r,c.acceptedRaw,c.view,c.identity);}
  else if(c.view!==null||c.phase!==(r.outcome==='accepted'?'resolved-awaiting-view':'quarantined'))fail();
  return c;
}

// Credential-free journal only. Caller holds the existing owner capability for
// the entire operation. No HTTP, auth import, fallback store, replay or cleanup.
export async function openFieldRecoveryJournal({indexedDB=globalThis.indexedDB,keyRange=globalThis.IDBKeyRange,owner,dbName='jinwa-field-journal-v1'}={}) {
  if(!owner||typeof owner.assertActive!=='function'||!indexedDB||typeof indexedDB.open!=='function'||typeof dbName!=='string'||!dbName)fail('FIELD_JOURNAL_UNAVAILABLE');
  owner.assertActive();const binding=capture(owner.binding);exact(binding,bindingKeys);
  const prefix=JSON.stringify(bindingKeys.map(k=>binding[k]));let closed=false;
  const active=()=>{if(closed)fail('FIELD_JOURNAL_CLOSED');owner.assertActive();};
  const db=await new Promise((resolve,reject)=>{
    let done=false;const stop=()=>{if(!done){done=true;reject(Object.assign(new Error('FIELD_JOURNAL_OPEN_FAILED'),{code:'FIELD_JOURNAL_OPEN_FAILED'}));}};
    let req;try{req=indexedDB.open(dbName,4);}catch{stop();return;}
    req.onerror=stop;req.onblocked=stop;
    req.onupgradeneeded=()=>{try{active();for(const name of ['readings','sequences','operations','dispatches','abandonments'])if(!req.result.objectStoreNames.contains(name))req.result.createObjectStore(name);}catch{req.transaction?.abort();stop();}};
    req.onsuccess=()=>{if(done){req.result.close();return;}try{active();done=true;resolve(req.result);}catch{req.result.close();stop();}};
  });
  db.onversionchange=()=>{closed=true;db.close();};
  const terminalOf=()=>({deviceKey:binding.deviceKey,principalId:binding.principalId,qualificationId:binding.qualificationId});
  const rowKey=ids=>`${prefix}:${JSON.stringify(identityKeys.map(k=>ids[k]))}`;
  const seqKey=wid=>`${prefix}:${wid}`;
  const operationKey=p=>`${prefix}:${JSON.stringify([p.workId,p.requestKind,p.requestId])}`;
  const range=(low,high,open=false)=>{
    if(!keyRange||typeof keyRange.bound!=='function')fail('FIELD_JOURNAL_DISCOVERY_UNAVAILABLE');
    try{return keyRange.bound(low,high,open,true);}catch{fail('FIELD_JOURNAL_DISCOVERY_UNAVAILABLE');}
  };
  function transaction(mode,run) {
    active();return new Promise((resolve,reject)=>{
      let tx,result,error,done=false;
      const abort=e=>{error=e||Object.assign(new Error('FIELD_JOURNAL_TRANSACTION_FAILED'),{code:'FIELD_JOURNAL_TRANSACTION_FAILED'});try{tx?.abort();}catch{};if(!tx)reject(error);};
      try{tx=db.transaction(['readings','sequences','operations','dispatches','abandonments'],mode,{durability:'strict'});}catch{abort();return;}
      tx.onabort=()=>{if(!done){done=true;reject(error||Object.assign(new Error('FIELD_JOURNAL_TRANSACTION_FAILED'),{code:'FIELD_JOURNAL_TRANSACTION_FAILED'}));}};
      tx.onerror=()=>{error ||= Object.assign(new Error('FIELD_JOURNAL_TRANSACTION_FAILED'),{code:'FIELD_JOURNAL_TRANSACTION_FAILED'});};
      tx.oncomplete=()=>{if(done)return;done=true;try{active();if(error)throw error;resolve(result);}catch(e){reject(e);}};
      const step=fn=>{try{active();fn();}catch(e){abort(e);}};
      const get=(store,key,fn)=>step(()=>{const req=tx.objectStore(store).get(key);req.onerror=()=>abort();req.onsuccess=()=>step(()=>fn(req.result));});
      const scan=(store,bounds,visit,end)=>step(()=>{
        const req=tx.objectStore(store).openCursor(bounds);req.onerror=()=>abort();
        req.onsuccess=()=>step(()=>{const cursor=req.result;if(!cursor){end();return;}if(visit(cursor.key,cursor.value)!==false)cursor.continue();});
      });
      const finish=value=>step(()=>{result=value;if(mode==='readwrite'&&typeof tx.commit==='function')tx.commit();});
      step(()=>run({tx,get,scan,finish}));
    });
  }
  const readSequence=(value,wid)=>{
    if(value===undefined)return 0;
    safe(value);exact(value,['schema','binding','workId','nextClientSeq']);exact(value.binding,bindingKeys);n(value.nextClientSeq);
    if(value.schema!==SCHEMA||!same(value.binding,binding,bindingKeys)||value.workId!==wid)fail('FIELD_JOURNAL_CORRUPT');return value.nextClientSeq;
  };
  return {
    async listReadings(options={after:null,limit:50}){
      const c=capture(options);exact(c,['after','limit']);n(c.limit);if(c.limit<1||c.limit>100)fail();if(c.after!==null)identity(c.after);
      const scope=`${prefix}:`,bounds=range(c.after===null?scope:rowKey(c.after),`${scope}\uffff`,c.after!==null);
      return transaction('readonly',({scan,finish})=>{
        const rows=[];
        scan('readings',bounds,(key,value)=>{
          const v=capture(value),ids=Object.fromEntries(identityKeys.map(k=>[k,v[k]]));identity(ids);
          const checked=record(v,ids,binding);if(key!==rowKey(ids))fail('FIELD_JOURNAL_CORRUPT');
          if(rows.length===c.limit){finish({records:rows,nextAfter:Object.fromEntries(identityKeys.map(k=>[k,rows.at(-1)[k]]))});return false;}
          rows.push(checked);
        },()=>finish({records:rows,nextAfter:null}));
      });
    },
    // Establishes this qualification's client-sequence lane for a work it has no dispatched history on (a work listed from
    // the server, or opened before any reading was sent). Idempotent. Refuses when anything shows a request already went
    // out for this work (a dispatched original, an operation archive, or an accepted create for it): then a missing high
    // water is lost history, never a license to start at zero. Never-dispatched drafts do not block it.
    async establishWorkLane(value){
      const wid=capture(value);work(wid);
      const scope=`${prefix}:[${JSON.stringify(wid)},`,bounds=range(scope,`${scope}\uffff`);
      return transaction('readwrite',({tx,get,scan,finish})=>get('sequences',seqKey(wid),saved=>{
        if(saved!==undefined){finish(readSequence(saved,wid));return;}
        const refuse=()=>fail('FIELD_JOURNAL_SEQUENCE_MISSING');
        scan('readings',bounds,(key,row)=>{if(capture(row).original!==null)refuse();},()=>scan('operations',bounds,refuse,()=>{
          const creationScope=`${prefix}:[null,`;
          scan('operations',range(creationScope,`${creationScope}\uffff`),(key,row)=>{
            const history=capture(row,true);if(history.result?.outcome==='accepted'&&history.result.workId===wid)refuse();
          },()=>{tx.objectStore('sequences').put({schema:SCHEMA,binding,workId:wid,nextClientSeq:0},seqKey(wid));finish(0);});
        }));
      }));
    },
    async readWorkRecovery(value){
      // Existing-work recovery is one transaction, not paged rows followed by
      // an independently observed sequence. It grants no lease or write right.
      const wid=capture(value);work(wid);
      const scope=`${prefix}:[${JSON.stringify(wid)},`,bounds=range(scope,`${scope}\uffff`);
      return transaction('readonly',({get,scan,finish})=>{
        const rows=new Map();let minimumNext=0;
        scan('readings',bounds,(key,value)=>{
          const v=capture(value),ids=Object.fromEntries(identityKeys.map(k=>[k,v[k]]));identity(ids);
          const row=record(v,ids,binding);if(ids.workId!==wid||key!==rowKey(ids))fail('FIELD_JOURNAL_CORRUPT');
          rows.set(key,{record:row,operations:[]});
          if(row.original)minimumNext=Math.max(minimumNext,row.original.command.clientSeq+1);
        },()=>scan('operations',bounds,(key,value)=>{
          const v=capture(value,true),o=operation(v,v.prepared,binding),cut=rows.get(rowKey(o.identity));
          if(o.identity.workId!==wid||key!==operationKey(o.prepared)||!cut)fail('FIELD_JOURNAL_CORRUPT');
          if(cut.record.schema===ANCHORED_SCHEMA&&o.prepared.command.epoch!==cut.record.creationEpoch)fail('FIELD_JOURNAL_CORRUPT');
          // A refused 送出 / deletion that was let go (releaseRejected) stays on record as a quarantined operation with no parked original.
          const released=o.phase==='http-refused'&&!equal(cut.record.original,o.prepared)||o.phase==='quarantined'&&o.result.outcome==='rejected'&&o.prepared.requestKind==='producer'&&(cut.record.original===null||o.prepared.command.type==='discardWork'&&!equal(cut.record.original,o.prepared));
          if(o.phase!=='settled'&&!released&&(!equal(cut.record.original,o.prepared)||!equal(cut.record.acceptedRaw,o.acceptedRaw)))fail('FIELD_JOURNAL_CORRUPT');
          if(o.phase==='settled'&&equal(cut.record.original,o.prepared))fail('FIELD_JOURNAL_CORRUPT');
          minimumNext=Math.max(minimumNext,o.prepared.command.clientSeq+1);cut.operations.push(o);
        },()=>get('sequences',seqKey(wid),saved=>{
          if(saved===undefined)fail('FIELD_JOURNAL_SEQUENCE_MISSING');
          const next=readSequence(saved,wid);n(minimumNext);if(next<minimumNext)fail('FIELD_JOURNAL_SEQUENCE_CONFLICT');
          finish({workId:wid,records:[...rows.values()],nextClientSeq:next});
        })));
      });
    },
    async readReadingRecovery(value){
      const ids=capture(value);identity(ids);
      // The operation key begins with its ORIGINAL work (null for create),
      // never an accepted/rebound work guessed from the latest snapshot.
      const scope=`${prefix}:[${JSON.stringify(ids.workId)},`,bounds=range(scope,`${scope}\uffff`);
      return transaction('readonly',({get,scan,finish})=>get('readings',rowKey(ids),saved=>{
        if(saved===undefined){finish(null);return;}
        const row=record(saved,ids,binding),operations=[];
        let minimumNext=row.original&&ids.workId!==null?row.original.command.clientSeq+1:0;
        scan('operations',bounds,(key,value)=>{
          const v=capture(value,true),checked=operation(v,v.prepared,binding);
          if(key!==operationKey(checked.prepared))fail('FIELD_JOURNAL_CORRUPT');
          if(ids.workId!==null)minimumNext=Math.max(minimumNext,checked.prepared.command.clientSeq+1);
          if(same(checked.identity,ids,identityKeys)){
            if(row.schema===ANCHORED_SCHEMA&&checked.prepared.command.epoch!==row.creationEpoch)fail('FIELD_JOURNAL_CORRUPT');
            const released=checked.phase==='http-refused'&&!equal(row.original,checked.prepared)||checked.phase==='quarantined'&&checked.result.outcome==='rejected'&&checked.prepared.requestKind==='producer'&&(row.original===null||checked.prepared.command.type==='discardWork'&&!equal(row.original,checked.prepared));
            if(checked.phase!=='settled'&&!released&&(!equal(row.original,checked.prepared)||!equal(row.acceptedRaw,checked.acceptedRaw)))fail('FIELD_JOURNAL_CORRUPT');
            if(checked.phase==='settled'&&equal(row.original,checked.prepared))fail('FIELD_JOURNAL_CORRUPT');
            operations.push(checked);
          }
        },()=>{
          if(ids.workId===null){finish({record:row,operations,nextClientSeq:null});return;}
          // Unknown originals have no operation archive yet. All readings of
          // this original work share one sequence, so include those rows too.
          scan('readings',bounds,(key,value)=>{
            const v=capture(value),otherIds=Object.fromEntries(identityKeys.map(k=>[k,v[k]]));identity(otherIds);
            const other=record(v,otherIds,binding);if(key!==rowKey(otherIds)||otherIds.workId!==ids.workId)fail('FIELD_JOURNAL_CORRUPT');
            if(other.original)minimumNext=Math.max(minimumNext,other.original.command.clientSeq+1);
          },()=>get('sequences',seqKey(ids.workId),savedSequence=>{
            if(savedSequence===undefined){
              // Only a never-dispatched first draft may lack a high water.
              // Null is NOT permission to reset an existing lane to zero.
              if(minimumNext||row.original||operations.length||Object.values(row.acceptedRaw).some(v=>v!==''))fail('FIELD_JOURNAL_SEQUENCE_MISSING');
              finish({record:row,operations,nextClientSeq:null});return;
            }
            const next=readSequence(savedSequence,ids.workId);n(minimumNext);
            if(next<minimumNext)fail('FIELD_JOURNAL_SEQUENCE_CONFLICT');
            finish({record:row,operations,nextClientSeq:next});
          }));
        });
      }));
    },
    async read(ids) {
      const c=capture(ids);identity(c);return transaction('readonly',({get,finish})=>get('readings',rowKey(c),v=>finish(v===undefined?null:record(v,c,binding))));
    },
    async create(value) {
      const c=capture(value),anchored=Object.hasOwn(c,'creationEpoch');exact(c,[...identityKeys,'acceptedRaw','latestIntent',...(anchored?['creationEpoch']:[])]);const ids=Object.fromEntries(identityKeys.map(k=>[k,c[k]]));identity(ids);raw(c.acceptedRaw);intent(c.latestIntent);
      const row=record({schema:anchored?ANCHORED_SCHEMA:SCHEMA,binding,...c,original:null,revision:0},ids,binding);
      return transaction('readwrite',({tx,get,finish})=>get('readings',rowKey(ids),old=>{
        if(old!==undefined){record(old,ids,binding);fail('FIELD_JOURNAL_EXISTS');}tx.objectStore('readings').put(row,rowKey(ids));finish(capture(row));
      }));
    },
    async saveIntent(value) {
      const c=capture(value);exact(c,['identity','expectedRevision','intent']);identity(c.identity);n(c.expectedRevision);intent(c.intent);if(c.intent===null)fail();
      return transaction('readwrite',({tx,get,finish})=>get('readings',rowKey(c.identity),old=>{
        const row=record(old,c.identity,binding);if(row.revision!==c.expectedRevision||row.revision===Number.MAX_SAFE_INTEGER||
          (row.latestIntent&&c.intent.revision<=row.latestIntent.revision))fail('FIELD_JOURNAL_CONFLICT');
        row.latestIntent=c.intent;row.revision++;tx.objectStore('readings').put(row,rowKey(c.identity));finish(capture(row));
      }));
    },
    async readNextSeq(wid,options={requireExisting:false}) {
      work(wid);const c=capture(options);exact(c,['requireExisting']);if(typeof c.requireExisting!=='boolean')fail();
      return transaction('readonly',({get,finish})=>get('sequences',seqKey(wid),v=>{
        // Restoring an existing private lane must not infer zero from missing
        // high-water data. False is only for a separately established new lane.
        if(c.requireExisting&&v===undefined)fail('FIELD_JOURNAL_SEQUENCE_MISSING');finish(readSequence(v,wid));
      }));
    },
    async commitPrepared(value,write) {
      const c=capture(value);exact(c,['identity','expectedRevision','prepared']);identity(c.identity);n(c.expectedRevision);
      if(typeof write!=='function'||c.prepared===null)fail();prepared(c.prepared,c.identity,binding);
      const result=await transaction('readwrite',({tx,get,finish})=>get('operations',operationKey(c.prepared),history=>{
        if(history!==undefined)fail('FIELD_JOURNAL_CONFLICT');
        get('readings',rowKey(c.identity),old=>{
        const row=record(old,c.identity,binding);
        if(row.revision!==c.expectedRevision||row.original!==null||row.revision===Number.MAX_SAFE_INTEGER)fail('FIELD_JOURNAL_CONFLICT');
        if(row.schema===ANCHORED_SCHEMA&&c.prepared.command.epoch!==row.creationEpoch)fail('FIELD_JOURNAL_EPOCH_CONFLICT');
        const commit=next=>{
          row.original=c.prepared;row.revision++;tx.objectStore('readings').put(row,rowKey(c.identity));
          if(next!==null)tx.objectStore('sequences').put({schema:SCHEMA,binding,workId:c.identity.workId,nextClientSeq:next+1},seqKey(c.identity.workId));
          finish(capture(row));
        };
        if(c.prepared.requestKind==='createWork')commit(null);
        else get('sequences',seqKey(c.identity.workId),v=>{
          const next=readSequence(v,c.identity.workId);
          if(next===Number.MAX_SAFE_INTEGER||c.prepared.command.clientSeq!==next)fail('FIELD_JOURNAL_SEQUENCE_CONFLICT');commit(next);
        });
      });}));
      active();await write(capture(result.original));return result;
    },
    async readOperation(value){
      const p=capture(value);exact(p,['requestKind','requestId','workId','digest','command']);
      return transaction('readonly',({get,finish})=>get('operations',operationKey(p),v=>finish(operation(v,p,binding))));
    },
    // The dispatch gate writes a marker (markDispatching) immediately before handing a committed original to the network.
    // An original with NO marker and no operation archive was therefore never handed to fetch: it is provably unsent and
    // can be released by the gate itself or, after a crash or lost lock, by the next lock holder. With a marker (or any
    // recorded outcome) it may have gone out and stays parked for its query. The burned client sequence is not reused.
    async releaseUnsent(value){
      const c=capture(value);exact(c,['identity','expectedRevision','prepared']);identity(c.identity);n(c.expectedRevision);prepared(c.prepared,c.identity,binding);
      return transaction('readwrite',({tx,get,finish})=>get('readings',rowKey(c.identity),old=>{
        const row=record(old,c.identity,binding);
        if(row.revision!==c.expectedRevision||row.revision===Number.MAX_SAFE_INTEGER||!equal(row.original,c.prepared))fail('FIELD_JOURNAL_CONFLICT');
        get('operations',operationKey(c.prepared),saved=>{
          if(saved!==undefined)fail('FIELD_JOURNAL_CONFLICT');
          get('dispatches',operationKey(c.prepared),marker=>{
            if(marker!==undefined)fail('FIELD_JOURNAL_CONFLICT');
            row.original=null;row.revision++;tx.objectStore('readings').put(row,rowKey(c.identity));finish(capture(row));
          });
        });
      }));
    },
    // A person with authority confirms that a request which may have reached the server, and whose outcome can never be learned
    // (the server keeps answering unknown or expired), is given up. The row's parked original is released so the work is no
    // longer blocked; the local draft is untouched; the abandoned original is kept in full, with who confirmed, why and when.
    // It never applies to an unsent original (that is released) or to one with a known outcome. The abandoned request may still
    // have been applied by the server, so the caller must show the reading as needing reconciliation.
    async abandonUnresolved(value){
      const c=capture(value);exact(c,['identity','expectedRevision','prepared','reason','at']);identity(c.identity);n(c.expectedRevision);prepared(c.prepared,c.identity,binding);
      if(c.reason!=='UNKNOWN_ABANDONED'||!Number.isSafeInteger(c.at)||c.at<0)fail();
      return transaction('readwrite',({tx,get,finish})=>get('readings',rowKey(c.identity),old=>{
        const row=record(old,c.identity,binding);
        if(row.revision!==c.expectedRevision||row.revision===Number.MAX_SAFE_INTEGER||!equal(row.original,c.prepared))fail('FIELD_JOURNAL_CONFLICT');
        get('operations',operationKey(c.prepared),saved=>{
          if(saved!==undefined)fail('FIELD_JOURNAL_CONFLICT');
          get('dispatches',operationKey(c.prepared),marker=>{
            if(marker===undefined)fail('FIELD_JOURNAL_CONFLICT');
            tx.objectStore('abandonments').put({schema:'field-journal-abandonment/1',binding,identity:c.identity,requestKind:c.prepared.requestKind,requestId:c.prepared.requestId,
              prepared:c.prepared,terminal:terminalOf(),reason:c.reason,at:c.at,previousRevision:row.revision,acknowledgedAt:null},operationKey(c.prepared));
            row.original=null;row.revision++;tx.objectStore('readings').put(row,rowKey(c.identity));finish(capture(row));
          });
        });
      }));
    },
    // The field staff of this terminal clear the "needs review" mark of an abandoned reading themselves. The abandoned original
    // and the abandonment stay; the clearing is recorded on the same record (which terminal, when).
    async acknowledgeAbandonment(value){
      const c=capture(value);exact(c,['identity','prepared','at']);identity(c.identity);prepared(c.prepared,c.identity,binding);
      if(!Number.isSafeInteger(c.at)||c.at<0)fail();
      return transaction('readwrite',({tx,get,finish})=>get('abandonments',operationKey(c.prepared),saved=>{
        if(saved===undefined)fail('FIELD_JOURNAL_CONFLICT');
        const v=capture(saved,true);if(v.schema!=='field-journal-abandonment/1'||!same(v.binding,binding,bindingKeys)||!equal(v.prepared,c.prepared)||v.acknowledgedAt!==null)fail('FIELD_JOURNAL_CONFLICT');
        tx.objectStore('abandonments').put({...v,acknowledgedAt:c.at,acknowledgedTerminal:terminalOf()},operationKey(c.prepared));finish(true);
      }));
    },
    // When the dispatch gate handed this original to the network (null if the marker predates timestamps), or null if never.
    async readDispatch(value){
      const p=capture(value);prepared(p,['markFieldPartCompleted','discardWork','amendPlate'].includes(p.command.type)?{workId:p.workId,lineId:FIELD_WORK_ROW,readingId:FIELD_WORK_ROW}:{workId:p.workId,lineId:p.command.lineId??null,readingId:p.command.readingId??null},binding);
      return transaction('readonly',({get,finish})=>get('dispatches',operationKey(p),marker=>finish(marker===undefined?null:{at:marker.at??null})));
    },
    // Abandonments of a work (or of creates, with a null work id), so the page can mark those readings as needing reconciliation.
    async readAbandonments(wid){
      if(wid!==null)work(wid);
      const scope=`${prefix}:[${JSON.stringify(wid)},`,bounds=range(scope,`${scope}\uffff`);
      return transaction('readonly',({scan,finish})=>{
        const found=[];
        scan('abandonments',bounds,(key,value)=>{const v=capture(value,true);if(v.schema!=='field-journal-abandonment/1'||!same(v.binding,binding,bindingKeys))fail('FIELD_JOURNAL_CORRUPT');found.push(v);},()=>finish(found));
      });
    },
    // Written by the dispatch gate after its last permission check and before the network call. It changes no row and no
    // revision. If it cannot be written the caller must not send.
    async markDispatching(value){
      const c=capture(value),timed=Object.hasOwn(c,'at');exact(c,['identity','expectedRevision','prepared',...(timed?['at']:[])]);identity(c.identity);n(c.expectedRevision);prepared(c.prepared,c.identity,binding);
      if(timed&&(!Number.isSafeInteger(c.at)||c.at<0))fail();
      return transaction('readwrite',({tx,get,finish})=>get('readings',rowKey(c.identity),old=>{
        const row=record(old,c.identity,binding);
        if(row.revision!==c.expectedRevision||!equal(row.original,c.prepared))fail('FIELD_JOURNAL_CONFLICT');
        tx.objectStore('dispatches').put({schema:'field-journal-dispatch/1',binding,identity:c.identity,requestKind:c.prepared.requestKind,requestId:c.prepared.requestId,digest:c.prepared.digest,at:timed?c.at:null},operationKey(c.prepared));
        finish(true);
      }));
    },
    // A create the server explicitly rejected created no work. Its parked original would block every later create, so
    // this releases it. Only a quarantined, rejected operation qualifies; an unresolved or accepted create never does.
    async releaseDiscardHttpRefusal(value){
      const c=capture(value);exact(c,['identity','expectedRevision','prepared','status']);identity(c.identity);n(c.expectedRevision);prepared(c.prepared,c.identity,binding);
      if(c.prepared.requestKind!=='producer'||c.prepared.command.type!=='discardWork'||![400,404,405].includes(c.status))fail();
      return transaction('readwrite',({tx,get,finish})=>get('readings',rowKey(c.identity),old=>{
        const row=record(old,c.identity,binding);
        if(row.revision!==c.expectedRevision||row.revision===Number.MAX_SAFE_INTEGER||!equal(row.original,c.prepared))fail('FIELD_JOURNAL_CONFLICT');
        get('operations',operationKey(c.prepared),saved=>{
          if(saved!==undefined)fail('FIELD_JOURNAL_CONFLICT');
          tx.objectStore('operations').put({schema:'field-journal-operation/1',binding,identity:c.identity,prepared:c.prepared,acceptedRaw:row.acceptedRaw,phase:'http-refused',result:{outcome:'not-sent',status:c.status},view:null},operationKey(c.prepared));
          row.original=null;row.revision++;tx.objectStore('readings').put(row,rowKey(c.identity));finish(capture(row));
        });
      }));
    },
    async releaseRejected(value){
      const c=capture(value);exact(c,['identity','expectedRevision','prepared']);identity(c.identity);n(c.expectedRevision);prepared(c.prepared,c.identity,binding);
      // A refused create, 送出, deletion or correction changed nothing, so its original can be let go (a refused correction leaves the
      // recorded reading as it was); a refused reading write stays parked on purpose.
      if(c.prepared.requestKind!=='createWork'&&!(c.prepared.requestKind==='producer'&&['markFieldPartCompleted','discardWork','amendPlate','removeReading','removeLine','reopenFieldPartOnNewGoods','correctReading'].includes(c.prepared.command.type)))fail();
      return transaction('readwrite',({tx,get,finish})=>get('readings',rowKey(c.identity),old=>{
        const row=record(old,c.identity,binding);
        if(row.revision!==c.expectedRevision||row.revision===Number.MAX_SAFE_INTEGER||!equal(row.original,c.prepared))fail('FIELD_JOURNAL_CONFLICT');
        get('operations',operationKey(c.prepared),saved=>{
          const op=operation(saved,c.prepared,binding);
          if(!op||op.phase!=='quarantined'||op.result.outcome!=='rejected')fail('FIELD_JOURNAL_CONFLICT');
          row.original=null;row.revision++;tx.objectStore('readings').put(row,rowKey(c.identity));finish(capture(row));
        });
      }));
    },
    async markResolved(value){
      const c=capture(value);exact(c,['identity','expectedRevision','prepared','result']);identity(c.identity);n(c.expectedRevision);prepared(c.prepared,c.identity,binding);
      const result=knownResult(c.prepared,c.result);
      return transaction('readwrite',({tx,get,finish})=>get('readings',rowKey(c.identity),old=>{
        const row=record(old,c.identity,binding);
        if(row.revision!==c.expectedRevision||row.revision===Number.MAX_SAFE_INTEGER||!equal(row.original,c.prepared))fail('FIELD_JOURNAL_CONFLICT');
        get('operations',operationKey(c.prepared),oldOperation=>{
          const previous=operation(oldOperation,c.prepared,binding);
          if(previous){if(!equal(previous.result,result)||!equal(previous.identity,c.identity)||!equal(previous.acceptedRaw,row.acceptedRaw)||previous.phase==='settled')fail('FIELD_JOURNAL_CONFLICT');finish(row);return;}
          const op={schema:'field-journal-operation/1',binding,identity:c.identity,prepared:c.prepared,acceptedRaw:row.acceptedRaw,phase:result.outcome==='accepted'?'resolved-awaiting-view':'quarantined',result,view:null};
          row.revision++;tx.objectStore('readings').put(row,rowKey(c.identity));tx.objectStore('operations').put(op,operationKey(c.prepared));finish(capture(row));
        });
      }));
    },
    async settle(value){
      const c=capture(value,true);exact(c,['identity','expectedRevision','prepared','view']);identity(c.identity);n(c.expectedRevision);prepared(c.prepared,c.identity,binding);
      return transaction('readwrite',({tx,get,scan,finish})=>get('readings',rowKey(c.identity),old=>{
        const row=record(old,c.identity,binding);
        if(row.revision!==c.expectedRevision||row.revision===Number.MAX_SAFE_INTEGER||!equal(row.original,c.prepared))fail('FIELD_JOURNAL_CONFLICT');
        get('operations',operationKey(c.prepared),saved=>{
          const op=operation(saved,c.prepared,binding);if(!op||op.phase!=='resolved-awaiting-view'||!equal(op.identity,c.identity)||!equal(op.acceptedRaw,row.acceptedRaw))fail('FIELD_JOURNAL_CONFLICT');
          const checked=verifiedView(c.prepared,op.result,op.acceptedRaw,c.view,c.identity);
          const commit=()=>{
            op.phase='settled';op.view=checked.view;row.acceptedRaw=checked.acceptedRaw;row.original=null;row.revision++;
            tx.objectStore('operations').put(op,operationKey(c.prepared));tx.objectStore('readings').put(row,rowKey(c.identity));finish(capture(row));
          };
          if(c.prepared.requestKind!=='createWork'){commit();return;}
          // The original accepted create, not a read/open/repair, establishes
          // this qualification's new work lane. Its client seq is independent
          // of the server snapshot cursor. Initialize with settlement in one
          // transaction; never reset existing or missing historical high-water.
          const wid=op.result.workId;get('sequences',seqKey(wid),savedSequence=>{
            if(savedSequence!==undefined){readSequence(savedSequence,wid);commit();return;}
            const scope=`${prefix}:[${JSON.stringify(wid)},`,bounds=range(scope,`${scope}\uffff`);
            const refuse=()=>fail('FIELD_JOURNAL_SEQUENCE_MISSING');
            scan('readings',bounds,refuse,()=>scan('operations',bounds,refuse,()=>{
              // Create histories are keyed by original work=null, not the
              // accepted work UUID. They too prevent "repairing" lost seq0.
              const creationScope=`${prefix}:[null,`;
              scan('operations',range(creationScope,`${creationScope}\uffff`),(key,value)=>{
                const savedHistory=capture(value,true),history=operation(savedHistory,savedHistory.prepared,binding);
                if(key!==operationKey(history.prepared))fail('FIELD_JOURNAL_CORRUPT');
                if(!equal(history.prepared,c.prepared)&&history.result.outcome==='accepted'&&history.result.workId===wid)refuse();
              },()=>{tx.objectStore('sequences').put({schema:SCHEMA,binding,workId:wid,nextClientSeq:0},seqKey(wid));commit();});
            }));
          });
        });
      }));
    },
    // Qualified display-only index; no credentials or a second operation store.
    discardStorageKey(){active();return `jinwa-field-discard-index-v1:${prefix}`;},
    close(){closed=true;db.close();},
  };
}
