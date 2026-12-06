import test from 'node:test';
import assert from 'node:assert/strict';
import {createFieldKernelClient} from './fieldKernelClient.mjs';

const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const receipt=()=>({wireVersion:'field-join/1',terminalId:id(1),deviceKey:`fd_${id(2)}`,terminalLabel:'',
 credential:`field1.${'A'.repeat(43)}`,qualification:{wireVersion:'field-qualification/1',principalKind:'FIELD_TERMINAL',
 principalId:id(1),deviceKey:`fd_${id(2)}`,qualificationId:id(3),shiftId:id(4),purpose:'FIELD',mode:'TEST',
 credentialRevision:1,terminalState:'ACTIVE',shiftState:'OPEN',expiresAtMs:null}});
const command=()=>({requestId:'original-1',plate:{number:'0',region:null,class:null,kana:null},vehicleHint:null});
function setup(options={}){
 const wire=[];
 const client=createFieldKernelClient({baseUrl:'https://example.test',session:receipt(),clientSessionKey:'session-1',
  fetchImpl:async(_,init)=>{wire.push(JSON.parse(init.body));throw Error('simulated lost ACK');},...options});
 return {client,wire};
}
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};

// Removing the persistence await must let the wire write overtake this barrier.
test('dispatch waits for durable original commitment, then sends exactly the captured request',async()=>{
 const gate=deferred();let captured;
 const h=setup({persistBeforeDispatch:async prepared=>{captured=prepared;await gate.promise;}});
 const original=await h.client.prepare('createWork',command());
 const sending=h.client.send(original).catch(error=>error);await Promise.resolve();
 const before=h.wire.length;
 gate.resolve();const result=await sending;
 assert.equal(before,0,'no write before durable commitment');
 assert.strictEqual(captured,original);assert.equal(captured.requestId,'original-1');
 assert.equal(result.code,'FIELD_REQUEST_UNKNOWN');
 assert.equal(h.wire.length,1);assert.equal(h.wire[0].requestId,'original-1');
});

for(const name of ['quota','transaction abort','owner lost'])test(`${name} during persistence never dispatches a business request`,async()=>{
 const h=setup({persistBeforeDispatch:async()=>{throw Error(name);}});
 const original=await h.client.prepare('createWork',command());
 await assert.rejects(h.client.send(original),{code:'FIELD_PERSISTENCE_UNAVAILABLE'});
 assert.equal(h.wire.length,0);
});

test('qualification becoming invalid while original is being stored blocks the later dispatch',async()=>{
 const gate=deferred();let active=true;
 const h=setup({canDispatch:()=>active,persistBeforeDispatch:()=>gate.promise});
 const original=await h.client.prepare('createWork',command());
 const sending=h.client.send(original);await Promise.resolve();active=false;gate.resolve();
 await assert.rejects(sending,{code:'FIELD_WRITE_UNAVAILABLE'});assert.equal(h.wire.length,0);
});

test('already invalid qualification blocks persistence and writes before consuming an original',async()=>{
 let saves=0;const h=setup({canDispatch:()=>false,persistBeforeDispatch:async()=>{saves++;}});
 const original=await h.client.prepare('createWork',command());
 await assert.rejects(h.client.send(original),{code:'FIELD_WRITE_UNAVAILABLE'});
 assert.equal(saves,0);assert.equal(h.wire.length,0);
});

test('original outcome lookup is not blocked by a broken write journal and never invokes its callback',async()=>{
 let saves=0;const h=setup({canDispatch:()=>false,persistBeforeDispatch:async()=>{saves++;throw Error('broken');}});
 const original=await h.client.prepare('createWork',command());
 await assert.rejects(h.client.queryOutcome(original));
 assert.equal(saves,0);assert.equal(h.wire.length,1);assert.equal(h.wire[0].requestKind,'createWork');
 assert.equal(h.wire[0].requestId,'original-1');assert.equal(h.wire[0].workId,null);
});

test('copied or foreign prepared metadata cannot reach the persistence callback',async()=>{
 let saves=0;const h=setup({persistBeforeDispatch:async()=>{saves++;}});
 const original=await h.client.prepare('createWork',command());
 await assert.rejects(h.client.send(structuredClone(original)));
 assert.equal(saves,0);assert.equal(h.wire.length,0);
});

test('query-only preparation cannot dispatch or persist even in the original qualified client',async()=>{
 let saves=0;const h=setup({persistBeforeDispatch:async()=>{saves++;}});
 const original=await h.client.prepare('createWork',command(),{queryOnly:true});
 await assert.rejects(h.client.send(original),{code:'FIELD_RECOVERY_QUERY_ONLY'});
 assert.equal(saves,0);assert.equal(h.wire.length,0);
 await assert.rejects(h.client.queryOutcome(original),{code:'FIELD_REQUEST_UNKNOWN'});
 assert.equal(h.wire.length,1);assert.equal(h.wire[0].requestId,'original-1');
});

test('malformed preparation modes cannot be interpreted as a fresh write',async()=>{
 const h=setup();let getters=0;
 const accessor={};Object.defineProperty(accessor,'queryOnly',{enumerable:true,get(){getters++;return true;}});
 for(const mode of [null,{queryOnly:false},{queryOnly:'true'},{queryOnly:true,send:true},accessor])
  await assert.rejects(h.client.prepare('createWork',command(),mode));
 assert.equal(getters,0);assert.equal(h.wire.length,0);
});
