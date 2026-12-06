import {decodeFieldJoinReceipt} from './fieldPairingCodec.mjs';

const schema='field-private-qualification/1';
const bindingKeys=['apiBaseUrl','mode','principalKind','principalId','deviceKey','qualificationId','shiftId'];
const rowKeys=['schema','apiOrigin','phase','binding','receipt','clientSessionKey','revision'];
const failure=code=>Object.assign(new Error(code),{code});
const fail=(code='FIELD_QUALIFICATION_STORE_INVALID')=>{throw failure(code);};
function exact(value,names){
 if(!value||![Object.prototype,null].includes(Object.getPrototypeOf(value)))fail();
 const d=Object.getOwnPropertyDescriptors(value),keys=Reflect.ownKeys(d);
 if(keys.length!==names.length||keys.some(key=>!names.includes(key))||names.some(key=>!d[key]?.enumerable||!Object.hasOwn(d[key],'value')))fail();
}
function counter(value){if(!Number.isSafeInteger(value)||value<0||Object.is(value,-0))fail();}
function sessionKey(value){
 if(typeof value!=='string'||!value.trim()||new TextEncoder().encode(value).length>128||
  /[\u0000-\u001f\u007f-\u009f]/u.test(value)||['__proto__','constructor','prototype'].includes(value)||
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(value))fail();
}
function apiOrigin(value){
 if(typeof value!=='string'||value.trim()!==value)fail();
 let url;try{url=new URL(value);}catch{fail();}
 const local=['127.0.0.1','localhost','[::1]'].includes(url.hostname);
 if(!(url.protocol==='https:'||(local&&url.protocol==='http:'))||url.username||url.password||url.search||url.hash||
  !['/','/api','/api/'].includes(url.pathname))fail();return url.origin;
}
function bindingFor(receipt,origin){
 const q=receipt.qualification;
 return {apiBaseUrl:origin,mode:q.mode,principalKind:q.principalKind,principalId:receipt.terminalId,
  deviceKey:receipt.deviceKey,qualificationId:q.qualificationId,shiftId:q.shiftId};
}
function binding(value,origin){
 exact(value,bindingKeys);const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
 if(value.apiBaseUrl!==origin||!['TEST','LIVE'].includes(value.mode)||value.principalKind!=='FIELD_TERMINAL'||
  ['principalId','qualificationId','shiftId'].some(key=>typeof value[key]!=='string'||!uuid.test(value[key]))||
  typeof value.deviceKey!=='string'||!value.deviceKey.startsWith('fd_')||!uuid.test(value.deviceKey.slice(3)))fail();
}
function checkedRow(value,origin){
 try{
  exact(value,rowKeys);counter(value.revision);
  if(value.schema!==schema||value.apiOrigin!==origin)fail();
  if(value.phase==='pairing-unknown'){
   if(value.receipt!==null||value.binding!==null)fail();sessionKey(value.clientSessionKey);
  }else if(value.phase==='revoked'){
   // A pairing the server refused never had a binding; a released real qualification keeps its own.
   if(value.binding!==null)binding(value.binding,origin);if(value.receipt!==null||value.clientSessionKey!==null)fail();
  }else{
   if(!['issued-unverified','active','leaving'].includes(value.phase))fail();
   const receipt=decodeFieldJoinReceipt(value.receipt);binding(value.binding,origin);sessionKey(value.clientSessionKey);
   const expected=bindingFor(receipt,origin);if(bindingKeys.some(key=>value.binding[key]!==expected[key]))fail();
  }
  return structuredClone(value);
 }catch{fail('FIELD_QUALIFICATION_STORE_CORRUPT');}
}

// Private service only: never pass this capability/its rows to React, logs,
// journal export or BroadcastChannel. Disk data is not backend authorization;
// the original qualification must be verified before it supplies a work client.
export async function openFieldQualificationStore({apiBaseUrl,indexedDB=globalThis.indexedDB,dbName='jinwa-field-private-qualification-v1'}={}){
 const origin=apiOrigin(apiBaseUrl);let closed=false;
 if(!indexedDB||typeof indexedDB.open!=='function'||typeof dbName!=='string'||!dbName)fail('FIELD_QUALIFICATION_STORE_UNAVAILABLE');
 const active=()=>{if(closed)fail('FIELD_QUALIFICATION_STORE_CLOSED');};
 const db=await new Promise((resolve,reject)=>{
  let done=false;
  const stop=()=>{if(!done){done=true;reject(failure('FIELD_QUALIFICATION_STORE_UNAVAILABLE'));}};
  let req;try{req=indexedDB.open(dbName,2);}catch{stop();return;}
  req.onerror=stop;req.onblocked=stop;
  req.onupgradeneeded=()=>{try{for(const name of ['qualification','audit'])if(!req.result.objectStoreNames.contains(name))req.result.createObjectStore(name);}catch{req.transaction?.abort();stop();}};
  req.onsuccess=()=>{if(done){req.result.close();return;}done=true;resolve(req.result);};
 });
 db.onversionchange=()=>{closed=true;db.close();};
 function transaction(update,auditFor=null){
  active();return new Promise((resolve,reject)=>{
   let tx,result,error,done=false;
   const abort=e=>{error=e||failure('FIELD_QUALIFICATION_STORE_UNAVAILABLE');try{tx?.abort();}catch{}if(!tx)reject(error);};
   try{tx=db.transaction(['qualification','audit'],update?'readwrite':'readonly',{durability:'strict'});}catch{abort();return;}
   tx.onabort=()=>{if(!done){done=true;reject(error||failure('FIELD_QUALIFICATION_STORE_UNAVAILABLE'));}};
   tx.onerror=()=>{error ||= failure('FIELD_QUALIFICATION_STORE_UNAVAILABLE');};
   tx.oncomplete=()=>{if(done)return;done=true;try{active();if(error)throw error;resolve(result);}catch(e){reject(e);}};
   try{
    const store=tx.objectStore('qualification'),req=store.get(origin);
    req.onerror=()=>abort();
    req.onsuccess=()=>{try{
     active();const old=req.result===undefined?null:checkedRow(req.result,origin);
     result=update?checkedRow(update(old),origin):old;
     if(update){
      store.put(result,origin);
      if(auditFor){
       // The audit trail is append-only and committed in the same transaction as the state change it describes.
       const audits=tx.objectStore('audit'),areq=audits.get(origin);areq.onerror=()=>abort();
       areq.onsuccess=()=>{try{audits.put([...(areq.result??[]),auditFor(old,result)],origin);if(typeof tx.commit==='function')tx.commit();}catch(e){abort(e);}};
      }else if(typeof tx.commit==='function')tx.commit();
     }
    }catch(e){abort(e);}};
   }catch(e){abort(e);}
  });
 }
 function advance(old,expected,phases){
  if(!old||old.revision!==expected||!phases.includes(old.phase)||old.revision===Number.MAX_SAFE_INTEGER)
   fail('FIELD_QUALIFICATION_STORE_CONFLICT');
  return {...old,revision:old.revision+1};
 }
 function revisionArg(value){exact(value,['expectedRevision']);counter(value.expectedRevision);return value.expectedRevision;}
 return {
  read:()=>transaction(null),
  async beginPairing(value){
   exact(value,['clientSessionKey']);sessionKey(value.clientSessionKey);const key=value.clientSessionKey;
   return transaction(old=>{
    if(old&&(old.phase!=='revoked'||old.revision===Number.MAX_SAFE_INTEGER))fail('FIELD_QUALIFICATION_STORE_CONFLICT');
    return {schema,apiOrigin:origin,phase:'pairing-unknown',binding:null,receipt:null,clientSessionKey:key,revision:old?old.revision+1:0};
   });
  },
  async rememberIssued(value){
   exact(value,['expectedRevision','receipt']);counter(value.expectedRevision);
   const expected=value.expectedRevision,receipt=structuredClone(decodeFieldJoinReceipt(value.receipt));
   return transaction(old=>({...advance(old,expected,['pairing-unknown']),phase:'issued-unverified',receipt,binding:bindingFor(receipt,origin)}));
  },
  // Only for a join the server explicitly refused: nothing was issued, so the unknown row can safely be released.
  // Abandons a pairing that issued nothing the page can use: either the server explicitly refused the join, or the person at
  // the device chose to give up an unknown join (the server may keep an unused terminal). Nothing is deleted: the transition
  // is recorded in the append-only audit trail with why, when and the previous state.
  async abandonPairing(value){
   exact(value,['expectedRevision','reason','at']);counter(value.expectedRevision);
   if(!['JOIN_REFUSED','PAIRING_UNKNOWN_ABANDONED'].includes(value.reason)||!Number.isSafeInteger(value.at)||value.at<0)fail('FIELD_QUALIFICATION_STORE_INVALID');
   const expected=value.expectedRevision,{reason,at}=value;
   return transaction(old=>({...advance(old,expected,['pairing-unknown']),phase:'revoked',receipt:null,clientSessionKey:null}),
    old=>({event:'PAIRING_ABANDONED',reason,at,origin,previousRevision:old.revision,previousPhase:old.phase}));
  },
  readAudit(){return new Promise((resolve,reject)=>{
   try{active();const tx=db.transaction(['audit'],'readonly'),req=tx.objectStore('audit').get(origin);
    req.onerror=()=>reject(failure('FIELD_QUALIFICATION_STORE_UNAVAILABLE'));req.onsuccess=()=>resolve(structuredClone(req.result??[]));
   }catch(e){reject(e);}
  });},
  async activate(value){const expected=revisionArg(value);return transaction(old=>({...advance(old,expected,['issued-unverified']),phase:'active'}));},
  async markLeaving(value){const expected=revisionArg(value);return transaction(old=>({...advance(old,expected,['issued-unverified','active','leaving']),phase:'leaving'}));},
  async revoke(value){const expected=revisionArg(value);return transaction(old=>({...advance(old,expected,['leaving']),phase:'revoked',receipt:null,clientSessionKey:null}));},
  close(){closed=true;db.close();},
 };
}
