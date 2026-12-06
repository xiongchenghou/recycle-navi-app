import test from 'node:test';
import assert from 'node:assert/strict';
import {fieldLocked,transitionVisit,visitLocks} from './visitWorkflow.mjs';
import {startBigScale,addWeighing,assignItem,markGarbage} from './bigScale.mjs';
const waiting={id:'visit-a',status:'内場待ち',hasBeenSubmitted:true,items:[{name:'鉄くず',weights:[12]}]};
test('withdraw unclaimed submission preserves records and ever-submitted history for both employees',()=>{
  for(const role of ['field','office']){
    const withdrawn=transitionVisit(waiting,'withdraw',{role,actor:'operator'});
    assert.equal(withdrawn.status,'現場作業中');
    assert.equal(withdrawn.hasBeenSubmitted,true);
    assert.equal(withdrawn.items,waiting.items);
    assert.equal(withdrawn.workflowHistory.at(-1).event,'withdraw');
    assert.equal(withdrawn.workflowHistory.at(-1).actor,'operator');
  }
});
test('claimed, formal, completed, wrong-state or unauthorized visits cannot be withdrawn',()=>{
  for(const visit of [{...waiting,officeStarted:true},{...waiting,status:'現場作業中'},{...waiting,status:'現場完了'},{...waiting,archived:true}]) assert.throws(()=>transitionVisit(visit,'withdraw',{role:'field'}));
  assert.throws(()=>transitionVisit(waiting,'withdraw',{role:'field',formalBlocked:true}));
  assert.throws(()=>transitionVisit(waiting,'withdraw',{role:'customer'}));
});
test('office may queue entered details without claiming; no role may submit empty details',()=>{
  const work={...waiting,status:'現場作業中',hasBeenSubmitted:false};
  assert.equal(transitionVisit(work,'submit',{role:'office'}).status,'内場待ち');
  for(const role of ['field','office'])assert.throws(()=>transitionVisit({...work,items:[]},'submit',{role}));
});
test('office can start its own directly entered work without a field approval',()=>{
  const started=transitionVisit({...waiting,status:'現場作業中',hasBeenSubmitted:false},'start',{role:'office',actor:'office-a'});
  assert.equal(started.status,'内場待ち');
  assert.equal(started.officeStarted,true);
  assert.equal(started.hasBeenSubmitted,true);
});
test('office take-over locks field only, return unlocks and resubmit requires another take-over',()=>{
  assert.equal(fieldLocked(waiting,'field'),false);
  const started=transitionVisit(waiting,'start',{role:'office',actor:'office-a'});
  assert.equal(fieldLocked(started,'field'),true);
  assert.equal(fieldLocked(started,'office'),false);
  const returned=transitionVisit(started,'return',{role:'office',actor:'office-a'});
  assert.equal(returned.status,'要修正');
  assert.equal(fieldLocked(returned,'field'),false);
  assert.equal(returned.hasBeenSubmitted,true);
  assert.equal(returned.workflowHistory.at(-1).actor,'office-a');
  const submitted=transitionVisit(returned,'submit',{role:'field',actor:'field-a'});
  assert.equal(submitted.status,'内場待ち');
  assert.equal(submitted.officeStarted,false);
  assert.equal(submitted.workflowHistory.length,3);
  assert.equal(waiting.officeStarted,undefined);
});
test('wrong role, locked resubmit, formal protection and empty submission cannot bypass workflow',()=>{
  assert.throws(()=>transitionVisit(waiting,'start',{role:'field'}));
  assert.throws(()=>transitionVisit(waiting,'return',{role:'office'}));
  assert.throws(()=>transitionVisit({...waiting,officeStarted:true},'submit',{role:'field'}));
  assert.throws(()=>transitionVisit({...waiting,officeStarted:true},'return',{role:'office',formalBlocked:true}));
  assert.throws(()=>transitionVisit({...waiting,archived:true},'start',{role:'office'}));
  assert.throws(()=>transitionVisit({...waiting,status:'現場作業中',items:[]},'submit',{role:'field'}));
});

test('visitLocks: one rule for the active visit and for a return point (read-only / formal / done; vehicle once a number exists)',()=>{
  const work={status:'現場作業中',plate:{number:'8359'},items:[]};
  assert.deepEqual(visitLocks(work,'field',{}),{fieldLocked:false,editBlocked:false,vehicleLocked:false});
  assert.deepEqual(visitLocks({...work,officeStarted:true},'field',{}),{fieldLocked:true,editBlocked:true,vehicleLocked:true});
  assert.deepEqual(visitLocks({...work,officeStarted:true},'office',{}),{fieldLocked:false,editBlocked:false,vehicleLocked:false});
  assert.deepEqual(visitLocks(work,'field',{slips:true}),{fieldLocked:false,editBlocked:true,vehicleLocked:true});
  assert.deepEqual(visitLocks({...work,plate:{number:''}},'field',{closed:true}),{fieldLocked:false,editBlocked:true,vehicleLocked:false});
  assert.deepEqual(visitLocks({...work,status:'現場完了'},'field',{}),{fieldLocked:false,editBlocked:true,vehicleLocked:true});
});

test('内場へ送る counts assigned 大秤 loads as 明細; unassigned and garbage loads do not (task-22)',()=>{
  let big=addWeighing(addWeighing(startBigScale({id:'big',status:'現場作業中',items:[]},12480,'外場'),9050,'外場'),8150,'外場');
  assert.throws(()=>transitionVisit(big,'submit',{role:'field'}),/品目と重量を1件以上/);
  assert.throws(()=>transitionVisit(markGarbage(big,0,true,'外場'),'submit',{role:'field'}),/品目と重量を1件以上/);
  assert.equal(transitionVisit(assignItem(big,0,'鉄くず','外場'),'submit',{role:'field'}).status,'内場待ち');
});
