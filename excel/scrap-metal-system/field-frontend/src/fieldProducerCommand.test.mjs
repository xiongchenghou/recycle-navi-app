import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { normalizeFieldProducerEnvelope, producerBusinessArray } from './fieldProducerCommand.mjs';
// Accepted synthetic producer vectors, copied byte-for-byte from the frozen contract.
const vectorBytes = readFileSync(new URL('../docs/acceptance/fixtures/field-producer-vectors-v1.json', import.meta.url));
const vectors = JSON.parse(vectorBytes).vectors;
const sample = action => structuredClone(vectors.find(v=>v.action===action).request);
const reject = value => assert.throws(()=>normalizeFieldProducerEnvelope(value), /field producer/);
const change = (action, mutate) => { const v=sample(action); mutate(v); return v; };
const pending = () => structuredClone(sample('correctReading').command.payload.pendingContext);
const target = createLine => ({lineId:'target-line',expectedVersion:createLine?null:8,fence:createLine?null:3,createLine,
  pendingContext:createLine?null:{...pending(),sourceId:'target-line',pendingRawVersion:8}});
test('fixture identities match accepted freeze and six business-array oracles',()=>{
 assert.equal(createHash('sha256').update(vectorBytes).digest('hex'),'44f4a2c79cf858d797a5f81420325a690625553c0c50c4d0e5bfa81950ca792c');
 assert.equal(vectors.length,6);
});
for(const v of vectors)test(`frozen ${v.action} normalizes unchanged and uses exact array positions`,()=>{
 const normalized=normalizeFieldProducerEnvelope(v.request);
 assert.deepEqual(normalized,v.request);
 assert.deepEqual(producerBusinessArray(normalized.command),v.canonicalInput[6]);
});
test('all envelope/command/payload fields required; unknown fields reject at every level',()=>{
 for(const v of vectors){
  for(const path of [[],['command'],['command','payload']]){
   const part=path.reduce((o,k)=>o[k],v.request);
   for(const key of Object.keys(part)){const copy=structuredClone(v.request),obj=path.reduce((o,k)=>o[k],copy);delete obj[key];reject(copy);}
   const copy=structuredClone(v.request);path.reduce((o,k)=>o[k],copy).actorId='fake';reject(copy);
  }
 }
 reject({...sample('completeReading'),context:{}});
 reject(change('completeReading',v=>v.wireVersion='sw-wire/1'));
 reject(change('completeReading',v=>v.command.type='appendReading'));
});
test('reject prototypes, accessors, symbols, hidden keys and array objects without evaluating getters',()=>{
 for(const path of [[],['command'],['command','payload'],['command','payload','inputs'],['command','payload','pendingContext']]){
  const v=sample('correctReading'),part=path.reduce((o,k)=>o[k],v),key=Object.keys(part)[0];
  Object.defineProperty(part,key,{enumerable:true,get(){assert.fail('getter evaluated');}});reject(v);
  const symbol=sample('correctReading');path.reduce((o,k)=>o[k],symbol)[Symbol('extra')]=1;reject(symbol);
  const hidden=sample('correctReading');Object.defineProperty(path.reduce((o,k)=>o[k],hidden),'hidden',{value:1});reject(hidden);
  const proto=sample('correctReading');Object.setPrototypeOf(path.reduce((o,k)=>o[k],proto),{fake:1});reject(proto);
 }
 for(const value of [null,[],new Date(),'json'])reject(value);
 const sparse=[];sparse[3]=sample('completeReading');reject(sparse);
});
test('raw preserves empty/wrong/trailing decimal/control/scalar Unicode with UTF8 limits',()=>{
 for(const raw of ['', '-', '25.', 'not-a-number', 'e\u0301', '\u0000', '😀'.repeat(1024), 'a'.repeat(4096)]){
  const v=change('correctReading',x=>{x.command.payload.inputs.weight=raw;x.command.payload.reason=raw;});
  const actual=normalizeFieldProducerEnvelope(v);assert.equal(actual.command.payload.inputs.weight,raw);
  assert.equal(producerBusinessArray(actual.command)[10][3][1],raw);assert.equal(actual.command.payload.reason,raw);
 }
 for(const raw of ['a'.repeat(4097),'😀'.repeat(1024)+'a','\ud800','\udc00',null,1]){
  reject(change('correctReading',v=>v.command.payload.inputs.weight=raw));
 }
 for(const raw of ['界'.repeat(1366),'\ud800',false])reject(change('removeReading',v=>v.command.payload.reason=raw));
});
test('exact four-input replacement, nullable reason/target/pending are never defaults',()=>{
 for(const action of ['correctReading','reopenFieldPartOnNewGoods']){
  for(const key of ['itemId','unitCode','weight','deductionWeight'])reject(change(action,v=>delete v.command.payload.inputs[key]));
  reject(change(action,v=>v.command.payload.inputs.price='100'));
  reject(change(action,v=>v.command.payload.inputs=[]));
 }
 const empty=change('correctReading',v=>{for(const key of Object.keys(v.command.payload.inputs))v.command.payload.inputs[key]='';v.command.payload.reason='';v.command.payload.target=null;v.command.payload.pendingContext=null;});
 assert.deepEqual(normalizeFieldProducerEnvelope(empty),empty);
 for(const key of ['reason','target','pendingContext'])reject(change('correctReading',v=>v.command.payload[key]=undefined));
});
test('positive and zero-allowed N boundaries are exact numbers, minus-zero rejects',()=>{
 for(const key of ['epoch','expectedVersion','fence','clientSeq']){
  const min=key==='clientSeq'?0:1;
  for(const n of [min,Number.MAX_SAFE_INTEGER])assert.equal(normalizeFieldProducerEnvelope(change('completeReading',v=>v.command[key]=n)).command[key],n);
  for(const n of [-0,-1,1.5,Number.MAX_SAFE_INTEGER+1,Infinity,NaN,'1',1n,null])reject(change('completeReading',v=>v.command[key]=n));
  if(min===1)reject(change('completeReading',v=>v.command[key]=0));
 }
 for(const action of ['markFieldPartCompleted','reopenFieldPartOnNewGoods']){
  reject(change(action,v=>v.command.expectedWorkSeq=0));
  assert.equal(normalizeFieldProducerEnvelope(change(action,v=>v.command.expectedWorkSeq=Number.MAX_SAFE_INTEGER)).command.expectedWorkSeq,Number.MAX_SAFE_INTEGER);
 }
});
test('canonical UUID and O128 preserve text without coercion/normalization',()=>{
 for(const opaque of ['a'.repeat(128),'界'.repeat(42)+'ab','e\u0301','a-b']){
  const v=change('completeReading',x=>{x.command.requestId=opaque;x.clientSessionKey=opaque;x.deviceKey=opaque;});
  assert.equal(normalizeFieldProducerEnvelope(v).command.requestId,opaque);
 }
 for(const opaque of ['', 'a'.repeat(129),'界'.repeat(43),'white space',' leading','x\u00a0y','x\u0085y','x\u0000y','\ud800','__proto__','constructor','prototype']){
  reject(change('completeReading',v=>v.command.requestId=opaque));
  reject(change('completeReading',v=>v.clientSessionKey=opaque));
 }
 for(const workId of ['ABCDEFAB-0000-0000-0000-000000000000','1',' '+sample('completeReading').command.workId,1])reject(change('completeReading',v=>v.command.workId=workId));
 reject(change('completeReading',v=>v.command.payload.masterRevision='A'.repeat(64)));
 reject(change('completeReading',v=>v.command.payload.masterRevision='1'.repeat(63)));
});
test('pending7 keys, types and source/version alias are checked for source and target independently',()=>{
 for(const key of Object.keys(pending()))reject(change('correctReading',v=>delete v.command.payload.pendingContext[key]));
 for(const key of ['activeAdoptionId','pendingRevisionId','bindingId'])reject(change('correctReading',v=>v.command.payload.pendingContext[key]='bad'));
 for(const key of ['pendingRawVersion','bindingVersion'])reject(change('correctReading',v=>v.command.payload.pendingContext[key]=0));
 reject(change('correctReading',v=>v.command.payload.pendingContext.baseCoreSlipVersion=-1));
 reject(change('correctReading',v=>v.command.payload.pendingContext.sourceId='another-line'));
 reject(change('correctReading',v=>v.command.payload.pendingContext.pendingRawVersion=8));
 const value=change('correctReading',v=>v.command.payload.target=target(false));
 assert.deepEqual(producerBusinessArray(normalizeFieldProducerEnvelope(value).command)[11],['target-line',8,3,false,['target-line',pending().activeAdoptionId,pending().pendingRevisionId,8,4,pending().bindingId,2]]);
 reject(change('correctReading',v=>{v.command.payload.target=target(false);v.command.payload.target.pendingContext.pendingRawVersion=7;}));
 reject(change('correctReading',v=>{v.command.payload.target=target(false);v.command.payload.target.pendingContext.sourceId='line-1';}));
});
test('target new-line null tuple and existing target versions are exact, not truthy',()=>{
 const v=change('correctReading',x=>x.command.payload.target=target(true));
 assert.deepEqual(producerBusinessArray(normalizeFieldProducerEnvelope(v).command)[11],['target-line',null,null,true,null]);
 for(const key of ['expectedVersion','fence','pendingContext'])reject(change('correctReading',v=>{v.command.payload.target=target(true);v.command.payload.target[key]=key==='pendingContext'?pending():1;}));
 for(const key of ['expectedVersion','fence'])reject(change('correctReading',v=>{v.command.payload.target=target(false);v.command.payload.target[key]=null;}));
 reject(change('correctReading',v=>{v.command.payload.target=target(true);v.command.payload.target.createLine='true';}));
});
test('removeLine requires readingId null, signal forbids all line keys and nonnull pending',()=>{
 reject(change('removeLine',v=>v.command.readingId='r'));
 for(const key of ['lineId','readingId','expectedVersion','fence'])reject(change('markFieldPartCompleted',v=>v.command[key]=null));
 reject(change('markFieldPartCompleted',v=>v.command.payload.pendingContext=pending()));
 reject(change('removeReading',v=>v.command.readingId=null));
});
test('reopen source small only, exact createLine null rule, existing-line pending aliases',()=>{
 for(const source of ['truck','SMALL',null])reject(change('reopenFieldPartOnNewGoods',v=>v.command.payload.source=source));
 reject(change('reopenFieldPartOnNewGoods',v=>v.command.payload.createLine='true'));
 for(const key of ['expectedVersion','fence'])reject(change('reopenFieldPartOnNewGoods',v=>v.command[key]=1));
 reject(change('reopenFieldPartOnNewGoods',v=>v.command.payload.pendingContext=pending()));
 const existing=change('reopenFieldPartOnNewGoods',v=>{v.command.payload.createLine=false;v.command.expectedVersion=7;v.command.fence=3;v.command.payload.pendingContext={...pending(),sourceId:'line-new'};});
 assert.deepEqual(normalizeFieldProducerEnvelope(existing),existing);
 reject(change('reopenFieldPartOnNewGoods',v=>v.command.payload.createLine=false));
});
test('businessArray itself rejects malformed commands and all returned arrays are dense independent values',()=>{
 for(const value of [null,[],{...sample('completeReading').command,actorId:'fake'}])assert.throws(()=>producerBusinessArray(value),/field producer/);
 const input=sample('correctReading'),before=structuredClone(input),out=normalizeFieldProducerEnvelope(input),array=producerBusinessArray(out.command);
 out.command.payload.inputs.weight='changed';array[12][0]='changed';array[10][0][1]='changed';
 assert.deepEqual(input,before);
 for(const v of vectors){const a=producerBusinessArray(v.request.command);assert.deepEqual(Object.keys(a),a.map((_,i)=>String(i)));}
});
test('operation discriminator is never coerced through caller code',()=>{
 const v=sample('completeReading');v.command.type={toString(){assert.fail('caller coercion ran');}};
 reject(v);assert.throws(()=>producerBusinessArray(v.command),/field producer/);
});
test('pending counter zero/min/max boundaries and booleans retain exact semantics',()=>{
 for(const n of [0,Number.MAX_SAFE_INTEGER]){
  const v=change('correctReading',x=>x.command.payload.pendingContext.baseCoreSlipVersion=n);
  assert.equal(normalizeFieldProducerEnvelope(v).command.payload.pendingContext.baseCoreSlipVersion,n);
 }
 for(const n of [1,Number.MAX_SAFE_INTEGER]){
  const v=change('correctReading',x=>{x.command.expectedVersion=n;x.command.payload.pendingContext.pendingRawVersion=n;x.command.payload.pendingContext.bindingVersion=n;});
  assert.equal(normalizeFieldProducerEnvelope(v).command.expectedVersion,n);
 }
 for(const key of ['pendingRawVersion','baseCoreSlipVersion','bindingVersion']){
  for(const n of [-0,-1,1.5,Number.MAX_SAFE_INTEGER+1,'1',NaN])reject(change('correctReading',v=>v.command.payload.pendingContext[key]=n));
 }
});

test('five-measurement optional producer fields preserve raw and sort only present keys',()=>{
 for(const action of ['correctReading','reopenFieldPartOnNewGoods'])for(const extra of [{tareWeight:'5.200'},{dustRate:'50.'},{tareWeight:'',dustRate:'bad'}]){
  const v=sample(action);Object.assign(v.command.payload.inputs,extra);const before=structuredClone(v);
  assert.deepEqual(normalizeFieldProducerEnvelope(v),before);
  const arrays=producerBusinessArray(v.command).filter(Array.isArray),input=arrays.find(a=>a.some(x=>Array.isArray(x)&&x[0]==='weight'));
  assert.deepEqual(input,Object.keys(v.command.payload.inputs).sort().map(k=>[k,v.command.payload.inputs[k]]));
 }
 for(const extra of [{garbageRate:'5'},{dustRate:5},{tareWeight:null}])reject(change('correctReading',v=>Object.assign(v.command.payload.inputs,extra)));
});
