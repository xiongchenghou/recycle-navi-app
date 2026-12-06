import test from 'node:test';
import assert from 'node:assert/strict';
import {createFieldWorkPolling} from './fieldWorkPolling.mjs';
const flush=async()=>{for(let i=0;i<8;i++)await Promise.resolve();};
function fakeClock(){
 let now=0,id=0;const timers=new Map(),all=new Map();
 return {setTimeout(fn,delay){const n=++id;timers.set(n,{fn,at:now+delay});all.set(n,fn);return n;},clearTimeout(n){timers.delete(n);},
  advance(ms){const end=now+ms;for(;;){const next=[...timers].filter(([,t])=>t.at<=end).sort((a,b)=>a[1].at-b[1].at)[0];if(!next)break;now=next[1].at;timers.delete(next[0]);next[1].fn();}now=end;},
  size:()=>timers.size,ids:()=>[...timers.keys()],stale:n=>all.get(n)(),now:()=>now};
}
function harness(options={}){
 let state={status:'ready',workId:'work-A',view:{cut:1}},calls=0,invalidations=0;
 const listeners=new Set(),clock=fakeClock(),targets=[];
 const controller={getSnapshot:()=>state,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},
  refresh(){calls++;targets.push(state.workId);return options.refresh?.(api)??Promise.resolve();},
  invalidate(){invalidations++;}};
 const polling=createFieldWorkPolling({controller,clock});
 const api={polling,clock,controller,targets,get calls(){return calls;},get invalidations(){return invalidations;},
  get state(){return state;},set(patch){state={...state,...patch};for(const fn of [...listeners])fn();},listeners:()=>listeners.size};
 return api;
}
test('initial inactive and snapshot/presentation reads issue no refresh',async()=>{
 const h=harness();for(let i=0;i<20;i++)h.controller.getSnapshot();h.clock.advance(10000);await flush();
 assert.equal(h.calls,0);assert.equal(h.clock.size(),0);h.polling.setActive(true);assert.equal(h.clock.size(),1);
 h.clock.advance(999);await flush();assert.equal(h.calls,0);h.clock.advance(1);await flush();assert.equal(h.calls,1);
});
test('single flight, next delay starts only after preceding refresh settles',async()=>{
 let finish;const h=harness({refresh(){return new Promise(resolve=>{finish=resolve;});}});
 h.polling.setActive(true);h.clock.advance(1000);await flush();assert.equal(h.calls,1);assert.equal(h.clock.size(),0);
 h.clock.advance(5000);h.set({status:'ready'});await flush();assert.equal(h.calls,1);assert.equal(h.clock.size(),0);
 finish();await flush();assert.equal(h.clock.size(),1);h.clock.advance(999);await flush();assert.equal(h.calls,1);
 h.clock.advance(1);await flush();assert.equal(h.calls,2);finish();await flush();h.polling.dispose();
});
test('subscriptions never duplicate timer and external loading cancels until ready',async()=>{
 const h=harness();h.polling.setActive(true);
 for(let i=0;i<20;i++)h.set({status:'ready'});assert.equal(h.clock.size(),1);
 h.set({status:'loading'});assert.equal(h.clock.size(),0);h.clock.advance(5000);await flush();assert.equal(h.calls,0);
 h.set({status:'ready'});assert.equal(h.clock.size(),1);h.clock.advance(1000);await flush();assert.equal(h.calls,1);
});
test('unknown creation/null work/missing view/status are never polled',async()=>{
 const h=harness();h.set({status:'create-unknown'});h.polling.setActive(true);
 for(const patch of [{status:'create-unknown'},{status:'ready',workId:null},{workId:'work-A',view:null},{view:{},status:'creating'},{status:'inactive'}]){
  h.set(patch);h.clock.advance(2000);await flush();assert.equal(h.calls,0);assert.equal(h.clock.size(),0);
 }
 h.set({status:'error',workId:'work-A',view:{}});assert.equal(h.clock.size(),1);
});
test('deactivate/dispose invalidate stale timers without clearing unknown or parent',async()=>{
 const h=harness();h.polling.setActive(true);const first=h.clock.ids()[0];h.polling.setActive(false);
 h.clock.stale(first);await flush();assert.equal(h.calls,0);assert.equal(h.clock.size(),0);
 h.polling.setActive(true);assert.equal(h.clock.size(),1);const second=h.clock.ids()[0];h.polling.dispose();h.polling.dispose();
 h.clock.stale(second);h.polling.setActive(true);h.set({status:'create-unknown'});h.clock.advance(5000);await flush();
 assert.equal(h.calls,0);assert.equal(h.invalidations,0);assert.equal(h.state.status,'create-unknown');assert.equal(h.listeners(),0);
});
test('work switch discards old timer; inactive flight completion cannot resurrect reads',async()=>{
 let finish;const h=harness({refresh(){return new Promise(resolve=>{finish=resolve;});}});
 h.polling.setActive(true);const old=h.clock.ids()[0];h.set({workId:'work-B'});assert.equal(h.clock.size(),1);
 h.clock.stale(old);await flush();assert.equal(h.calls,0);h.clock.advance(1000);await flush();assert.deepEqual(h.targets,['work-B']);
 h.polling.setActive(false);h.polling.setActive(true);assert.equal(h.clock.size(),0);
 h.polling.setActive(false);finish();await flush();assert.equal(h.clock.size(),0);h.clock.advance(5000);await flush();assert.equal(h.calls,1);
});
test('rejected/synchronous read failure retained by parent, helper retries only read after interval',async()=>{
 for(const synchronous of [false,true]){
  const h=harness({refresh(api){api.set({status:'error',error:'FIELD_SNAPSHOT_FAILED'});
   if(synchronous)throw Error('synthetic read failure');return Promise.reject(Error('synthetic read failure'));}});
  h.polling.setActive(true);h.clock.advance(1000);await flush();assert.equal(h.calls,1);
  assert.equal(h.state.error,'FIELD_SNAPSHOT_FAILED');assert.equal(h.state.status,'error');assert.equal(h.clock.size(),1);
  h.clock.advance(999);await flush();assert.equal(h.calls,1);h.clock.advance(1);await flush();assert.equal(h.calls,2);h.polling.dispose();
 }
});
test('configuration rejects short/unsafe interval and wrong active type; custom longer interval',async()=>{
 for(const intervalMs of [0,999,-1,NaN,Infinity,'1000',1000.5])assert.throws(()=>createFieldWorkPolling({controller:{getSnapshot(){},subscribe(){},refresh(){}},clock:fakeClock(),intervalMs}));
 const h=harness();assert.throws(()=>h.polling.setActive(1));assert.equal(h.clock.size(),0);
 assert.throws(()=>createFieldWorkPolling({controller:{},clock:fakeClock()}));
 const clock=fakeClock();let calls=0;
 const polling=createFieldWorkPolling({controller:{getSnapshot:()=>({status:'ready',workId:'A',view:{}}),subscribe:()=>()=>{},refresh:()=>{calls++;}},clock,intervalMs:1500});
 polling.setActive(true);clock.advance(1499);await flush();assert.equal(calls,0);clock.advance(1);await flush();assert.equal(calls,1);polling.dispose();
});
