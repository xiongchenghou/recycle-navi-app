import test from 'node:test';
import assert from 'node:assert/strict';
import {openFieldQualificationStore} from './fieldQualificationStore.mjs';
import {makeIdbDouble} from './test-support/fieldIdbDouble.mjs';

const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const receipt=()=>({wireVersion:'field-join/1',terminalId:id(1),deviceKey:`fd_${id(2)}`,terminalLabel:'',
 credential:`field1.${'A'.repeat(43)}`,qualification:{wireVersion:'field-qualification/1',principalKind:'FIELD_TERMINAL',
 principalId:id(1),deviceKey:`fd_${id(2)}`,qualificationId:id(3),shiftId:id(4),purpose:'FIELD',mode:'TEST',
 credentialRevision:1,terminalState:'ACTIVE',shiftState:'OPEN',expiresAtMs:null}});
const apiBaseUrl='https://example.test/api';
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function setup(t,idb=makeIdbDouble(),url=apiBaseUrl) {
 const store=await openFieldQualificationStore({apiBaseUrl:url,indexedDB:idb});t.after(()=>store.close());return {store,idb};
}
async function issued(store) {
 const pending=await store.beginPairing({clientSessionKey:'original-key'});
 return store.rememberIssued({expectedRevision:pending.revision,receipt:receipt()});
}
test('private original receipt and session key survive reopen without creating a new qualification',async t=>{
 const idb=makeIdbDouble(),h=await setup(t,idb);
 const pending=await h.store.beginPairing({clientSessionKey:'original-key'});
 assert.equal(pending.phase,'pairing-unknown');assert.equal(pending.receipt,null);
 const saved=await h.store.rememberIssued({expectedRevision:pending.revision,receipt:receipt()});
 await h.store.activate({expectedRevision:saved.revision});h.store.close();
 const reopened=await setup(t,idb);const row=await reopened.store.read();
 assert.equal(row.phase,'active');assert.equal(row.receipt.terminalId,id(1));
 assert.equal(row.binding.mode,'TEST');assert.equal(row.binding.apiBaseUrl,'https://example.test');
 assert.equal(row.clientSessionKey,'original-key');assert.equal(row.receipt.credential,`field1.${'A'.repeat(43)}`);
});
test('new pairing is blocked while the original join outcome is unknown',async t=>{
 const {store}=await setup(t);await store.beginPairing({clientSessionKey:'original-key'});
 await assert.rejects(store.beginPairing({clientSessionKey:'new-key'}),{code:'FIELD_QUALIFICATION_STORE_CONFLICT'});
 assert.equal((await store.read()).clientSessionKey,'original-key');
});
test('private receipt and key remain during unknown exit; confirmed tombstone removes only secrets',async t=>{
 const {store}=await setup(t);const saved=await issued(store),active=await store.activate({expectedRevision:saved.revision});
 const leaving=await store.markLeaving({expectedRevision:active.revision});
 assert.equal(leaving.phase,'leaving');assert.equal(leaving.clientSessionKey,'original-key');
 assert.equal(leaving.receipt.terminalId,id(1));
 await assert.rejects(store.beginPairing({clientSessionKey:'new-key'}),{code:'FIELD_QUALIFICATION_STORE_CONFLICT'});
 const tombstone=await store.revoke({expectedRevision:leaving.revision});
 assert.equal(tombstone.phase,'revoked');assert.equal(tombstone.receipt,null);assert.equal(tombstone.clientSessionKey,null);
 assert.equal(tombstone.binding.principalId,id(1));assert.equal((await store.read()).phase,'revoked');
 const next=await store.beginPairing({clientSessionKey:'new-key'});assert.equal(next.phase,'pairing-unknown');
});
test('transaction complete rather than request success is the pairing commitment barrier',async t=>{
 const {store,idb}=await setup(t);idb.setHold(true);let complete=false;
 const op=store.beginPairing({clientSessionKey:'original-key'}).then(value=>{complete=true;return value;});
 for(let i=0;i<12;i++)await tick();assert.equal(complete,false);
 idb.setHold(false);idb.transactions.at(-1).release();await op;assert.equal(complete,true);
});
for(const fault of ['quota','abort','commit','transaction'])test(`${fault} cannot replace a stored original qualification`,async t=>{
 const {store,idb}=await setup(t);const row=await issued(store);idb.setFault(fault);
 await assert.rejects(store.activate({expectedRevision:row.revision}));
 const kept=await store.read();assert.equal(kept.phase,'issued-unverified');assert.equal(kept.clientSessionKey,'original-key');
 assert.equal(kept.receipt.terminalId,id(1));
});
test('stale transitions and wrong receipt binding cannot overwrite a current private record',async t=>{
 const {store}=await setup(t);const row=await issued(store);
 await assert.rejects(store.activate({expectedRevision:0}),{code:'FIELD_QUALIFICATION_STORE_CONFLICT'});
 const bad=receipt();bad.qualification.principalId=id(9);
 await assert.rejects(store.rememberIssued({expectedRevision:row.revision,receipt:bad}));
 assert.equal((await store.read()).receipt.terminalId,id(1));
});
test('API origin separation does not import TEST credentials into a different API',async t=>{
 const idb=makeIdbDouble(),first=await setup(t,idb);await issued(first.store);
 const other=await setup(t,idb,'https://other.test/api');assert.equal(await other.store.read(),null);
});
test('corrupt stored scope is refused rather than repaired or reused',async t=>{
 const {store,idb}=await setup(t);await issued(store);
 const rows=idb.stores.get('qualification'),key=[...rows.keys()][0],bad=structuredClone(rows.get(key));
 bad.binding.mode='LIVE';rows.set(key,bad);
 await assert.rejects(store.read(),{code:'FIELD_QUALIFICATION_STORE_CORRUPT'});
 await assert.rejects(store.beginPairing({clientSessionKey:'new-key'}));assert.deepEqual(rows.get(key),bad);
});
test('accessor receipt cannot execute code while being saved',async t=>{
 const {store}=await setup(t),pending=await store.beginPairing({clientSessionKey:'original-key'});let getters=0;
 const bad=receipt();Object.defineProperty(bad,'credential',{enumerable:true,get(){getters++;return 'secret';}});
 await assert.rejects(store.rememberIssued({expectedRevision:pending.revision,receipt:bad}));
 assert.equal(getters,0);assert.equal((await store.read()).receipt,null);
});
for(const fault of ['open','blocked'])test(`${fault} does not downgrade private persistence to memory`,async()=>{
 const idb=makeIdbDouble();idb.setFault(fault);
 await assert.rejects(openFieldQualificationStore({apiBaseUrl,indexedDB:idb}));
});
