import test from 'node:test';
import assert from 'node:assert/strict';
import { validPairingCode, createFieldPairingState } from './fieldPairingState.mjs';

test('accepts exactly six ASCII digits without normalization', () => {
  assert.equal(validPairingCode('000123'), true);
  for (const code of ['', '12345', '1234567', '１２３４５６', '123 45', '123456\n', 123456]) assert.equal(validPairingCode(code), false);
});
test('invalid code does not call adapter and remains available for correction', async () => {
  let calls=0;
  const c=createFieldPairingState({onPair:()=>{calls++;},onLeave:()=>{}});
  c.setCode('１２３４５６'); await c.pair();
  assert.equal(calls,0); assert.equal(c.getSnapshot().code,'１２３４５６'); assert.equal(c.getSnapshot().status,'error');
});
test('double submission shares one pending operation; only confirmed reply pairs', async () => {
  let resolve, calls=0;
  const c=createFieldPairingState({onPair:code=>{assert.equal(code,'000123');calls++;return new Promise(r=>{resolve=r;});},onLeave:()=>{}});
  c.setCode('000123'); const first=c.pair(); const second=c.pair();
  assert.equal(calls,1); assert.equal(c.getSnapshot().status,'pending');
  c.setCode('111111'); assert.equal(c.getSnapshot().code,'000123');
  resolve({status:'paired'}); await Promise.all([first,second]);
  assert.equal(c.getSnapshot().status,'paired'); assert.equal(c.getSnapshot().code,'');
});
test('unknown, false or malformed replies never imply pairing and preserve code', async () => {
  for (const reply of [undefined,true,{ok:true},{status:'pending'},{status:'left'}]) {
    const c=createFieldPairingState({onPair:async()=>reply,onLeave:()=>{}});
    c.setCode('123456'); await c.pair();
    assert.equal(c.getSnapshot().status,'error'); assert.equal(c.getSnapshot().code,'123456');
  }
});
test('adapter exception is not leaked into UI; retry retains input', async () => {
  let calls=0;
  const c=createFieldPairingState({onPair:async()=>{if(++calls===1)throw Error('private credential');return {status:'paired'};},onLeave:()=>{}});
  c.setCode('123456'); await c.pair();
  assert.equal(c.getSnapshot().error,'pair-failed'); assert.equal(c.getSnapshot().code,'123456');
  await c.pair(); assert.equal(c.getSnapshot().status,'paired');
});
test('leave failure keeps paired state; duplicate leave is suppressed; receipt required', async () => {
  let resolve,calls=0;
  const c=createFieldPairingState({onPair:async()=>({status:'paired'}),onLeave:()=>{calls++;return new Promise(r=>{resolve=r;});}});
  c.setCode('123456'); await c.pair();
  const a=c.leave(),b=c.leave(); assert.equal(calls,1); assert.equal(c.getSnapshot().busy,'leave');
  resolve({ok:true}); await Promise.all([a,b]);
  assert.equal(c.getSnapshot().status,'paired'); assert.equal(c.getSnapshot().error,'leave-failed');
  const next=c.leave(); resolve({status:'left'}); await next;
  assert.equal(c.getSnapshot().status,'idle');
});
test('controller notifies subscribers without receiving or mutating work drafts', async () => {
  const draft={weight:'55.',deduction:'2'}; const before=JSON.stringify(draft); let notifications=0;
  const c=createFieldPairingState({onPair:async()=>({status:'paired'}),onLeave:async()=>({status:'left'})});
  const unsubscribe=c.subscribe(()=>notifications++);
  c.setCode('123456'); await c.pair(); await c.leave(); unsubscribe();
  assert.ok(notifications>=4); assert.equal(JSON.stringify(draft),before);
});

test('external invalidation fences a late pair success while a new pair can succeed',async()=>{
  const replies=[];
  const c=createFieldPairingState({onPair:()=>new Promise(resolve=>replies.push(resolve)),onLeave:()=>{}});
  c.setCode('111111');const old=c.pair();
  assert.equal(typeof c.invalidate,'function');c.invalidate();
  assert.equal(c.getSnapshot().status,'idle');assert.equal(c.getSnapshot().busy,null);
  c.setCode('222222');const next=c.pair();replies[1]({status:'paired'});await next;
  const state=c.getSnapshot();replies[0]({status:'paired'});await old;
  assert.equal(c.getSnapshot(),state);assert.equal(state.status,'paired');
});
test('late pair failure cannot overwrite a new generation code or error',async()=>{
  let reject;
  const c=createFieldPairingState({onPair:()=>new Promise((_,r)=>{reject=r;}),onLeave:()=>{}});
  c.setCode('111111');const old=c.pair();
  assert.equal(typeof c.invalidate,'function');c.invalidate();c.setCode('222222');
  const state=c.getSnapshot();reject(Error('stale'));await old;
  assert.equal(c.getSnapshot(),state);assert.equal(state.code,'222222');assert.equal(state.error,'');
});
test('late leave success and failure cannot clear or alter a new paired generation',async()=>{
  for(const failure of [false,true]){
    let resolve,reject;
    const c=createFieldPairingState({onPair:async()=>({status:'paired'}),onLeave:()=>new Promise((a,b)=>{resolve=a;reject=b;})});
    c.setCode('111111');await c.pair();const old=c.leave();
    assert.equal(typeof c.invalidate,'function');c.invalidate();c.setCode('222222');await c.pair();
    const state=c.getSnapshot();failure?reject(Error('stale')):resolve({status:'left'});await old;
    assert.equal(c.getSnapshot(),state);assert.equal(state.status,'paired');
  }
});
test('invalidation immediately hides paired state without interpreting outstanding work outcome',async()=>{
  const c=createFieldPairingState({onPair:async()=>({status:'paired'}),onLeave:()=>{}});
  c.setCode('111111');await c.pair();assert.equal(c.getSnapshot().status,'paired');
  assert.equal(typeof c.invalidate,'function');c.invalidate();
  assert.deepEqual(c.getSnapshot(),{status:'idle',code:'',error:'',busy:null});
});

test('an explicit refusal by the server (code wrong, used, expired…) is told apart from any other failure', async () => {
  const refused = createFieldPairingState({ onPair: async () => { throw Object.assign(new Error('x'), { code: 'FIELD_PAIRING_FAILED' }); }, onLeave: async () => ({ status: 'left' }) });
  refused.setCode('123456'); await refused.pair();
  assert.equal(refused.getSnapshot().error, 'pair-refused');
  const other = createFieldPairingState({ onPair: async () => { throw new Error('offline'); }, onLeave: async () => ({ status: 'left' }) });
  other.setCode('123456'); await other.pair();
  assert.equal(other.getSnapshot().error, 'pair-failed');
});
