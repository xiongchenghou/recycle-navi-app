import test from 'node:test';
import assert from 'node:assert/strict';
import {createFieldLiveBindings} from './fieldLiveBindings.mjs';

function fixture({complete=false,pending=false}={}) {
  const events=[];
  const state={status:'idle',lineId:null,readingId:null,draft:{itemId:'',unitCode:'',weight:'',deductionWeight:''},canEdit:false};
  const reading={getSnapshot:()=>state,hasPending:()=>pending};
  const work={status:'ready',workId:'work',view:{workId:'work',kernel:{result:{state:{lifecycle:'open'}}},fieldState:{fieldPart:{status:complete?'complete':'weighing'}}}};
  const parent={getSnapshot:()=>work};
  const qualification={status:'paired',error:null};
  const session={getSnapshot:()=>qualification};
  let child=reading;
  const accepted={getSnapshot:()=>({status:'ready',lineId:'line',readingId:'reading'}),hasPending:()=>false};
  const connection={getController:()=>parent,getReadingController:()=>child,getReadingDrafts:()=>[],getRemovalController:()=>null,
    startAdditionalReading(product,expected){events.push({product,expected});child=accepted;return Promise.resolve();}};
  const bindings=createFieldLiveBindings({session,connection,parent,reading});
  return {events,state,work,qualification,reading,bindings,connection};
}

test('weight-first entry creates one neutral reading through the existing connection, with no inferred product',async()=>{
  const f=fixture();
  assert.equal(f.bindings.capabilities.beginWeightOnly,true);
  assert.equal(await f.bindings.actions.beginWeightOnly({workId:'work'}),true);
  assert.deepEqual(f.events,[{product:null,expected:f.reading}]);
});

test('weight-first entry cannot reopen a sent work without its server-required item',async()=>{
  const f=fixture({complete:true});
  assert.equal(f.bindings.capabilities.beginWeightOnly,false);
  assert.equal(await f.bindings.actions.beginWeightOnly({workId:'work'}),false);
  assert.deepEqual(f.events,[]);
});

test('weight-first entry rechecks qualification, lifecycle, work and original child before starting',async()=>{
  for(const change of [f=>{f.qualification.status='error';},f=>{f.work.view.kernel.result.state.lifecycle='final';},
    f=>{f.connection.getReadingController=()=>({...f.reading});}]){
    const f=fixture();change(f);
    assert.equal(await f.bindings.actions.beginWeightOnly({workId:'work'}),false);
    assert.deepEqual(f.events,[]);
  }
  const f=fixture();assert.equal(await f.bindings.actions.beginWeightOnly({workId:'different'}),false);assert.deepEqual(f.events,[]);
});

test('weight-first cannot create a second reading while an original result is unknown',async()=>{
  const f=fixture({pending:true});
  assert.equal(f.bindings.capabilities.beginWeightOnly,false);
  assert.equal(await f.bindings.actions.beginWeightOnly({workId:'work'}),false);
  assert.deepEqual(f.events,[]);
});
