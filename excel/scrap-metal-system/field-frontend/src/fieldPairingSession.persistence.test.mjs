import test from 'node:test';
import assert from 'node:assert/strict';
import {createFieldPairingSession} from './fieldPairingSession.mjs';
import {openFieldQualificationStore} from './fieldQualificationStore.mjs';
import {makeIdbDouble} from './test-support/fieldIdbDouble.mjs';
import {acquireFieldRecoveryLifetime} from './fieldRecoveryLifetime.mjs';

const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const original=()=>({wireVersion:'field-join/1',terminalId:id(1),deviceKey:`fd_${id(2)}`,terminalLabel:'',
 credential:`field1.${'A'.repeat(43)}`,qualification:{wireVersion:'field-qualification/1',principalKind:'FIELD_TERMINAL',
 principalId:id(1),deviceKey:`fd_${id(2)}`,qualificationId:id(3),shiftId:id(4),purpose:'FIELD',mode:'TEST',
 credentialRevision:1,terminalState:'ACTIVE',shiftState:'OPEN',expiresAtMs:null}});
const client=()=>({prepare(){},send(){},queryOutcome(){},readSnapshotV2(){}});
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
async function harness(t,idb=makeIdbDouble(),changes={}){
 const store=await openFieldQualificationStore({apiBaseUrl:'https://example.test/api',indexedDB:idb});
 t.after(()=>store.close());const calls={join:0,qualification:[],leave:[],factory:[],keys:0};
 const ports={join:async()=>{calls.join++;return original();},qualification:async r=>{
  calls.qualification.push(structuredClone(r));return r.qualification;},leave:async r=>{calls.leave.push(structuredClone(r));},...changes};
 const session=createFieldPairingSession({ports,qualificationStore:store,
  allocateClientSessionKey:()=>{calls.keys++;return 'original-private-key';},
  createWorkClient:(r,context)=>{calls.factory.push({r,context});return client();}});
 return {store,idb,calls,session,ports};
}
async function seed(store,phase='active'){
 const pending=await store.beginPairing({clientSessionKey:'original-private-key'});
 if(phase==='pairing-unknown')return pending;
 const issued=await store.rememberIssued({expectedRevision:pending.revision,receipt:original()});
 if(phase==='issued-unverified')return issued;
 const active=await store.activate({expectedRevision:issued.revision});
 if(phase==='active')return active;
 const leaving=await store.markLeaving({expectedRevision:active.revision});
 return phase==='leaving'?leaving:store.revoke({expectedRevision:leaving.revision});
}
test('join starts only after durable unknown marker; factory follows durable verification',async t=>{
 const h=await harness(t);h.idb.setHold(true);
 const pairing=h.session.pair('123456');for(let i=0;i<12;i++)await tick();
 assert.equal(h.calls.join,0);assert.equal(h.calls.factory.length,0);
 h.idb.setHold(false);h.idb.transactions.at(-1).release();await pairing;
 assert.equal(h.calls.join,1);assert.equal((await h.store.read()).phase,'active');
 assert.equal(h.calls.factory[0].context.clientSessionKey,'original-private-key');
 assert.deepEqual(Object.keys(h.session.getSnapshot()).sort(),['error','revision','status']);
 assert.equal(JSON.stringify(h.session.getSnapshot()).includes('field1.'),false);
});
test('reopened original qualification is verified without join, key allocation or rebasing',async t=>{
 const first=await harness(t);await first.session.pair('123456');first.store.close();
 const h=await harness(t,first.idb);await h.session.restore();
 assert.equal(h.calls.join,0);assert.equal(h.calls.keys,0);
 assert.deepEqual(h.calls.qualification,[original()]);
 assert.equal(h.calls.factory[0].context.clientSessionKey,'original-private-key');
 assert.deepEqual(h.calls.factory[0].r,original());
 assert.equal(h.session.getSnapshot().status,'paired');
 await h.session.restore();assert.equal(h.calls.factory.length,1);
});
test('issued-unverified recovery actually verifies and commits activation before client creation',async t=>{
 const h=await harness(t);await seed(h.store,'issued-unverified');await h.session.restore();
 assert.equal(h.calls.qualification.length,1);assert.equal(h.calls.join,0);
 assert.equal((await h.store.read()).phase,'active');assert.equal(h.calls.factory.length,1);
});
test('qualification mismatch on restore preserves original for exit, no writer or replacement join',async t=>{
 const h=await harness(t,makeIdbDouble(),{qualification:async()=>({...original().qualification,qualificationId:id(9)})});
 await seed(h.store);await assert.rejects(h.session.restore(),{code:'FIELD_QUALIFICATION_FAILED'});
 assert.throws(()=>h.session.getWorkClient());await assert.rejects(h.session.pair('654321'));
 assert.equal(h.calls.join,0);assert.equal(h.calls.keys,0);
 assert.equal((await h.store.read()).receipt.qualification.qualificationId,id(3));
 await h.session.leave();assert.deepEqual(h.calls.leave,[original()]);
});
test('unknown join remains quarantined across restart instead of silently pairing another terminal',async t=>{
 const first=await harness(t,makeIdbDouble(),{join:async()=>{throw Error('lost response');}});
 await assert.rejects(first.session.pair('123456'));assert.equal((await first.store.read()).phase,'pairing-unknown');
 const h=await harness(t,first.idb);await assert.rejects(h.session.restore());
 await assert.rejects(h.session.pair('654321'));assert.equal(h.calls.join,0);assert.equal(h.calls.keys,0);
 assert.throws(()=>h.session.getWorkClient());
});
for(const phase of ['active','issued-unverified'])test(`stored ${phase} is never overwritten by pair before restore`,async t=>{
 const h=await harness(t);await seed(h.store,phase);await assert.rejects(h.session.pair('123456'));
 assert.equal(h.calls.join,0);assert.equal(h.calls.keys,0);assert.equal((await h.store.read()).phase,phase);
});
test('pair persistence failure invokes no join; known receipt save failure retains original exit',async t=>{
 const h=await harness(t);h.idb.setFault('transaction');await assert.rejects(h.session.pair('123456'));
 assert.equal(h.calls.join,0);
 h.ports.join=async()=>{h.calls.join++;h.idb.setFault('quota');return original();};
 await assert.rejects(h.session.pair('123456'));assert.equal(h.calls.factory.length,0);
 assert.equal((await h.store.read()).phase,'pairing-unknown');
 await h.session.leave();assert.deepEqual(h.calls.leave,[original()]);assert.equal((await h.store.read()).phase,'revoked');
});
test('activation failure cannot publish paired or lose the issued receipt',async t=>{
 const h=await harness(t);h.ports.qualification=async r=>{h.idb.setFault('quota');return r.qualification;};
 await assert.rejects(h.session.pair('123456'));assert.equal(h.calls.factory.length,0);
 assert.equal((await h.store.read()).phase,'issued-unverified');assert.throws(()=>h.session.getWorkClient());
});
test('issued receipt is durable before qualification request and client waits for activation commit',async t=>{
 const h=await harness(t);let phaseAtQualification;
 h.ports.qualification=async r=>{
  phaseAtQualification=(await h.store.read()).phase;h.idb.setHold(true);return r.qualification;
 };
 const pairing=h.session.pair('123456');for(let i=0;i<30;i++)await tick();
 assert.equal(phaseAtQualification,'issued-unverified');assert.equal(h.calls.factory.length,0);
 assert.equal(h.session.getSnapshot().status,'pending');
 h.idb.setHold(false);h.idb.transactions.at(-1).release();await pairing;
 assert.equal(h.calls.factory.length,1);assert.equal((await h.store.read()).phase,'active');
});
test('leave marker failure sends no exit and retains private original for explicit retry',async t=>{
 const h=await harness(t);await h.session.pair('123456');h.idb.setFault('quota');
 await assert.rejects(h.session.leave());assert.equal(h.calls.leave.length,0);
 assert.equal((await h.store.read()).phase,'active');assert.throws(()=>h.session.getWorkClient());
 await h.session.leave();assert.deepEqual(h.calls.leave,[original()]);
});
test('corrupt private mode fails restore without qualification, join or writer',async t=>{
 const h=await harness(t);await seed(h.store);
 const rows=h.idb.stores.get('qualification'),key=[...rows.keys()][0],bad=structuredClone(rows.get(key));
 bad.binding.mode='LIVE';rows.set(key,bad);
 await assert.rejects(h.session.restore());await assert.rejects(h.session.pair('123456'));
 assert.equal(h.calls.join,0);assert.equal(h.calls.qualification.length,0);assert.equal(h.calls.factory.length,0);
 assert.deepEqual(rows.get(key),bad);
});
test('unknown leave survives restart and can retry only original leave, never business or auto POST',async t=>{
 const first=await harness(t,makeIdbDouble(),{leave:async()=>{throw Error('lost exit');}});
 await first.session.pair('123456');await assert.rejects(first.session.leave());
 assert.equal((await first.store.read()).phase,'leaving');
 const h=await harness(t,first.idb);await assert.rejects(h.session.restore(),{code:'FIELD_LEAVE_FAILED'});
 assert.equal(h.calls.qualification.length,0);assert.equal(h.calls.leave.length,0);assert.equal(h.calls.factory.length,0);
 await assert.rejects(h.session.pair('654321'));await h.session.leave();
 assert.deepEqual(h.calls.leave,[original()]);assert.equal((await h.store.read()).phase,'revoked');
});
test('leave must commit leaving before request and confirmed tombstone before permitting new pair',async t=>{
 const h=await harness(t);await h.session.pair('123456');h.idb.setHold(true);
 const leaving=h.session.leave();for(let i=0;i<12;i++)await tick();assert.equal(h.calls.leave.length,0);
 assert.throws(()=>h.session.getWorkClient());await assert.rejects(h.session.pair('654321'));
 h.idb.setHold(false);h.idb.transactions.at(-1).release();await leaving;
 assert.equal((await h.store.read()).phase,'revoked');await h.session.pair('654321');assert.equal(h.calls.join,2);
});
test('failed post-exit tombstone does not pretend logout completed or permit a new terminal',async t=>{
 const h=await harness(t);await h.session.pair('123456');
 h.ports.leave=async r=>{h.calls.leave.push(structuredClone(r));h.idb.setFault('quota');};
 await assert.rejects(h.session.leave());assert.equal((await h.store.read()).phase,'leaving');
 await assert.rejects(h.session.pair('654321'));assert.throws(()=>h.session.getWorkClient());
 h.ports.leave=async r=>{h.calls.leave.push(structuredClone(r));};await h.session.leave();
 assert.deepEqual(h.calls.leave,[original(),original()]);assert.equal((await h.store.read()).phase,'revoked');
});
test('late restored verification after invalidate cannot resurrect client or modify original tuple',async t=>{
 const gate=deferred(),h=await harness(t,makeIdbDouble(),{qualification:()=>gate.promise});
 await seed(h.store);const restoring=h.session.restore();for(let i=0;i<8;i++)await tick();
 h.session.invalidate();gate.resolve(original().qualification);
 await assert.rejects(restoring,{code:'FIELD_OPERATION_SUPERSEDED'});
 assert.equal(h.calls.factory.length,0);assert.equal(h.session.getSnapshot().status,'idle');
 assert.equal((await h.store.read()).clientSessionKey,'original-private-key');
});
test('restore shares a flight and blocks pairing while original verification is pending',async t=>{
 const gate=deferred(),h=await harness(t,makeIdbDouble(),{qualification:()=>gate.promise});await seed(h.store);
 const first=h.session.restore();assert.strictEqual(h.session.restore(),first);
 await assert.rejects(h.session.pair('654321'));gate.resolve(original().qualification);await first;
 assert.equal(h.calls.join,0);assert.equal(h.calls.factory.length,1);
});
test('empty or revoked private store restores idle without issuing any requests',async t=>{
 const h=await harness(t);await h.session.restore();assert.equal(h.session.getSnapshot().status,'idle');
 await seed(h.store,'revoked');await h.session.restore();
 assert.equal(h.calls.join,0);assert.equal(h.calls.qualification.length,0);assert.equal(h.calls.factory.length,0);
});
test('persistent asynchronous factory remains private and invalidate aborts its lifetime before late completion',async t=>{
 const h=await harness(t),gate=deferred();let context;
 const session=createFieldPairingSession({ports:h.ports,qualificationStore:h.store,
  allocateClientSessionKey:()=> 'original-private-key',
  createWorkClient:async(_,privateContext)=>{context=privateContext;await gate.promise;return client();}});
 const pairing=session.pair('123456');pairing.catch(()=>{});for(let i=0;i<20;i++)await tick();
 assert.equal(session.getSnapshot().status,'pending');assert.throws(()=>session.getWorkClient());
 assert.equal(context.signal.aborted,false);session.invalidate();assert.equal(context.signal.aborted,true);
 gate.resolve();await assert.rejects(pairing,{code:'FIELD_OPERATION_SUPERSEDED'});
 assert.equal(session.getSnapshot().status,'idle');assert.throws(()=>session.getWorkClient());
});
test('actual held recovery owner is aborted at leave publication, not after the HTTP result',async t=>{
 const h=await harness(t),gate=deferred();let lifetime;
 const locks={request:async(name,options,callback)=>callback({name,mode:options.mode})};
 h.ports.leave=()=>gate.promise;
 const session=createFieldPairingSession({ports:h.ports,qualificationStore:h.store,
  allocateClientSessionKey:()=> 'original-private-key',
  createWorkClient:async(_,context)=>{
   lifetime=await acquireFieldRecoveryLifetime({binding:context.binding,locks,signal:context.signal});return client();
  }});
 await session.pair('123456');lifetime.owner.assertActive();const leaving=session.leave();
 assert.throws(()=>lifetime.owner.assertActive(),{code:'FIELD_RECOVERY_OWNER_LOST'});
 assert.throws(()=>session.getWorkClient());gate.resolve();await leaving;await lifetime.closed;
});
test('persistent factory failure releases its actual lock and original restore can acquire it again without join',async t=>{
 const h=await harness(t);let held=false,attempts=0,oldOwner,currentOwner;
 const locks={request:async(name,options,callback)=>{
  if(held)return callback(null);held=true;
  try{return await callback({name,mode:options.mode});}finally{held=false;}
 }};
 const session=createFieldPairingSession({ports:h.ports,qualificationStore:h.store,
  allocateClientSessionKey:()=> 'original-private-key',
  createWorkClient:async(_,context)=>{
   const lifetime=await acquireFieldRecoveryLifetime({binding:context.binding,locks,signal:context.signal});
   assert.equal(lifetime.status,'owned');
   if(++attempts===1){oldOwner=lifetime.owner;throw Error('private construction failure');}
   currentOwner=lifetime.owner;return client();
  }});
 await assert.rejects(session.pair('123456'),{code:'FIELD_QUALIFICATION_FAILED'});
 assert.throws(()=>oldOwner.assertActive(),{code:'FIELD_RECOVERY_OWNER_LOST'});
 for(let i=0;i<4;i++)await tick();await session.restore();currentOwner.assertActive();
 assert.equal(h.calls.join,1);assert.equal(session.getSnapshot().status,'paired');session.invalidate();
 assert.throws(()=>currentOwner.assertActive(),{code:'FIELD_RECOVERY_OWNER_LOST'});
});
