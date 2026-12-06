import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,webcrypto} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {fieldKernelDigest,fieldProducerDigest} from './fieldWriteDigest.mjs';
const p='00000000-0000-4000-8000-000000000001',w='00000000-0000-4000-8000-000000000002';
const scope=()=>({principalKind:'FIELD_TERMINAL',principalId:p,boundDeviceKey:'d'});
const context={wireVersion:'sw-wire/1',deviceKey:'d',clientSessionKey:'s'};
const base={requestId:'q',workId:w,epoch:0,lineId:'l',readingId:'r',expectedVersion:0,fence:0,clientSeq:Number.MAX_SAFE_INTEGER,type:'inputChanged',payload:{field:'weight',value:'25.\u0000界'}};
const fixtures=[
['createWork',{...context,requestId:'q',plate:{number:'0',region:null,class:'1',kana:null},vehicleHint:''},['0',null,'1',null,''],'0500000007040000000a637265617465576f726b040000000973772d776972652f31040000000b73772d6469676573742f32040000000e4649454c445f5445524d494e414c040000002430303030303030302d303030302d343030302d383030302d303030303030303030303031040000000164050000000504000000013000040000000131000400000000'],
['line',{...context,command:base},[w,0,'l','r',0,0,Number.MAX_SAFE_INTEGER,'inputChanged','weight','25.\u0000界'],'0500000007040000000c696e7075744368616e676564040000000973772d776972652f31040000000b73772d6469676573742f32040000000e4649454c445f5445524d494e414c040000002430303030303030302d303030302d343030302d383030302d303030303030303030303031040000000164050000000a040000002430303030303030302d303030302d343030302d383030302d30303030303030303030303203000000000000000004000000016c04000000017203000000000000000003000000000000000003001fffffffffffff040000000c696e7075744368616e6765640400000006776569676874040000000732352e00e7958c'],
['line',{...context,command:{...base,expectedVersion:null,fence:null,clientSeq:0,type:'appendReading',payload:{inputs:{weight:'bad',itemId:''},source:'truck',createLine:true}}},[w,0,'l','r',null,null,0,'appendReading','truck',true,[['itemId',''],['weight','bad']]],'0500000007040000000d617070656e6452656164696e67040000000973772d776972652f31040000000b73772d6469676573742f32040000000e4649454c445f5445524d494e414c040000002430303030303030302d303030302d343030302d383030302d303030303030303030303031040000000164050000000b040000002430303030303030302d303030302d343030302d383030302d30303030303030303030303203000000000000000004000000016c0400000001720000030000000000000000040000000d617070656e6452656164696e670400000005747275636b020500000002050000000204000000066974656d49640400000000050000000204000000067765696768740400000003626164'],
['lease',{...context,requestId:'q',workId:w,epoch:0,lineId:'l',expectedVersion:0,fence:0,clientSeq:0,action:'takeover'},[w,0,'l',0,0,0,'takeover'],'050000000704000000056c65617365040000000973772d776972652f31040000000b73772d6469676573742f32040000000e4649454c445f5445524d494e414c040000002430303030303030302d303030302d343030302d383030302d3030303030303030303030310400000001640500000007040000002430303030303030302d303030302d343030302d383030302d30303030303030303030303203000000000000000004000000016c030000000000000000030000000000000000030000000000000000040000000874616b656f766572']
];
const expected=hex=>createHash('sha256').update(Buffer.from(hex,'hex')).digest('hex');
const provider={subtle:webcrypto.subtle};
for(const [kind,request,,hex] of fixtures)test('WebCrypto kernel '+(kind==='line'?request.command.type:kind),async()=>{
 const digest=await fieldKernelDigest(kind,request,scope(),provider);
 assert.equal(digest,expected(hex));assert.match(digest,/^[0-9a-f]{64}$/);
});
const asset=readFileSync(new URL('../docs/acceptance/fixtures/field-producer-vectors-v1.json', import.meta.url));
assert.equal(createHash('sha256').update(asset).digest('hex'),'44f4a2c79cf858d797a5f81420325a690625553c0c50c4d0e5bfa81950ca792c');
const vectors=JSON.parse(asset).vectors;
const producerScope=()=>({principalKind:'FIELD_TERMINAL',principalId:p,boundDeviceKey:'fd_00000000-0000-4000-8000-000000000011'});
for(const action of ['completeReading','correctReading'])test('WebCrypto producer '+action,async()=>{
 const vector=vectors.find(v=>v.action===action);
 const digest=await fieldProducerDigest(vector.request,producerScope(),provider);
 assert.equal(digest,expected(vector.hex));assert.match(digest,/^[0-9a-f]{64}$/);
});
test('both calls capture independent bytes before pending await/caller mutation',async()=>{
 for(const mode of ['kernel','producer']){
  const request=structuredClone(mode==='kernel'?fixtures[1][1]:vectors.find(v=>v.action==='correctReading').request);
  const principal=mode==='kernel'?scope():producerScope(),hex=mode==='kernel'?fixtures[1][3]:vectors.find(v=>v.action==='correctReading').hex;
  let resolve,calls=0;
  const subtle={digest(algorithm,bytes){calls++;assert.equal(algorithm,'SHA-256');assert.ok(bytes instanceof Uint8Array);
   assert.equal(Buffer.from(bytes).toString('hex'),hex);
   return new Promise(done=>{resolve=()=>done(webcrypto.subtle.digest(algorithm,bytes));});
  }};
  const pending=mode==='kernel'?fieldKernelDigest('line',request,principal,{subtle}):fieldProducerDigest(request,principal,{subtle});
  assert.equal(calls,1);
  if(mode==='kernel')request.command.payload.value='caller mutated';else request.command.payload.inputs.weight='caller mutated';
  request.deviceKey='changed';principal.principalId=w;
  resolve();assert.equal(await pending,expected(hex));assert.equal(calls,1);
 }
});
test('missing/rejecting provider fails once without retry or fallback',async()=>{
 for(const subtle of [null,{}, {digest:1}])await assert.rejects(fieldKernelDigest('line',fixtures[1][1],scope(),{subtle}));
 let calls=0;const error=Error('injected provider rejection');
 const subtle={digest(){calls++;return Promise.reject(error);}};
 await assert.rejects(fieldProducerDigest(vectors[0].request,producerScope(),{subtle}),e=>e===error);assert.equal(calls,1);
});
test('non32byte/nonArrayBuffer results rejected for both wrappers',async()=>{
 for(const result of [null,undefined,'hash',new Uint8Array(32),new ArrayBuffer(0),new ArrayBuffer(31),new ArrayBuffer(33),{byteLength:32}]){
  let calls=0;const subtle={digest(){calls++;return Promise.resolve(result);}};
  await assert.rejects(fieldKernelDigest('line',fixtures[1][1],scope(),{subtle}));
  await assert.rejects(fieldProducerDigest(vectors[0].request,producerScope(),{subtle}));assert.equal(calls,2);
 }
});
test('invalid source/scope rejected before invoking provider',async()=>{
 let calls=0;const subtle={digest(){calls++;return new ArrayBuffer(32);}};
 await assert.rejects(fieldKernelDigest('line',fixtures[1][1],{...scope(),principalKind:'STAFF'},{subtle}));
 await assert.rejects(fieldProducerDigest({...vectors[0].request,deviceKey:'other'},producerScope(),{subtle}));assert.equal(calls,0);
});
