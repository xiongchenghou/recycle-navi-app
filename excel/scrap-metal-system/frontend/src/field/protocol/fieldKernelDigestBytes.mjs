// Pure FIELD kernel sw-digest/2. Scope shape is not authentication; trusted caller supplies binding.
const encoder=new TextEncoder();
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const fields=new Set(['itemId','unitCode','weight','grossWeight','tareWeight','deductionWeight','garbageWeight', 'dustRate']);
const fail=()=>{throw new TypeError('field kernel digest: invalid input');};
function data(v){
 if(!v||![Object.prototype,null].includes(Object.getPrototypeOf(v)))fail();
 for(const k of Reflect.ownKeys(v)){const d=Object.getOwnPropertyDescriptor(v,k);if(typeof k!=='string'||!d.enumerable||!Object.hasOwn(d,'value'))fail();}
}
function keys(v,names){data(v);if(Object.keys(v).length!==names.length||names.some(k=>!Object.hasOwn(v,k)))fail();}
function text(v,max,required=false){
 if(typeof v!=='string'||(required&&!v))fail();
 for(let i=0;i<v.length;i++){const c=v.charCodeAt(i);if(c>=0xd800&&c<=0xdbff){const low=v.charCodeAt(++i);if(!(low>=0xdc00&&low<=0xdfff))fail();}else if(c>=0xdc00&&c<=0xdfff)fail();}
 if(encoder.encode(v).length>max)fail();return v;
}
function opaque(v){
 text(v,128,true);
 // Java Character.isWhitespace || isSpaceChar: includes U+001C..001F, excludes U+0085 and FEFF.
 if(/^[\u0009-\u000d\u001c-\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+$/u.test(v)||/[\u0000-\u001f\u007f-\u009f]/u.test(v)||['__proto__','constructor','prototype'].includes(v))fail();
 return v;
}
function work(v){if(typeof v!=='string'||!uuid.test(v))fail();return v;}
function n(v){if(!Number.isSafeInteger(v)||v<0||Object.is(v,-0))fail();return v;}
function field(v){if(!fields.has(v))fail();return v;}
export function kernelCanonicalInput(kind,request,scope){
 keys(scope,['principalKind','principalId','boundDeviceKey']);
 if(scope.principalKind!=='FIELD_TERMINAL')fail();work(scope.principalId);opaque(scope.boundDeviceKey);
 data(request);
 if(request.wireVersion!=='sw-wire/1')fail();opaque(request.deviceKey);opaque(request.clientSessionKey);
 if(request.deviceKey!==scope.boundDeviceKey)fail();
 const context=['wireVersion','deviceKey','clientSessionKey'];let action,business;
 if(kind==='createWork'){
  keys(request,[...context,'requestId','plate','vehicleHint']);opaque(request.requestId);
  keys(request.plate,['number','region','class','kana']);const p=request.plate;
  text(p.number,32);for(const k of ['region','class','kana'])if(p[k]!==null)text(p[k],64,true);
  if(request.vehicleHint!==null)text(request.vehicleHint,256);
  action=kind;business=[p.number,p.region,p.class,p.kana,request.vehicleHint];
 }else if(kind==='line'){
  keys(request,[...context,'command']);const c=request.command;
  keys(c,['requestId','workId','epoch','lineId','readingId','expectedVersion','fence','clientSeq','type','payload']);
  opaque(c.requestId);work(c.workId);n(c.epoch);opaque(c.lineId);opaque(c.readingId);n(c.clientSeq);
  if(c.expectedVersion!==null)n(c.expectedVersion);if(c.fence!==null)n(c.fence);
  action=c.type;business=[c.workId,c.epoch,c.lineId,c.readingId,c.expectedVersion,c.fence,c.clientSeq,action];
  if(action==='inputChanged'){
   keys(c.payload,['field','value']);if(c.expectedVersion===null||c.fence===null)fail();
   business.push(field(c.payload.field),text(c.payload.value,4096));
  }else if(action==='appendReading'){
   const p=c.payload;keys(p,['inputs','source','createLine']);data(p.inputs);
   if(!['small','truck'].includes(p.source)||typeof p.createLine!=='boolean')fail();
   if(p.createLine?(c.expectedVersion!==null||c.fence!==null):(c.expectedVersion===null||c.fence===null))fail();
   const pairs=Object.keys(p.inputs).sort().map(k=>[field(k),text(p.inputs[k],4096)]);
   business.push(p.source,p.createLine,pairs);
  }else fail();
 }else if(kind==='lease'){
  keys(request,[...context,'requestId','workId','epoch','lineId','expectedVersion','fence','clientSeq','action']);
  opaque(request.requestId);work(request.workId);opaque(request.lineId);
  for(const k of ['epoch','expectedVersion','fence','clientSeq'])n(request[k]);
  if(!['acquire','renew','release','takeover'].includes(request.action))fail();
  action=kind;business=[request.workId,request.epoch,request.lineId,request.expectedVersion,request.fence,request.clientSeq,request.action];
 }else fail();
 return [action,'sw-wire/1','sw-digest/2',scope.principalKind,scope.principalId,scope.boundDeviceKey,business];
}
function header(tag,count){if(!Number.isSafeInteger(count)||count<0||count>0xffffffff)fail();const b=new Uint8Array(5);b[0]=tag;new DataView(b.buffer).setUint32(1,count,false);return b;}
function frame(v,chunks){
 if(v===null)chunks.push(Uint8Array.of(0));
 else if(typeof v==='boolean')chunks.push(Uint8Array.of(v?2:1));
 else if(typeof v==='number'){n(v);const b=new Uint8Array(9);b[0]=3;new DataView(b.buffer).setBigUint64(1,BigInt(v),false);chunks.push(b);}
 else if(typeof v==='string'){const b=encoder.encode(v);chunks.push(header(4,b.length),b);}
 else if(Array.isArray(v)){chunks.push(header(5,v.length));for(const x of v)frame(x,chunks);}
 else fail();
}
export function fieldKernelDigestBytes(kind,request,scope){
 const chunks=[];frame(kernelCanonicalInput(kind,request,scope),chunks);
 const bytes=new Uint8Array(chunks.reduce((sum,b)=>sum+b.length,0));let offset=0;
 for(const b of chunks){bytes.set(b,offset);offset+=b.length;}return bytes;
}
