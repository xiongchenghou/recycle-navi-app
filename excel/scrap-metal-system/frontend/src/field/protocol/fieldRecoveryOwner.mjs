const keys=['apiBaseUrl','mode','principalKind','principalId','deviceKey','qualificationId','shiftId'];
function failure(code){return Object.assign(new Error(code),{code});}

function captureBinding(binding){
  const invalid=()=>{throw failure('FIELD_RECOVERY_BINDING_INVALID');};
  if(!binding||typeof binding!=='object'||
    ![Object.prototype,null].includes(Object.getPrototypeOf(binding)))invalid();
  const descriptors=Object.getOwnPropertyDescriptors(binding),ownKeys=Reflect.ownKeys(descriptors);
  if(ownKeys.length!==keys.length||ownKeys.some(key=>!keys.includes(key)))invalid();
  const captured={};
  for(const key of keys){
    const descriptor=descriptors[key];
    if(!descriptor||!Object.hasOwn(descriptor,'value')||!descriptor.enumerable)invalid();
    const value=descriptor.value;
    if(typeof value!=='string'||!value||value.length>(key==='apiBaseUrl'?2048:256)||
      value.trim()!==value||/[\u0000-\u0020\u007f]/u.test(value))invalid();
    captured[key]=value;
  }
  if(captured.principalKind!=='FIELD_TERMINAL'||!['TEST','LIVE'].includes(captured.mode))invalid();
  let url;
  try{url=new URL(captured.apiBaseUrl);}catch{invalid();}
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)invalid();
  captured.apiBaseUrl=url.href.replace(/\/+$/u,'');
  return Object.freeze(captured);
}

// This is a same-origin callback-lifetime guard, not durable storage, backend
// authorization or cross-origin arbitration. Every later write must check the
// capability while its callback is still held; unawaited tasks lose it on exit.
export async function withFieldRecoveryOwner({binding,locks=globalThis.navigator?.locks},operation){
  const captured=captureBinding(binding);
  if(!locks||typeof locks.request!=='function'||typeof operation!=='function')
    throw failure('FIELD_RECOVERY_OWNER_UNAVAILABLE');
  const name=`jinwa-field-recovery-owner-v1:${JSON.stringify(keys.map(key=>captured[key]))}`;
  return locks.request(name,{mode:'exclusive',ifAvailable:true},async lock=>{
    if(lock===null)return {status:'read-only'};
    if(!lock||lock.name!==name||lock.mode!=='exclusive')throw failure('FIELD_RECOVERY_OWNER_UNAVAILABLE');
    let active=true;
    const owner=Object.freeze({binding:captured,assertActive(){
      if(!active)throw failure('FIELD_RECOVERY_OWNER_LOST');
    }});
    try{return {status:'owned',value:await operation(owner)};}
    finally{active=false;}
  });
}
