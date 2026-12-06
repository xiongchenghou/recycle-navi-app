import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { producerCanonicalInput, fieldProducerDigestBytes } from './fieldProducerDigestBytes.mjs';
const vectorBytes=readFileSync(new URL('../docs/acceptance/fixtures/field-producer-vectors-v1.json', import.meta.url));
const vectors=JSON.parse(vectorBytes).vectors;
const sample=action=>structuredClone(vectors.find(v=>v.action===action).request);
const identity=()=>({principalKind:'FIELD_TERMINAL',principalId:'00000000-0000-4000-8000-000000000001',boundDeviceKey:'fd_00000000-0000-4000-8000-000000000011'});
const hex=(v,s=identity())=>Buffer.from(fieldProducerDigestBytes(v,s)).toString('hex');
test('consume fixed six oracle asset unchanged',()=>{
 assert.equal(createHash('sha256').update(vectorBytes).digest('hex'),'44f4a2c79cf858d797a5f81420325a690625553c0c50c4d0e5bfa81950ca792c');
 assert.equal(vectors.length,6);
});
for(const v of vectors)test(`${v.action} exact frozen canonicalInput/hex/length/SHA256`,()=>{
 const bytes=fieldProducerDigestBytes(v.request,identity());
 assert.equal(bytes instanceof Uint8Array,true);
 assert.deepEqual(producerCanonicalInput(v.request,identity()),v.canonicalInput);
 assert.equal(Buffer.from(bytes).toString('hex'),v.hex);assert.equal(bytes.length,v.byteLength);
 assert.equal(createHash('sha256').update(bytes).digest('hex'),v.sha256);
});
test('raw scalar UTF8 byte lengths, nonASCII/NUL/trailing decimal are unnormalized',()=>{
 for(const [raw,frame] of [['界','0400000003e7958c'],['😀','0400000004f09f9880'],['\u0000','040000000100'],['25.','040000000332352e'],['e\u0301','040000000365cc81'],['','0400000000']]){
  const v=sample('correctReading');v.command.payload.inputs.weight=raw;
  assert.equal(hex(v).includes(frame),true);
  assert.equal(producerCanonicalInput(v,identity())[6][10][3][1],raw);
 }
 const a=sample('correctReading'),b=sample('correctReading');a.command.payload.inputs.weight='é';b.command.payload.inputs.weight='e\u0301';assert.notEqual(hex(a),hex(b));
});
test('literal false/true/null frames and MAXSAFE unsigned big endian N',()=>{
 const c=sample('correctReading');c.command.payload.target={lineId:'x',expectedVersion:8,fence:3,createLine:false,pendingContext:null};
 assert.equal(hex(c).includes('05000000050400000001780300000000000000080300000000000000030100'),true);
 const r=sample('reopenFieldPartOnNewGoods');assert.equal(hex(r).includes('020400000040'),true);
 r.command.clientSeq=Number.MAX_SAFE_INTEGER;assert.equal(hex(r).includes('03001fffffffffffff'),true);
 r.command.clientSeq=0;assert.equal(hex(r).includes('030000000000000000'),true);
 assert.deepEqual(producerCanonicalInput(sample('completeReading'),identity())[6].at(-1),null);
});
test('requestId/clientSessionKey excluded while principal/device/clientSeq affect bytes',()=>{
 const a=sample('completeReading'),b=structuredClone(a);b.command.requestId='other-key';b.clientSessionKey='other-session';
 assert.equal(hex(a),hex(b));
 const principal={...identity(),principalId:'00000000-0000-4000-8000-000000000009'};assert.notEqual(hex(a),hex(a,principal));
 const bound={...identity(),boundDeviceKey:'fd_00000000-0000-4000-8000-000000000019'};b.deviceKey=bound.boundDeviceKey;assert.notEqual(hex(a),hex(b,bound));
 b.deviceKey=a.deviceKey;b.command.clientSeq++;assert.notEqual(hex(a),hex(b));
});
test('object key order never changes frame including input pairs and pending7',()=>{
 const reverse=value=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).reverse().map(([k,v])=>[k,reverse(v)])):value;
 for(const v of vectors)assert.equal(hex(v.request),hex(reverse(v.request),reverse(identity())));
});
test('bound device mismatch rejected; STAFF/Long/coercion/caller identities never inferred',()=>{
 for(const scope of [null,[],{}, {...identity(),principalKind:'STAFF'},{...identity(),principalKind:'OCR'},
  {...identity(),principalId:1},{...identity(),principalId:'9007199254740993'},
  {...identity(),principalId:'ABCDEFAB-0000-4000-8000-000000000001'},
  {...identity(),principalId:{toString(){assert.fail('caller coercion ran');}}},
  {...identity(),boundDeviceKey:'different-device'}, {...identity(),operatorId:'fake'}]){
  assert.throws(()=>fieldProducerDigestBytes(sample('completeReading'),scope),/field producer digest/);
 }
});
test('scope accessor/symbol/nondata/prototype shapes reject without caller getters',()=>{
 const getter=identity();Object.defineProperty(getter,'principalId',{enumerable:true,get(){assert.fail('getter ran');}});
 assert.throws(()=>fieldProducerDigestBytes(sample('completeReading'),getter),/field producer digest/);
 const symbol={...identity(),[Symbol('extra')]:1};assert.throws(()=>fieldProducerDigestBytes(sample('completeReading'),symbol));
 const hidden=identity();Object.defineProperty(hidden,'hidden',{value:1});assert.throws(()=>fieldProducerDigestBytes(sample('completeReading'),hidden));
 const inherited=Object.create(identity());assert.throws(()=>fieldProducerDigestBytes(sample('completeReading'),inherited));
});
test('malformed business values stay rejected by existing command boundary',()=>{
 for(const n of [-0,-1,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,'1']){
  const v=sample('completeReading');v.command.clientSeq=n;assert.throws(()=>fieldProducerDigestBytes(v,identity()));
 }
 const malformed=sample('correctReading');malformed.command.payload.inputs.weight='\ud800';assert.throws(()=>fieldProducerDigestBytes(malformed,identity()));
});
test('returned canonical arrays/bytes do not alias inputs or later outputs',()=>{
 const v=sample('correctReading'),s=identity(),before=structuredClone(v),beforeScope=structuredClone(s);
 const input=producerCanonicalInput(v,s),bytes=fieldProducerDigestBytes(v,s),expected=hex(v,s);
 input[6][10][0][1]='mutated';input[3]='mutated';bytes.fill(255);
 assert.deepEqual(v,before);assert.deepEqual(s,beforeScope);assert.equal(hex(v,s),expected);
 const fresh=fieldProducerDigestBytes(v,s);assert.notStrictEqual(fresh,bytes);assert.notStrictEqual(fresh.buffer,bytes.buffer);
});
