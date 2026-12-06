import test from 'node:test';
import assert from 'node:assert/strict';
import { withFieldRecoveryOwner } from './fieldRecoveryOwner.mjs';

const binding = Object.freeze({apiBaseUrl:'http://127.0.0.1:8117/api',mode:'TEST',
  principalKind:'FIELD_TERMINAL',principalId:'terminal-1',deviceKey:'device-1',
  qualificationId:'qualification-1',shiftId:'shift-1'});
// Node has no Web Locks. This double models the native callback lifetime,
// exclusive ownership and nonblocking denial; application effects stay real.
function locks(){
  const held=new Set();
  return {request:async(name,options,callback)=>{
    assert.equal(options.mode,'exclusive');assert.equal(options.ifAvailable,true);
    if(held.has(name))return callback(null);
    held.add(name);
    try{return await callback({name,mode:'exclusive'});}finally{held.delete(name);}
  }};
}
function pending(){let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};}

test('unavailable Web Locks never enters the write operation',async()=>{
  let writes=0;
  await assert.rejects(withFieldRecoveryOwner({binding,locks:null},()=>{writes++;}),
    {code:'FIELD_RECOVERY_OWNER_UNAVAILABLE'});
  assert.equal(writes,0);
});

test('a duplicate tab cannot write while the original owner is active',async t=>{
  const native=locks(),entered=pending(),release=pending();let writes=0;
  t.after(()=>release.resolve());
  const first=withFieldRecoveryOwner({binding,locks:native},async owner=>{
    owner.assertActive();writes++;entered.resolve();await release.promise;return 'first';
  });
  await entered.promise;
  assert.deepEqual(await withFieldRecoveryOwner({binding:{...binding},locks:native},()=>{writes++;}),
    {status:'read-only'});
  assert.equal(writes,1);release.resolve();
  assert.deepEqual(await first,{status:'owned',value:'first'});
});

test('a released owner cannot authorize a late callback; the next owner can enter',async()=>{
  const native=locks();let oldOwner,writes=0;
  await withFieldRecoveryOwner({binding,locks:native},owner=>{oldOwner=owner;});
  assert.throws(()=>oldOwner.assertActive(),{code:'FIELD_RECOVERY_OWNER_LOST'});
  await withFieldRecoveryOwner({binding,locks:native},owner=>{owner.assertActive();writes++;});
  assert.equal(writes,1);
});

test('a failed operation releases the lock without granting its old capability',async()=>{
  const native=locks();let oldOwner;
  await assert.rejects(withFieldRecoveryOwner({binding,locks:native},owner=>{
    oldOwner=owner;throw new Error('operation failed');
  }),/operation failed/);
  assert.throws(()=>oldOwner.assertActive(),{code:'FIELD_RECOVERY_OWNER_LOST'});
  assert.deepEqual(await withFieldRecoveryOwner({binding,locks:native},()=>9),{status:'owned',value:9});
});

test('different API, mode or terminal qualifications do not block each other',async t=>{
  const native=locks(),entered=pending(),release=pending();let writes=0;
  t.after(()=>release.resolve());
  const first=withFieldRecoveryOwner({binding,locks:native},async()=>{entered.resolve();await release.promise;});
  await entered.promise;
  for(const change of [{apiBaseUrl:'http://127.0.0.1:8118/api'},{mode:'LIVE'},
    {principalId:'terminal-2',deviceKey:'device-2',qualificationId:'qualification-2'}]){
    assert.deepEqual(await withFieldRecoveryOwner({binding:{...binding,...change},locks:native},()=>++writes),
      {status:'owned',value:writes});
  }
  assert.equal(writes,3);release.resolve();await first;
});

test('binding is captured before asynchronous lock acquisition',async()=>{
  const mutable={...binding},gate=pending();let seen;
  const native={request:async(name,options,callback)=>{
    await gate.promise;return callback({name,mode:options.mode});
  }};
  const result=withFieldRecoveryOwner({binding:mutable,locks:native},owner=>{seen=owner.binding;});
  mutable.principalId='terminal-other';gate.resolve();await result;
  assert.equal(seen.principalId,'terminal-1');assert.ok(Object.isFrozen(seen));
});

test('binding validation rejects secret or spoofed identity before any lock or operation',async()=>{
  for(const invalid of [{...binding,credential:'not-a-real-secret'},
    {...binding,principalKind:'STAFF'},{...binding,mode:'UNKNOWN'},
    {...binding,apiBaseUrl:'http://user:password@localhost/api'},
    {...binding,deviceKey:''},{...binding,shiftId:'bad\nshift'},
    {...binding,clientSessionKey:'cannot-split-the-sequence-owner'}]){
    let calls=0;
    await assert.rejects(withFieldRecoveryOwner({binding:invalid,locks:{request(){calls++;}}},()=>{calls++;}),
      {code:'FIELD_RECOVERY_BINDING_INVALID'});
    assert.equal(calls,0);
  }
});

test('binding accessors are rejected without reading them',async()=>{
  let reads=0;const invalid={...binding};
  Object.defineProperty(invalid,'principalId',{enumerable:true,get(){reads++;return 'terminal-1';}});
  await assert.rejects(withFieldRecoveryOwner({binding:invalid,locks:locks()},()=>{}),
    {code:'FIELD_RECOVERY_BINDING_INVALID'});
  assert.equal(reads,0);
});

test('a returned shared or differently named lock cannot authorize the operation',async()=>{
  for(const make of [name=>({name,mode:'shared'}),()=>({name:'other-lock',mode:'exclusive'})]){
    let writes=0;
    await assert.rejects(withFieldRecoveryOwner({binding,locks:{request:async(name,_,cb)=>cb(make(name))}},()=>{writes++;}),
      {code:'FIELD_RECOVERY_OWNER_UNAVAILABLE'});
    assert.equal(writes,0);
  }
});
