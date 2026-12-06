import test from 'node:test';
import assert from 'node:assert/strict';
import {createFieldSendPreparation} from './fieldSendPreparation.mjs';

function fixture(){
 const events=[],failures=[],work={status:'ready',workId:'work',view:{workId:'work',kernel:{result:{state:{lifecycle:'open'}}}}};
 const parent={getSnapshot:()=>work};
 let paired=true,current;
 const session={getSnapshot:()=>({status:paired?'paired':'error'})};
 const make=id=>{let state={status:'ready',lineId:'line-'+id,readingId:id,draft:{itemId:'product',unitCode:'kg',weight:'12.5',deductionWeight:'2.0'},canEdit:true,canRecord:true};
  return {getSnapshot:()=>state,hasPending:()=>false,completeReading(){events.push(['record',id]);state={...state,status:'recorded',canRecord:false,canEdit:false};return Promise.resolve();}};};
 const children=[make('one'),make('two')];current=children[0];
 const connection={getController:()=>parent,getReadingController:()=>current,getReadingDrafts:()=>children.map(controller=>({controller,state:controller.getSnapshot()})),getRemovalController:()=>null,
  selectReading(target,expected){assert.equal(current,expected);events.push(['select',target.getSnapshot().readingId]);current=target;return Promise.resolve();},
  canSendToOffice:()=>children.every(c=>c.getSnapshot().status==='recorded')};
 const prep=createFieldSendPreparation({session,connection,parent,onFailure:(...args)=>failures.push(args)});
 return {events,failures,children,connection,work,prep,unpair:()=>{paired=false;}};
}

test('preparation records each original complete draft and never sends the work',async()=>{
 const f=fixture();assert.equal(f.prep.canPrepare(),true);assert.equal(await f.prep.prepare({workId:'work'}),true);
 assert.deepEqual(f.events,[['record','one'],['select','two'],['record','two']]);
 assert.equal(f.connection.canSendToOffice(),true);
});
test('unknown, incomplete or needs-review draft prevents all preparation writes',async()=>{
 for(const change of [f=>{f.children[1].hasPending=()=>true;},f=>{f.children[1].getSnapshot=()=>({status:'ready',lineId:'line-two',readingId:'two',canRecord:false});},
  f=>{const get=f.connection.getReadingDrafts;f.connection.getReadingDrafts=()=>get().map((r,i)=>({...r,needsReview:i===1}));}]){
  const f=fixture();change(f);assert.equal(f.prep.canPrepare(),false);assert.equal(await f.prep.prepare({workId:'work'}),false);assert.deepEqual(f.events,[]);
 }
});
test('qualification loss after first accepted record cannot record another child or open send',async()=>{
 const f=fixture(),record=f.children[0].completeReading;
 f.children[0].completeReading=async()=>{await record();f.unpair();};
 assert.equal(await f.prep.prepare({workId:'work'}),false);assert.deepEqual(f.events,[['record','one']]);
});
test('a changed draft after the first record retains the newer input without recording it',async()=>{
 const f=fixture(),record=f.children[0].completeReading,get=f.children[1].getSnapshot;
 f.children[0].completeReading=async()=>{await record();f.children[1].getSnapshot=()=>({...get(),draft:{...get().draft,weight:'99'}});};
 assert.equal(await f.prep.prepare({workId:'work'}),false);assert.deepEqual(f.events,[['record','one']]);assert.equal(f.children[1].getSnapshot().draft.weight,'99');
});
test('an unknown record outcome keeps the same draft and does not record the rest',async()=>{
 const f=fixture();f.children[0].completeReading=()=>{f.events.push(['unknown','one']);f.children[0].hasPending=()=>true;return Promise.reject(new Error('lost ACK'));};
 assert.equal(await f.prep.prepare({workId:'work'}),false);assert.deepEqual(f.events,[['unknown','one']]);
});
test('duplicate preparation clicks do not record twice',async()=>{
 const f=fixture(),record=f.children[0].completeReading;let release;
 f.children[0].completeReading=()=>new Promise(resolve=>{release=async()=>{await record();resolve();};});
 const first=f.prep.prepare({workId:'work'});assert.equal(await f.prep.prepare({workId:'work'}),false);await release();assert.equal(await first,true);
 assert.equal(f.events.filter(e=>e[0]==='record'&&e[1]==='one').length,1);
});
test('a later reading refusal is reported at work scope, so switching readings cannot hide it',async()=>{
 const f=fixture();f.children[1].completeReading=()=>Promise.reject(Object.assign(new Error('refused'),{code:'FIELD_MASTER_CHANGED'}));
 assert.equal(await f.prep.prepare({workId:'work'}),false);
 assert.deepEqual(f.failures,[['FIELD_READING_UNAVAILABLE',{work:true}]]);
 assert.deepEqual(f.events,[['record','one'],['select','two']]);
});
