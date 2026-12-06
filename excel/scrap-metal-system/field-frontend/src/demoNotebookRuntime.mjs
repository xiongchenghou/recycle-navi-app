import { createNotebookStore, decodeNotebookStorage, SOURCE_SET_SHA, validateNotebook } from './demoNotebook.mjs';
import { checkpointWeightExit } from './weightExit.mjs';

// Quick-new keeps the complete modal/editor snapshot in React memory. The local
// notebook restores only its supported navigation context, never an unsaved
// vehicle or a correction's transient authority. Do not mutate the live point.
export function notebookReturnPoint(point) {
  if (point===null) return null;
  if (!point||typeof point!=='object'||Array.isArray(point)||![Object.prototype,null].includes(Object.getPrototypeOf(point))) throw new TypeError('invalid live return point');
  const keys=['visitId','callNumber','status','page','vehicle','editing','big'];
  for (const key of Reflect.ownKeys(point)) {
    const descriptor=Object.getOwnPropertyDescriptor(point,key);
    if (!keys.includes(key)||!descriptor.enumerable||!Object.hasOwn(descriptor,'value')) throw new TypeError('unsupported live return field');
  }
  const {visitId,callNumber,status,page}=point;
  return {visitId,callNumber,status,page:typeof page==='string'&&page.startsWith('big-')?'home':page};
}

// Preserve the exact raw editor in the same notebook generation as its stable row.
// A restored guard or archived visit is never bypassed to make a snapshot valid.
export function checkpointNotebookEditors({ visits, drafts, canCheckpoint, allocateId, actor }) {
  let nextVisits=visits, nextDrafts=drafts;
  for (const [visitId, draft] of Object.entries(drafts)) {
    const visit=nextVisits.find(row=>row.id===visitId);
    const raw={ item:draft.item||'', weight:draft.weight||'', deduction:draft.deduction||'', ...draft };
    if (!raw.item&&!raw.weight&&!raw.deduction&&!raw.readingId) continue;
    const original=visit?.fieldDraftReadings?.find(row=>row.id===raw.readingId);
    if (original&&original.name===raw.item&&original.weight===raw.weight&&original.deduction===raw.deduction) continue;
    if (raw.readingId&&!original) throw new Error('明細の識別を確認してください。');
    const result=checkpointWeightExit({visit,draft:raw,actor,allocateId,canCheckpoint:canCheckpoint(visit)});
    if (!result.ok) throw new Error(result.error);
    nextVisits=nextVisits.map(row=>row.id===visitId?result.visit:row);
    nextDrafts={...nextDrafts,[visitId]:result.draft};
  }
  return {visits:nextVisits,drafts:nextDrafts};
}

// Each synthetic-demo tab owns its notebook; root acceptance never replaces a
// user's demo tab. A duplicated session still shares a key and must pass locking/CAS.
export function createDemoNotebookRuntime({ storage, sessionStorage, locks, allocateId, fallback }) {
  let writerId, bootError;
  try {
    writerId=sessionStorage.getItem('jinwa-demo-notebook-tab-v1');
    if (!writerId) { writerId=allocateId();sessionStorage.setItem('jinwa-demo-notebook-tab-v1',writerId); }
    if (typeof writerId!=='string'||!writerId||writerId.length>128) throw new Error('invalid demo tab marker');
  } catch(error) { bootError=error;writerId='storage-unavailable'; }
  const key=`jinwa-demo-field-notebook-v1:${writerId}`;
  const reader=bootError?{getItem(){throw bootError},setItem(){throw bootError}}:storage;
  const store=createNotebookStore({storage:reader,key,writerId,
    withExclusiveLock:typeof locks?.request==='function'?fn=>locks.request(key,{mode:'exclusive'},fn):undefined});
  let boot=store.boot(fallback),recoveryReadOnly=false,recoveryReason='';
  const mainMemory=boot.memory,pendingKey=`${key}:pending`;
  const clearPending=bytes=>{
    if(sessionStorage.getItem(pendingKey)!==bytes)return false;
    sessionStorage.removeItem(pendingKey);
    if(sessionStorage.getItem(pendingKey)!==null)throw new Error('pending cleanup not confirmed');
    return true;
  };
  const decodePending=bytes=>{
    const entry=JSON.parse(bytes),keys=['schema','sourceSetSha','writerId','attemptId','generation','base','notebook'];
    if(!entry||Array.isArray(entry)||Object.keys(entry).length!==keys.length||Object.keys(entry).some(k=>!keys.includes(k))||entry.schema!=='demo-field-notebook-pending/1'||entry.sourceSetSha!==SOURCE_SET_SHA||entry.writerId!==writerId||typeof entry.attemptId!=='string'||!entry.attemptId||!Number.isSafeInteger(entry.generation)||entry.generation<1||!(entry.base===null||typeof entry.base==='string'))throw new Error('invalid pending notebook');
    if(entry.base!==null&&decodeNotebookStorage(entry.base).writerId!==writerId)throw new Error('foreign pending base');
    return {...entry,notebook:validateNotebook(entry.notebook)};
  };
  try {
    const bytes=sessionStorage.getItem(pendingKey);
    if(bytes!==null){
      const entry=decodePending(bytes),mainBytes=store.confirmedBytes();
      const main=boot.ok&&mainBytes!==null?decodeNotebookStorage(mainBytes):null;
      const baseRevision=entry.base===null?0:decodeNotebookStorage(entry.base).revision;
      if(main&&main.writerId===writerId&&main.revision===baseRevision+1&&JSON.stringify(main.notebook)===JSON.stringify(entry.notebook))clearPending(bytes);
      else {
        recoveryReadOnly=true;recoveryReason='unconfirmed local draft restored; main notebook unchanged';
        boot={...boot,ok:false,reason:recoveryReason,memory:entry.notebook};
      }
    }
  }catch(error){recoveryReadOnly=true;recoveryReason=error.message;boot={...boot,ok:false,reason:error.message};}
  let lastRequested=JSON.stringify(boot.memory),sequence=0,pending=0;
  const runtime={boot,key,pendingKey,recoveryReadOnly,restoredGuardIds:[...new Set([...mainMemory.guardedVisitIds,...boot.memory.guardedVisitIds])],pending:false,
    status:{kind:recoveryReadOnly&&recoveryReason.startsWith('unconfirmed')?'recovered':boot.ok?'ready':'error',reason:boot.reason},
    async persist(notebook) {
      if(recoveryReadOnly||!boot.ok)return false;
      let bytes;
      try {bytes=JSON.stringify(notebook);}catch(error){runtime.status={kind:'error',reason:error.message};return false;}
      if (bytes===lastRequested) return boot.ok&&runtime.status.kind!=='error';
      lastRequested=bytes;
      const request=++sequence;
      let pendingBytes,snapshot;
      try {
        snapshot=validateNotebook(notebook);
        const base=store.confirmedBytes();
        if(base!==null&&decodeNotebookStorage(base).writerId!==writerId)throw new Error('foreign pending base');
        pendingBytes=JSON.stringify({schema:'demo-field-notebook-pending/1',sourceSetSha:SOURCE_SET_SHA,writerId,attemptId:allocateId(),generation:request,base,notebook:snapshot});
        decodePending(pendingBytes);
        sessionStorage.setItem(pendingKey,pendingBytes);
        if(sessionStorage.getItem(pendingKey)!==pendingBytes)throw new Error('pending write not confirmed');
      }catch(error){runtime.status={kind:'error',reason:error.message,durablePending:false};return false;}
      pending++;runtime.pending=true;runtime.status={kind:'saving',durablePending:true};
      const result=await store.save(snapshot);
      pending--;runtime.pending=pending>0;
      if(result.ok){try{clearPending(pendingBytes);}catch(error){if(request===sequence){runtime.status={kind:'error',reason:error.message,durablePending:true};return false;}}}
      if (request===sequence) runtime.status={kind:result.ok?'saved':'error',reason:result.reason,durablePending:!result.ok};
      return result.ok;
    }};
  return runtime;
}

let browserRuntime;
export function getDemoNotebookRuntime(fallback) {
  if (!browserRuntime) {
    // Access to Storage itself can throw in a restricted browser.
    const storage={getItem:key=>globalThis.localStorage.getItem(key),setItem:(key,value)=>globalThis.localStorage.setItem(key,value)};
    const sessionStorage={getItem:key=>globalThis.sessionStorage.getItem(key),setItem:(key,value)=>globalThis.sessionStorage.setItem(key,value),removeItem:key=>globalThis.sessionStorage.removeItem(key)};
    browserRuntime=createDemoNotebookRuntime({storage,sessionStorage,locks:globalThis.navigator?.locks,
      allocateId:()=>globalThis.crypto.randomUUID(),fallback});
    globalThis.addEventListener?.('beforeunload',event=>{
      if (browserRuntime.pending||browserRuntime.status.kind==='error') {event.preventDefault();event.returnValue='';}
    });
  }
  return browserRuntime;
}
