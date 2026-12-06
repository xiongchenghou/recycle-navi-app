import test from 'node:test';
import assert from 'node:assert/strict';
import {createFieldPairingSession} from './fieldPairingSession.mjs';
import {createQualifiedFieldKernelClient} from './fieldQualifiedClient.mjs';

const id=n=>`00000000-0000-0000-0000-${String(n).padStart(12,'0')}`;
const receipt={wireVersion:'field-join/1',terminalId:id(1),deviceKey:`fd_${id(2)}`,terminalLabel:'',
 credential:`field1.${'A'.repeat(43)}`,qualification:{wireVersion:'field-qualification/1',principalKind:'FIELD_TERMINAL',
 principalId:id(1),deviceKey:`fd_${id(2)}`,qualificationId:id(3),shiftId:id(4),purpose:'FIELD',mode:'TEST',
 credentialRevision:1,terminalState:'ACTIVE',shiftState:'OPEN',expiresAtMs:null}};
const command={requestId:'original-1',plate:{number:'0',region:null,class:null,kana:null},vehicleHint:null};
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};
function setup(extra={}) {
 const writes=[];let session;
 session=createFieldPairingSession({ports:{join:async()=>receipt,qualification:async()=>receipt.qualification,
  leave:async()=>{}},createWorkClient:joined=>createQualifiedFieldKernelClient({
   pairingSession:session,baseUrl:'https://example.test',session:joined,clientSessionKey:'private-session',
   fetchImpl:async(_,init)=>{writes.push(JSON.parse(init.body));throw Error('lost ACK');},...extra})});
 return {session,writes};
}
test('actual paired client can write, but a retained client cannot write after leave',async()=>{
 const h=setup();await h.session.pair('123456');const client=h.session.getWorkClient();
 const original=await client.prepare('createWork',command);
 await assert.rejects(client.send(original),{code:'FIELD_REQUEST_UNKNOWN'});
 assert.equal(h.writes.length,1);
 await h.session.leave();await assert.rejects(client.send(original),{code:'FIELD_WRITE_UNAVAILABLE'});
 assert.equal(h.writes.length,1);
});
test('same terminal pairing again does not restore an old client generation',async()=>{
 const h=setup();await h.session.pair('123456');const old=h.session.getWorkClient();
 const original=await old.prepare('createWork',command);
 h.session.invalidate();await h.session.pair('123456');
 await assert.rejects(old.send(original),{code:'FIELD_WRITE_UNAVAILABLE'});
 assert.equal(h.writes.length,0);
 const current=h.session.getWorkClient();await assert.rejects(current.send(await current.prepare('createWork',command)),{code:'FIELD_REQUEST_UNKNOWN'});
 assert.equal(h.writes.length,1);
});
test('confirmed leave and re-pair without invalidate cannot revive a retained old writer',async()=>{
 const h=setup();await h.session.pair('123456');const old=h.session.getWorkClient();
 const original=await old.prepare('createWork',command);
 await h.session.leave();await h.session.pair('654321');
 await assert.rejects(old.send(original),{code:'FIELD_WRITE_UNAVAILABLE'});
 assert.equal(h.writes.length,0);
 const fresh=h.session.getWorkClient();
 await assert.rejects(fresh.send(await fresh.prepare('createWork',command)),{code:'FIELD_REQUEST_UNKNOWN'});
 assert.equal(h.writes.length,1);
});
test('actual pairing invalidated during journal commit cannot send after the commit',async()=>{
 const gate=deferred(),h=setup({persistBeforeDispatch:()=>gate.promise});
 await h.session.pair('123456');const client=h.session.getWorkClient();
 const original=await client.prepare('createWork',command);
 const result=client.send(original).catch(error=>error);await Promise.resolve();
 h.session.invalidate();gate.resolve();assert.equal((await result).code,'FIELD_WRITE_UNAVAILABLE');
 assert.equal(h.writes.length,0);
});
