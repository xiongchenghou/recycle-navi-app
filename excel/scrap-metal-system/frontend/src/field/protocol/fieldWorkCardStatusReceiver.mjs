import {decodeFieldReadingSourceSnapshot} from './fieldReadingSourceSnapshot.mjs';

// Qualification-bound, read-only evidence for home cards. No leases, current-work selection or business writes.
// One flight per work, at most two flights total; an advanced list floor merges into the existing flight.
const failure=code=>Object.assign(new Error(code),{code});
const covers=(a,b)=>a&&a.epoch>=b.epoch&&a.seq>=b.seq;
const same=(a,b)=>a.epoch===b.epoch&&a.seq===b.seq;
const lifecycleAllowed=(entry,lifecycle,epoch)=>!(entry.finalSeen&&lifecycle!=='final')&&
 !(lifecycle==='open'&&entry.reviewEpoch!==null&&epoch<=entry.reviewEpoch);
export function createFieldWorkCardStatusReceiver({client,canUse}){
 if(!client||typeof client.readSnapshotV2!=='function'||typeof canUse!=='function')throw failure('FIELD_CARD_STATUS_INVALID');
 let active=true,running=0,state=Object.freeze({byWork:Object.freeze({})});
 const entries=new Map(),queue=[],listeners=new Set();
 const available=()=>{try{return active&&canUse()===true;}catch{return false;}};
 const check=()=>{if(!available())throw failure('FIELD_CARD_STATUS_INACTIVE');};
 function publish(){
  state=Object.freeze({byWork:Object.freeze(Object.fromEntries([...entries].map(([id,e])=>[id,e.state])))});
  for(const f of [...listeners]){try{f();}catch{/* A consumer cannot change qualification or accepted evidence. */}}
 }
 function settled(entry,next,error){
  const done=entry.done;entry.promise=null;entry.done=null;entry.state=Object.freeze(next);publish();
  if(error)done.reject(error);else done.resolve(entry.state);
 }
 async function read(entry){
  try{
   while(true){
    check();const floor={...entry.floor};let view;
    try{
     const result=await client.readSnapshotV2({workId:entry.workId,minCursor:floor});check();
     view=decodeFieldReadingSourceSnapshot({wireVersion:'field-producer/1',kind:'snapshotV2',result},{workId:entry.workId,minCursor:floor});
    }catch(error){check();if(!same(floor,entry.floor))continue;throw error;}
    // The list advanced while the read waited: do not publish the old cut, even transiently.
    if(!covers(view.atCursor,entry.floor))continue;
    const part=view.fieldState.fieldPart,old=entry.verified;
    const lifecycle=view.kernel.result.state.lifecycle;
    if(!lifecycleAllowed(entry,lifecycle,view.atCursor.epoch)||old&&(!covers(view.atCursor,old.atCursor)||part.version<old.fieldPartVersion||
      (part.version===old.fieldPartVersion&&part.status!==old.fieldPartStatus)))throw failure('FIELD_CARD_STATUS_FAILED');
    const next={status:'ready',atCursor:Object.freeze({...view.atCursor}),lifecycle:view.kernel.result.state.lifecycle,
     fieldPartStatus:part.status,fieldPartVersion:part.version};
    if(lifecycle==='final')entry.finalSeen=true;
    if(lifecycle==='reviewing')entry.reviewEpoch=Math.max(entry.reviewEpoch??0,view.atCursor.epoch);
    entry.verified=Object.freeze(next);settled(entry,next);return;
   }
  }catch{
   if(entry.done){
    if(!available()){const done=entry.done;entry.done=null;entry.promise=null;done.reject(failure('FIELD_CARD_STATUS_INACTIVE'));}
    else settled(entry,{...entry.verified,status:'error',error:'FIELD_CARD_STATUS_FAILED'},failure('FIELD_CARD_STATUS_FAILED'));
   }
  }finally{running--;pump();}
 }
 function pump(){while(available()&&running<2&&queue.length){const entry=queue.shift();running++;void read(entry);}}
 function loadOne(item,retry){
  if(!item||typeof item.workId!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(item.workId)||
    !Number.isSafeInteger(item.epoch)||item.epoch<0||!Number.isSafeInteger(item.seq)||item.seq<0||
    !['open','reviewing','final'].includes(item.lifecycle))throw failure('FIELD_CARD_STATUS_INVALID');
  let entry=entries.get(item.workId);const floor={epoch:item.epoch,seq:item.seq};
  if(!entry){entry={workId:item.workId,floor,verified:null,reviewEpoch:null,finalSeen:false,state:Object.freeze({status:'loading'}),promise:null,done:null};entries.set(item.workId,entry);}
  const advanced=!covers(entry.floor,floor);
  entry.floor={epoch:Math.max(entry.floor.epoch,floor.epoch),seq:Math.max(entry.floor.seq,floor.seq)};
  if(item.lifecycle==='final')entry.finalSeen=true;
  if(item.lifecycle==='reviewing')entry.reviewEpoch=Math.max(entry.reviewEpoch??0,item.epoch);
  if(entry.promise)return entry.promise;
  if(entry.state.status==='ready'&&covers(entry.state.atCursor,entry.floor)&&lifecycleAllowed(entry,entry.state.lifecycle,entry.state.atCursor.epoch))return Promise.resolve(entry.state);
  if(entry.state.status==='error'&&!advanced&&!retry)return Promise.reject(failure('FIELD_CARD_STATUS_FAILED'));
  entry.promise=new Promise((resolve,reject)=>{entry.done={resolve,reject};});const pending=entry.promise;
  entry.state=Object.freeze({...entry.verified,status:'loading'});queue.push(entry);
  // Establish all flights before notifying a reentrant subscriber.
  Promise.resolve().then(pump);publish();return pending;
 }
 function load(items,retry=false){
  try{check();if(!Array.isArray(items))throw failure('FIELD_CARD_STATUS_INVALID');return Promise.all(items.map(item=>loadOne(item,retry)));}
  catch(error){return Promise.reject(error);}
 }
 return{load:items=>load(items),retry:items=>load(items,true),getSnapshot:()=>state,
  subscribe(listener){if(typeof listener!=='function')throw failure('FIELD_LISTENER_INVALID');listeners.add(listener);return()=>listeners.delete(listener);},
  invalidate(){active=false;for(const entry of entries.values()){entry.done?.reject(failure('FIELD_CARD_STATUS_INACTIVE'));entry.done=null;entry.promise=null;}
   queue.length=0;entries.clear();publish();},
 };
}
