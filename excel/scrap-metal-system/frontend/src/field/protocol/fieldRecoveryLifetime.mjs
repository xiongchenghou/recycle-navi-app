import {withFieldRecoveryOwner} from './fieldRecoveryOwner.mjs';

const failure=code=>Object.assign(new Error(code),{code});
const knownCodes=new Set(['FIELD_RECOVERY_BINDING_INVALID','FIELD_RECOVERY_OWNER_UNAVAILABLE',
 'FIELD_RECOVERY_OWNER_LOST','FIELD_RECOVERY_OWNER_CANCELLED']);
const safeError=error=>failure(knownCodes.has(error?.code)?error.code:'FIELD_RECOVERY_OWNER_UNAVAILABLE');

// Private service lifetime, not a per-method lock or backend authority. Hold
// the existing native callback until composition closes/aborts its session.
// Every journal/dispatch operation still checks owner.assertActive; a handle
// retained after close never becomes writable when a new tab acquires the lock.
export async function acquireFieldRecoveryLifetime({binding,locks=globalThis.navigator?.locks,signal}={}){
 if(signal!==undefined&&(!signal||typeof signal.aborted!=='boolean'||
  typeof signal.addEventListener!=='function'||typeof signal.removeEventListener!=='function'))
  throw failure('FIELD_RECOVERY_OWNER_UNAVAILABLE');
 if(signal?.aborted)throw failure('FIELD_RECOVERY_OWNER_CANCELLED');
 let released=false,readySettled=false,resolveReady,rejectReady,releaseHold,resolveClosed,rejectClosed;
 const ready=new Promise((resolve,reject)=>{resolveReady=resolve;rejectReady=reject;});
 const hold=new Promise(resolve=>{releaseHold=resolve;});
 const closed=new Promise((resolve,reject)=>{resolveClosed=resolve;rejectClosed=reject;});
 // The caller may be cancelled before a handle is exposed. Its closure error
 // remains observable, but never creates an unhandled background rejection.
 closed.catch(()=>{});
 function finishReady(value,error){
  if(readySettled)return;readySettled=true;
  if(error)rejectReady(error);else resolveReady(value);
 }
 function close(){released=true;releaseHold();return closed;}
 const abort=()=>{close();finishReady(null,failure('FIELD_RECOVERY_OWNER_CANCELLED'));};
 signal?.addEventListener('abort',abort,{once:true});
 if(signal?.aborted)abort();
 const running=withFieldRecoveryOwner({binding,locks},async nativeOwner=>{
  if(released)throw failure('FIELD_RECOVERY_OWNER_CANCELLED');
  const owner=Object.freeze({binding:nativeOwner.binding,assertActive(){
   if(released)throw failure('FIELD_RECOVERY_OWNER_LOST');nativeOwner.assertActive();
  }});
  finishReady(Object.freeze({status:'owned',owner,close,closed}));
  await hold;
 });
 running.then(result=>{
  released=true;signal?.removeEventListener('abort',abort);
  if(result?.status==='read-only')finishReady(Object.freeze({status:'read-only'}));
  else if(!readySettled)finishReady(null,failure('FIELD_RECOVERY_OWNER_UNAVAILABLE'));
  resolveClosed();
 },error=>{
  released=true;releaseHold();signal?.removeEventListener('abort',abort);
  const sanitized=safeError(error);finishReady(null,sanitized);rejectClosed(sanitized);
 });
 return ready;
}
