import test from 'node:test';
import assert from 'node:assert/strict';
import { createFieldPairingSession } from './fieldPairingSession.mjs';
const u = n => `00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const receipt = (n=1) => ({wireVersion:'field-join/1',terminalId:u(n),deviceKey:'fd_'+u(n+1),terminalLabel:'',credential:'field1.'+'A'.repeat(43),qualification:{wireVersion:'field-qualification/1',principalKind:'FIELD_TERMINAL',principalId:u(n),deviceKey:'fd_'+u(n+1),qualificationId:u(n+2),shiftId:u(9),purpose:'FIELD',mode:'LIVE',credentialRevision:1,terminalState:'ACTIVE',shiftState:'OPEN',expiresAtMs:null}});
const deferred = () => {let resolve,reject; const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function setup(overrides={}) {const calls={join:0,qualification:0,leave:0};const r=receipt();const ports={join:async()=>{calls.join++;return r;},qualification:async x=>{calls.qualification++;return structuredClone(x.qualification);},leave:async()=>{calls.leave++;},...overrides};return {session:createFieldPairingSession({ports}),calls,r};}
test('pair only becomes paired after matching qualification and duplicates share flight',async()=>{
 const q=deferred(),h=setup({qualification:()=>q.promise}); const p=h.session.pair('123456');
 assert.strictEqual(h.session.pair('123456'),p); await Promise.resolve();assert.equal(h.session.getSnapshot().status,'pending');
 q.resolve(receipt().qualification);assert.deepEqual(await p,{status:'paired'});assert.equal(h.calls.join,1);
 assert.deepEqual(await h.session.pair('123456'),{status:'paired'});assert.equal(h.calls.join,1);
});
test('qualification failure is sanitized and never paired',async()=>{
 const h=setup({qualification:async()=>{throw Error('private token payload');}});
 await assert.rejects(h.session.pair('123456'),e=>e.message==='FIELD_QUALIFICATION_FAILED');
 assert.deepEqual(h.session.getSnapshot(),{status:'error',error:'FIELD_QUALIFICATION_FAILED',revision:0});
 assert.equal(JSON.stringify(h.session.getSnapshot()).includes('private'),false);
 await h.session.leave();assert.equal(h.session.getSnapshot().status,'idle');assert.equal(h.calls.leave,1);
});
test('failed join has no issued receipt and keeps FIELD_PAIRING_FAILED without fake leave',async()=>{
 const h=setup({join:async()=>{throw Error('private join failure');}});
 await assert.rejects(h.session.pair('123456'),e=>e.message==='FIELD_PAIRING_FAILED');
 assert.deepEqual(h.session.getSnapshot(),{status:'error',error:'FIELD_PAIRING_FAILED',revision:0});
 await assert.rejects(h.session.leave(),e=>e.message==='FIELD_SESSION_REQUIRED');assert.equal(h.calls.leave,0);
});
test('qualification mismatch rejects even though both receipts individually valid',async()=>{
 const h=setup({qualification:async()=>receipt(10).qualification});await assert.rejects(h.session.pair('123456'));
 assert.notEqual(h.session.getSnapshot().status,'paired');
});
test('invalid code rejects before join; different-code concurrent pair does not issue second join',async()=>{
 const d=deferred(),h=setup({join:()=>{h.calls.join++;return d.promise;}});
 for(const code of ['１２３４５６','12345',' 123456','1234567'])await assert.rejects(h.session.pair(code));
 assert.equal(h.calls.join,0);const p=h.session.pair('123456');await assert.rejects(h.session.pair('654321'));
 assert.equal(h.calls.join,1);d.resolve(receipt());await p;
});
test('invalidate defeats late join without qualification or resurrection',async()=>{
 const d=deferred(),h=setup({join:()=>d.promise});const p=h.session.pair('123456');h.session.invalidate();
 d.resolve(receipt());await assert.rejects(p,e=>e.message==='FIELD_OPERATION_SUPERSEDED');
 assert.equal(h.calls.qualification,0);assert.deepEqual(h.session.getSnapshot(),{status:'idle',error:'',revision:1});
});
test('late qualification cannot overwrite new qualification after invalidate',async()=>{
 const d=deferred();let count=0;const h=setup({join:async()=>receipt(++count),qualification:async r=>count===1?d.promise:r.qualification});
 const old=h.session.pair('123456');await Promise.resolve();await Promise.resolve();h.session.invalidate();
 await h.session.pair('654321');d.resolve(receipt().qualification);await assert.rejects(old);
 assert.equal(h.session.getSnapshot().status,'paired');
});
for(const failure of ['401','unknown'])test(`leave ${failure} retains original private session for explicit repeat`,async()=>{
 let attempts=0;const seen=[];const h=setup({leave:async r=>{seen.push(structuredClone(r));if(++attempts===1)throw Error('secret '+failure);}});
 await h.session.pair('123456');await assert.rejects(h.session.leave(),e=>e.message==='FIELD_LEAVE_FAILED');
 assert.equal(h.session.getSnapshot().status,'error');await assert.rejects(h.session.pair('123456'));assert.deepEqual(await h.session.leave(),{status:'left'});assert.deepEqual(seen[0],seen[1]);
 assert.deepEqual(h.session.getSnapshot(),{status:'idle',error:'',revision:0});
});
test('leave single flight, only decoded undefined clears session',async()=>{
 const d=deferred(),h=setup({leave:()=>{h.calls.leave++;return d.promise;}});await h.session.pair('123456');
 const p=h.session.leave();assert.strictEqual(h.session.leave(),p);await Promise.resolve();assert.equal(h.calls.leave,1);d.resolve(undefined);await p;
 assert.equal(h.session.getSnapshot().status,'idle');
 const bad=setup({leave:async()=>({status:204})});await bad.session.pair('123456');await assert.rejects(bad.session.leave());assert.equal(bad.session.getSnapshot().status,'error');
});
test('late leave success cannot clear new qualification',async()=>{
 const d=deferred();let n=0;const h=setup({join:async()=>receipt(++n),leave:()=>d.promise});await h.session.pair('123456');
 const p=h.session.leave();h.session.invalidate();await h.session.pair('654321');d.resolve(undefined);await assert.rejects(p);
 assert.equal(h.session.getSnapshot().status,'paired');
});
test('port argument and join receipt mutations do not change private credential or expose it',async()=>{
 let seen;const h=setup({qualification:async r=>{const q=structuredClone(r.qualification);r.credential='mutated';return q;},leave:async r=>{seen=structuredClone(r);r.credential='mutated';throw Error('leak '+r.credential);}});
 await h.session.pair('123456');h.r.credential='outside-mutation';await assert.rejects(h.session.leave());
 assert.equal(seen.credential,receipt().credential);assert.deepEqual(Object.keys(h.session.getSnapshot()).sort(),['error','revision','status']);
 assert.throws(()=>{h.session.getSnapshot().status='idle';});assert.equal(h.session.getSnapshot().status,'error');
});
test('stable immutable snapshots notify subscribers; only invalidate increments revision',async()=>{
 const h=setup(),seen=[];const initial=h.session.getSnapshot();assert.strictEqual(h.session.getSnapshot(),initial);
 const off=h.session.subscribe(()=>seen.push(h.session.getSnapshot()));
 await h.session.pair('123456');assert.deepEqual(seen.map(s=>s.status),['pending','paired']);
 assert.equal(seen.every(s=>Object.isFrozen(s)&&s.revision===0),true);
 await h.session.leave();assert.equal(h.session.getSnapshot().revision,0);
 h.session.invalidate();assert.equal(h.session.getSnapshot().revision,1);
 off();const count=seen.length;h.session.invalidate();assert.equal(seen.length,count);
 assert.equal(h.session.getSnapshot().revision,2);
});
test('listener exception never leaks or changes paired state',async()=>{
 const h=setup();h.session.subscribe(()=>{throw Error('listener secret');});
 assert.deepEqual(await h.session.pair('123456'),{status:'paired'});
 assert.equal(h.session.getSnapshot().status,'paired');
});
test('subscriber invalidation at pending publication prevents issuing stale join',async()=>{
 const h=setup();h.session.subscribe(()=>{if(h.session.getSnapshot().status==='pending')h.session.invalidate();});
 await assert.rejects(h.session.pair('123456'),e=>e.message==='FIELD_OPERATION_SUPERSEDED');
 assert.equal(h.calls.join,0);assert.deepEqual(h.session.getSnapshot(),{status:'idle',error:'',revision:1});
});
test('subscriber invalidation at leaving publication prevents stale leave request',async()=>{
 const h=setup();await h.session.pair('123456');
 h.session.subscribe(()=>{if(h.session.getSnapshot().status==='leaving')h.session.invalidate();});
 await assert.rejects(h.session.leave(),e=>e.message==='FIELD_OPERATION_SUPERSEDED');assert.equal(h.calls.leave,0);
});
test('paired subscriber invalidation cannot return fake paired callback success',async()=>{
 const h=setup();h.session.subscribe(()=>{if(h.session.getSnapshot().status==='paired')h.session.invalidate();});
 await assert.rejects(h.session.pair('123456'),e=>e.message==='FIELD_OPERATION_SUPERSEDED');
 assert.equal(h.session.getSnapshot().status,'idle');
});

const workClient=()=>({prepare:async()=>{},send:async()=>{},queryOutcome:async()=>{},readSnapshotV2:async()=>{}});
const getWork=session=>session.getWorkClient?.();
test('work client is made once only after matching qualification, never published as a receipt',async()=>{
 const q=deferred(),seen=[];const client=workClient();
 const session=createFieldPairingSession({ports:{join:async()=>receipt(),qualification:()=>q.promise,leave:async()=>{}},
  createWorkClient:r=>{seen.push(structuredClone(r));return client;}});
 const p=session.pair('123456');await Promise.resolve();await Promise.resolve();
 assert.equal(seen.length,0);q.resolve(receipt().qualification);await p;
 assert.equal(seen.length,1);assert.deepEqual(seen[0],receipt());assert.equal(typeof getWork(session)?.prepare,'function');
 const bound=getWork(session);await session.pair('123456');assert.strictEqual(getWork(session),bound);assert.equal(seen.length,1);
 assert.deepEqual(Object.keys(session.getSnapshot()).sort(),['error','revision','status']);
});
test('work client is unavailable before pairing and during pending qualification',async()=>{
 const q=deferred(),session=createFieldPairingSession({ports:{join:async()=>receipt(),qualification:()=>q.promise,leave:async()=>{}},createWorkClient:workClient});
 assert.throws(()=>getWork(session));const p=session.pair('123456');await Promise.resolve();await Promise.resolve();
 assert.throws(()=>getWork(session));q.resolve(receipt().qualification);await p;
 assert.equal(typeof getWork(session)?.send,'function');
});
test('failed qualification never hands a FIELD receipt to the work factory',async()=>{
 let calls=0;const session=createFieldPairingSession({ports:{join:async()=>receipt(),qualification:async()=>receipt(10).qualification,leave:async()=>{}},
  createWorkClient:()=>{calls++;return workClient();}});
 await assert.rejects(session.pair('123456'));assert.equal(calls,0);assert.throws(()=>getWork(session));
});
test('work factory cannot mutate private receipt used for leave',async()=>{
 let left;const session=createFieldPairingSession({ports:{join:async()=>receipt(),qualification:async r=>r.qualification,leave:async r=>{left=r;}},
  createWorkClient:r=>{r.credential='factory-mutation';r.qualification.deviceKey='bad';return workClient();}});
 await session.pair('123456');assert.equal(typeof getWork(session)?.readSnapshotV2,'function');await session.leave();
 assert.deepEqual(left,receipt());assert.throws(()=>getWork(session));
});
test('leave pending or unknown cannot expose work operations until a fresh confirmed pairing',async()=>{
 const d=deferred();let attempts=0;
 const session=createFieldPairingSession({ports:{join:async()=>receipt(),qualification:async r=>r.qualification,leave:()=>++attempts===1?d.promise:undefined},createWorkClient:workClient});
 await session.pair('123456');const p=session.leave();assert.throws(()=>getWork(session));d.reject(Error('private leave'));
 await assert.rejects(p);assert.throws(()=>getWork(session));await session.leave();assert.throws(()=>getWork(session));
 await session.pair('654321');assert.equal(typeof getWork(session)?.prepare,'function');
});
test('factory failure retains original exit capability and never claims paired work is ready',async()=>{
 let left;const session=createFieldPairingSession({ports:{join:async()=>receipt(),qualification:async r=>r.qualification,leave:async r=>{left=r;}},
  createWorkClient:()=>{throw Error('private credential');}});
 await assert.rejects(session.pair('123456'),e=>e.code==='FIELD_QUALIFICATION_FAILED');assert.throws(()=>getWork(session));
 await session.leave();assert.deepEqual(left,receipt());
});
test('factory invalidation cannot attach an old client to an inactive or new qualification',async()=>{
 let session;session=createFieldPairingSession({ports:{join:async()=>receipt(),qualification:async r=>r.qualification,leave:async()=>{}},
  createWorkClient:()=>{session.invalidate();return workClient();}});
 await assert.rejects(session.pair('123456'),e=>e.code==='FIELD_OPERATION_SUPERSEDED');assert.throws(()=>getWork(session));
 assert.equal(session.getSnapshot().status,'idle');
});
test('factory output cannot expose credentials or accessor-backed work methods',async()=>{
 for(const bad of [()=>({...workClient(),credential:'private'}),()=>Promise.resolve(workClient()),()=>{
   const c=workClient();Object.defineProperty(c,'send',{enumerable:true,get(){throw Error('getter ran');}});return c;}]){
  const session=createFieldPairingSession({ports:{join:async()=>receipt(),qualification:async r=>r.qualification,leave:async()=>{}},createWorkClient:bad});
  await assert.rejects(session.pair('123456'),e=>e.code==='FIELD_QUALIFICATION_FAILED');assert.throws(()=>getWork(session));
 }
});
test('qualified factory may add only the fixed readonly catalog capability, never an accessor or arbitrary extra operation',async()=>{
 const session=createFieldPairingSession({ports:{join:async()=>receipt(),qualification:async r=>r.qualification,leave:async()=>{}},
  createWorkClient:()=>({...workClient(),readCatalog:async()=>({items:[],nextToken:null})})});
 await session.pair('123456');assert.equal(typeof session.getWorkClient().readCatalog,'function');
 for(const extra of [{readCatalog:42},{readCatalog:async()=>{},deleteAll:()=>{}},Object.defineProperty({},'readCatalog',{enumerable:true,get(){throw Error('getter');}})]){
  const bad=createFieldPairingSession({ports:{join:async()=>receipt(),qualification:async r=>r.qualification,leave:async()=>{}},
   createWorkClient:()=>Object.defineProperties(workClient(),Object.getOwnPropertyDescriptors(extra))});
  await assert.rejects(bad.pair('123456'));assert.throws(()=>bad.getWorkClient());
 }
});
test('the shift mode (TEST / LIVE) is readable only while paired, and never appears in the public snapshot',async()=>{
 const session=createFieldPairingSession({ports:{join:async()=>receipt(),qualification:async()=>receipt().qualification,leave:async()=>{}},createWorkClient:workClient});
 assert.equal(session.getShiftMode(),null);
 await session.pair('123456');
 assert.equal(session.getShiftMode(),receipt().qualification.mode);assert.ok(['TEST','LIVE'].includes(session.getShiftMode()));
 assert.deepEqual(Object.keys(session.getSnapshot()).sort(),['error','revision','status']);
});
