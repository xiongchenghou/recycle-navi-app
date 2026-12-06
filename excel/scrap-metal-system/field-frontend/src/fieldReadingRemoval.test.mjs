import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createReadingRemovalEvent, eligibleRemoval } from './fieldReadingRemoval.mjs';
const fixture=JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json',import.meta.url),'utf8')).result;
const ready=(view=fixture,status='ready')=>({status,view,workId:view.workId});
test('only authoritative small readings on an open, unadopted line with no pending context can be removed',()=>{
 assert.equal(eligibleRemoval(ready(),'line A','reading A'),true);
 assert.equal(eligibleRemoval(ready(),'line A','reading B'),true);
 assert.equal(eligibleRemoval(ready(),'line A','reading C'),false,'unrecorded');
 assert.equal(eligibleRemoval(ready(),'line A','reading D'),false,'source unavailable');
 for(const tweak of [v=>{v.kernel.result.state.lifecycle='reviewing';v.kernel.result.summary.lifecycle='reviewing';},v=>{v.fieldState.sourceStates[0].coreGate='ADOPTED';}]){
  const view=structuredClone(fixture);tweak(view);assert.equal(eligibleRemoval(ready(view),'line A','reading A'),false);
 }
 assert.equal(eligibleRemoval(ready(fixture,'error'),'line A','reading A'),false,'a stale (non-ready) work offers no removal');
});
test('cancel never delegates and confirmation passes exact line/reading IDs',async()=>{
 assert.equal(typeof createReadingRemovalEvent,'function');const calls=[],messages=[];
 const action=createReadingRemovalEvent({canRemove:()=>true,confirmRemoval:message=>{messages.push(message);return messages.length>1;},onRemoveReading:(...ids)=>calls.push(ids),onFailure:()=>assert.fail(),onBusy:()=>{}});
 await action('line A','reading A','Confirm line A reading A');assert.equal(calls.length,0);
 await action('line A','reading A','Confirm line A reading A');assert.deepEqual(calls,[['line A','reading A']]);assert.ok(messages[0].includes('reading A'));
});
test('one confirmation and one delegation remain in flight across repeated events',async()=>{
 assert.equal(typeof createReadingRemovalEvent,'function');let finish,confirms=0,calls=0;
 const action=createReadingRemovalEvent({canRemove:()=>true,confirmRemoval:()=>{confirms++;return true;},onRemoveReading:()=>{calls++;return new Promise(r=>finish=r);},onFailure:()=>assert.fail(),onBusy:()=>{}});
 const first=action('line A','reading A','confirm');await Promise.resolve();await Promise.resolve();
 await action('line A','reading A','confirm');assert.equal(confirms,1);assert.equal(calls,1);finish();await first;
});
test('recheck after confirmation prevents a newly blocked removal',async()=>{
 assert.equal(typeof createReadingRemovalEvent,'function');let allowed=true,calls=0;
 const action=createReadingRemovalEvent({canRemove:()=>allowed,confirmRemoval:()=>{allowed=false;return true;},onRemoveReading:()=>calls++,onFailure:()=>assert.fail(),onBusy:()=>{}});
 await action('line A','reading A','confirm');assert.equal(calls,0);
});
test('sync and asynchronous refusal produce only a safe failure signal and release busy state',async()=>{
 assert.equal(typeof createReadingRemovalEvent,'function');
 for(const onRemoveReading of [()=>{throw Error('SECRET');},async()=>{throw Error('SECRET');}]){
  const busy=[];let failures=0;
  const action=createReadingRemovalEvent({canRemove:()=>true,confirmRemoval:()=>true,onRemoveReading,onFailure:(...args)=>{assert.equal(args.length,0);failures++;},onBusy:v=>busy.push(v)});
  await action('line A','reading A','confirm');assert.equal(failures,1);assert.deepEqual(busy,[true,false]);
 }
});
test('confirmation cannot delete the same line/reading identifiers in a newly selected work',async()=>{
 let work='work-A',calls=0;
 const action=createReadingRemovalEvent({getScope:()=>work,canRemove:()=>true,confirmRemoval:()=>{work='work-B';return true;},
  onRemoveReading:()=>calls++,onFailure:()=>assert.fail(),onBusy:()=>{}});
 await action('line-A','reading-A','confirm');assert.equal(calls,0);
});


// ---- A's review of #571 (P2-1, P2-4): each eligibility condition alone, and the event guards that survived mutation ----
test('each eligibility condition alone refuses removal (the others still hold)',()=>{
 const alone={
  'not AUTHORITATIVE':v=>{v.readingSources[0].sourceStatus='UNAVAILABLE';},
  'recordedSource is not small':v=>{v.readingSources[0].recordedSource.source='big';},
  'the kernel recorded value is not small':v=>{v.kernel.result.state.lines['line A'].readings['reading A'].recorded.source='big';},
  'line is adopted (coreGate)':v=>{v.fieldState.sourceStates[0].coreGate='ADOPTED';},
  'line has a pending context':v=>{v.fieldState.sourceStates[0].pendingContext={kind:'x'};},
  'work is not open (state)':v=>{v.kernel.result.state.lifecycle='reviewing';},
  'work is not open (summary)':v=>{v.kernel.result.summary.lifecycle='reviewing';},
 };
 for(const [name,tweak] of Object.entries(alone)){
  const view=structuredClone(fixture);tweak(view);
  assert.equal(eligibleRemoval(ready(view),'line A','reading A'),false,name);
 }
 assert.equal(eligibleRemoval(ready(structuredClone(fixture)),'line A','reading A'),true,'control: untouched fixture is eligible');
});
test('the eligibility is checked before the question is asked (R2)',async()=>{
 let asked=0,calls=0;
 const action=createReadingRemovalEvent({canRemove:()=>false,confirmRemoval:()=>{asked++;return true;},onRemoveReading:()=>calls++,onFailure:()=>assert.fail(),onBusy:()=>assert.fail()});
 await action('line A','reading A','confirm');assert.equal(asked,0);assert.equal(calls,0);
});
test('only a confirmation that is exactly true counts as consent (R5)',async()=>{
 for(const answer of ['yes',1,{},'true',undefined,null,false]){
  let calls=0;
  const action=createReadingRemovalEvent({canRemove:()=>true,confirmRemoval:()=>answer,onRemoveReading:()=>calls++,onFailure:()=>assert.fail(),onBusy:()=>{}});
  await action('line A','reading A','confirm');assert.equal(calls,0,String(answer));
 }
});
test('a change of the second scope element, or a scope of another shape, blocks the removal (R15)',async()=>{
 for(const [before,after] of [[['work-A',1],['work-A',2]],[['work-A',1],['work-B',1]],[['work-A',1],['work-A',1,9]],[['work-A',1],'work-A']]){
  let scope=before,calls=0;
  const action=createReadingRemovalEvent({getScope:()=>scope,canRemove:()=>true,confirmRemoval:()=>{scope=after;return true;},onRemoveReading:()=>calls++,onFailure:()=>assert.fail(),onBusy:()=>{}});
  await action('line-A','reading-A','confirm');assert.equal(calls,0,JSON.stringify(after));
 }
 let scope=['work-A',1],calls=0;
 const same=createReadingRemovalEvent({getScope:()=>scope,canRemove:()=>true,confirmRemoval:()=>{scope=['work-A',1];return true;},onRemoveReading:()=>calls++,onFailure:()=>assert.fail(),onBusy:()=>{}});
 await same('line-A','reading-A','confirm');assert.equal(calls,1,'control: an equal scope passes');
});
