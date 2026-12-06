import test from 'node:test';
import assert from 'node:assert/strict';
import {checkpointNotebookEditors,createDemoNotebookRuntime,notebookReturnPoint} from './demoNotebookRuntime.mjs';
import {validateNotebook} from './demoNotebook.mjs';
import {captureReturnPoint,resumeTarget} from './returnPoint.mjs';
const visit=()=>({id:'one',callDate:'2026-10-04',callNumber:1,plate:{region:'',kind:'',kana:'',number:'0'},status:'現場作業中',items:[]});
const fallback=()=>({schema:'demo-field-notebook/1',visits:[visit()],activeId:'one',drafts:{},plateHistory:[],returnPoint:null,guardedVisitIds:[]});
function storage(){const values=new Map();return {getItem:k=>values.get(k)??null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k),values};}
const session=()=>storage();
const locks={request:(_key,_options,fn)=>Promise.resolve().then(fn)};
const create=(s,ss,options={})=>createDemoNotebookRuntime({storage:s,sessionStorage:ss,locks,allocateId:()=> 'tab-one',fallback:fallback(),...options});
test('nonempty raw gains one stable row, stays unrecorded and keeps malformed text',()=>{
 const v=visit(),drafts={one:{item:'',weight:'01.',deduction:'-',inputTarget:'deduction'}};
 const out=checkpointNotebookEditors({visits:[v],drafts,canCheckpoint:()=>true,allocateId:()=> 'raw-one',actor:'demo'});
 const book=validateNotebook({...fallback(),...out});
 assert.equal(book.drafts.one.readingId,'raw-one');assert.equal(book.visits[0].fieldDraftReadings[0].weight,'01.');assert.equal(book.visits[0].fieldDraftReadings[0].deduction,'-');assert.deepEqual(book.visits[0].items,[]);assert.equal(v.fieldDraftReadings,undefined);
 let allocations=0;const again=checkpointNotebookEditors({...out,canCheckpoint:()=>true,allocateId:()=>{allocations++;return 'wrong'},actor:'demo'});assert.equal(allocations,0);assert.equal(again.visits,out.visits);assert.equal(again.drafts,out.drafts);
});
test('empty editors create no phantom row or reading ID',()=>{
 const out=checkpointNotebookEditors({visits:[visit()],drafts:{one:{item:'',weight:'',deduction:''}},canCheckpoint:()=>true,allocateId:()=>{throw Error('must not allocate')},actor:'demo'});assert.equal(out.visits[0].fieldDraftReadings,undefined);assert.equal(out.drafts.one.readingId,undefined);
});
test('a guarded uncheckpointed draft cannot be restored by inventing a new row',()=>{
 assert.throws(()=>checkpointNotebookEditors({visits:[visit()],drafts:{one:{weight:'55'}},canCheckpoint:()=>false,allocateId:()=> 'forbidden',actor:'demo'}));
 assert.throws(()=>checkpointNotebookEditors({visits:[visit()],drafts:{one:{weight:'55',readingId:'already-recorded'}},canCheckpoint:()=>true,allocateId:()=> 'forbidden',actor:'demo'}));
});
test('startup reads before initializers and never writes seed on mount',async()=>{
 const s=storage(),ss=session(),one=create(s,ss);assert.equal(one.boot.memory.activeId,'one');assert.equal(s.values.size,0);await one.persist(one.boot.memory);assert.equal(s.values.size,0);
 const next={...fallback(),drafts:{one:{item:'',weight:'',deduction:''}}};assert.equal(await one.persist(next),true);const reloaded=create(s,ss,{fallback:{...fallback(),visits:[],activeId:''}});assert.deepEqual(reloaded.boot.memory,next);assert.equal(reloaded.status.kind,'ready');
});
test('independent demo tabs cannot replace the user tab notebook',async()=>{
 const s=storage(),one=create(s,session()),two=create(s,session(),{allocateId:()=> 'tab-two'});assert.notEqual(one.key,two.key);
 const first={...fallback(),plateHistory:[visit().plate]};await one.persist(first);const original=s.getItem(one.key);await two.persist({...fallback(),activeId:''});assert.equal(s.getItem(one.key),original);assert.equal(s.values.size,2);
});
test('cloned tab marker conflicts instead of taking over the original notebook',async()=>{
 const s=storage(),ss=session(),one=create(s,ss),two=create(s,ss);await one.persist({...fallback(),activeId:''});assert.equal(await two.persist({...fallback(),plateHistory:[visit().plate]}),false);assert.equal(two.status.kind,'error');assert.equal(JSON.parse(s.getItem(one.key)).notebook.activeId,'');
});
test('storage failure and missing locks show unsaved state without seed overwrite',async()=>{
 const s=storage(),ss=session(),one=create(s,ss,{locks:null});assert.equal(await one.persist({...fallback(),activeId:''}),false);assert.equal(one.status.kind,'error');assert.equal(s.values.size,0);
 const held=create(s,{getItem(){throw Error('SecurityError')}});assert.equal(held.boot.ok,false);assert.equal(held.status.kind,'error');assert.equal(await held.persist({...fallback(),activeId:''}),false);assert.equal(s.values.size,0);
});
test('pending state remains true until the genuine storage lock completes',async()=>{
 const s=storage(),ss=session();let release;const gate=new Promise(resolve=>release=resolve);const one=create(s,ss,{locks:{request:async(_key,_options,fn)=>{await gate;return fn()}}});const write=one.persist({...fallback(),activeId:''});assert.equal(one.pending,true);assert.equal(one.status.kind,'saving');release();assert.equal(await write,true);assert.equal(one.pending,false);assert.equal(one.status.kind,'saved');
});

function rawBook(weight='55.') {
 const raw={id:'raw-one',name:'鉄くず',weight,deduction:'2',by:'demo'};
 return {...fallback(),visits:[{...visit(),fieldDraftReadings:[raw],fieldReadingOrder:['raw-one']}],drafts:{one:{item:'鉄くず',weight,deduction:'2',readingId:'raw-one',inputTarget:'weight'}}};
}
test('quick-new vehicle checkpoint persists the notebook without discarding the live unsaved vehicle',async()=>{
 const s=storage(),ss=session(),one=create(s,ss),v=visit();
 const point=captureReturnPoint(v,{page:'weight',vehicle:{plate:{...v.plate,region:'横浜'},vehicle:{featureTags:{色:'白'},featureNote:'未保存'},page:'details',returnPage:'weight',regionGroup:0}});
 const before=structuredClone(point),book={...rawBook(),returnPoint:notebookReturnPoint(point)};
 assert.equal(await one.persist(book),true);
 const reload=create(s,ss);
 assert.deepEqual(reload.boot.memory.returnPoint,{visitId:'one',callNumber:1,status:'現場作業中',page:'weight'});
 assert.equal(reload.boot.memory.drafts.one.weight,'55.');
 assert.equal(reload.boot.memory.drafts.one.readingId,'raw-one');
 assert.equal(reload.boot.memory.visits[0].plate.region,'');
 assert.deepEqual(point,before);
 assert.equal(resumeTarget(point,v).vehicle.plate.region,'横浜');
 assert.equal(resumeTarget(reload.boot.memory.returnPoint,v).vehicle,null);
});
test('quick-new correction checkpoint keeps its live raw edit but never restores it as an authorized correction',async()=>{
 const s=storage(),ss=session(),one=create(s,ss),v=visit();
 const point=captureReturnPoint(v,{page:'records',editing:{sourceName:'鉄くず',index:0,originalWeight:12,draft:{name:'鉄くず',weight:'13.',deduction:'2'}}});
 const before=structuredClone(point);
 assert.equal(await one.persist({...rawBook(),returnPoint:notebookReturnPoint(point)}),true);
 const restored=create(s,ss).boot.memory.returnPoint;
 assert.deepEqual(restored,{visitId:'one',callNumber:1,status:'現場作業中',page:'records'});
 assert.equal(resumeTarget(restored,v).editing,null);
 assert.equal(resumeTarget(point,v).editing.draft.weight,'13.');
 assert.deepEqual(point,before);
});
test('legacy truck checkpoint restores only the small-scale detail and retains the live legacy snapshot',async()=>{
 const point=captureReturnPoint(visit(),{page:'big-next',big:{load:0,from:'big-seq'}}),before=structuredClone(point);
 const one=create(storage(),session());
 assert.equal(await one.persist({...rawBook(),returnPoint:notebookReturnPoint(point)}),true);
 assert.deepEqual(notebookReturnPoint(point),{visitId:'one',callNumber:1,status:'現場作業中',page:'home'});
 assert.deepEqual(point,before);
});
test('return checkpoint rejects unknown/accessor fields and keeps notebook identity validation strict',()=>{
 const point={visitId:'one',callNumber:1,status:'現場作業中',page:'home'};
 assert.throws(()=>notebookReturnPoint({...point,credential:'never-persist'}));
 let reads=0;const accessor={...point};Object.defineProperty(accessor,'vehicle',{enumerable:true,get(){reads++;return {}}});
 assert.throws(()=>notebookReturnPoint(accessor));assert.equal(reads,0);
 assert.throws(()=>validateNotebook({...rawBook(),returnPoint:notebookReturnPoint({...point,callNumber:2,vehicle:{}})}),/invalid return context/);
 assert.throws(()=>validateNotebook({...rawBook(),returnPoint:{...point,vehicle:{}}}),/unsupported field: vehicle/);
 assert.equal(notebookReturnPoint(null),null);
});
test('stale tab raw survives reload without overwriting the winner',async()=>{
 const s=storage(),aSession=session(),a=create(s,aSession);await a.persist(rawBook());
 const bSession=storage();for(const [k,v] of aSession.values)bSession.setItem(k,v);
 const b=create(s,bSession);await b.persist(rawBook('55.6'));const winner=s.getItem(a.key);
 assert.equal(await a.persist(rawBook('55.7')),false);
 const reload=create(s,aSession);
 assert.equal(reload.boot.memory.drafts.one.weight,'55.7');
 assert.equal(reload.boot.memory.drafts.one.deduction,'2');
 assert.equal(reload.boot.memory.drafts.one.readingId,'raw-one');
 assert.equal(reload.recoveryReadOnly,true);assert.equal(reload.status.kind,'recovered');
 assert.equal(await reload.persist(rawBook('99')),false);assert.equal(s.getItem(a.key),winner);
 assert.equal(create(s,bSession).boot.memory.drafts.one.weight,'55.6');
});
test('snapshot is recoverable before the storage lock resolves',async()=>{
 const s=storage(),ss=session();let release;const gate=new Promise(r=>release=r);
 const one=create(s,ss,{locks:{request:async(_k,_o,fn)=>{await gate;return fn()}}});
 const write=one.persist(rawBook('01.'));const reload=create(s,ss);
 assert.equal(reload.boot.memory.drafts.one?.weight,'01.');assert.equal(reload.recoveryReadOnly,true);
 assert.equal(s.getItem(one.key),null);release();await write;
 assert.equal(create(s,ss).recoveryReadOnly,false);
});
test('late older save cannot clear a newer unconfirmed snapshot',async()=>{
 const s=storage(),ss=session(),jobs=[];const one=create(s,ss,{locks:{request:(_k,_o,fn)=>new Promise(resolve=>jobs.push(()=>resolve(fn())))}});
 const first=one.persist(rawBook('55.1'));const second=one.persist(rawBook('55.2'));
 jobs[0]();await first;
 assert.equal(create(s,ss).boot.memory.drafts.one.weight,'55.2');
 jobs[1]();await second;assert.equal(create(s,ss).recoveryReadOnly,false);
 assert.equal(create(s,ss).boot.memory.drafts.one.weight,'55.2');
});
test('unconfirmed restoration cannot downgrade newer main guards',async()=>{
 const s=storage(),aSession=session(),a=create(s,aSession);await a.persist(rawBook());
 const bSession=storage();for(const [k,v] of aSession.values)bSession.setItem(k,v);
 const b=create(s,bSession);await b.persist({...rawBook('55.6'),guardedVisitIds:['one']});
 await a.persist(rawBook('55.7'));const reload=create(s,aSession);
 assert.equal(reload.recoveryReadOnly,true);assert.ok(reload.restoredGuardIds.includes('one'));
 assert.equal(reload.boot.memory.drafts.one.weight,'55.7');
});
test('failed journal write keeps error state and never falsely confirms durable input',async()=>{
 const s=storage(),ss=session(),one=create(s,ss);await one.persist(rawBook());
 const old=s.getItem(one.key);ss.setItem=()=>{throw Error('QuotaExceededError')};
 assert.equal(await one.persist(rawBook('55.7')),false);assert.equal(one.status.kind,'error');
 assert.equal(one.status.durablePending,false);assert.equal(s.getItem(one.key),old);
});
test('malformed or unsupported pending bytes remain untouched and prevent automatic writes',async()=>{
 for(const payload of ['{bad','{"schema":"future"}']){
  const s=storage(),ss=session(),one=create(s,ss);await one.persist(rawBook());const main=s.getItem(one.key);
  ss.setItem(one.pendingKey,payload);const reload=create(s,ss);
  assert.equal(reload.recoveryReadOnly,true);assert.equal(reload.status.kind,'error');
  assert.equal(await reload.persist(rawBook('99')),false);
  assert.equal(ss.getItem(one.pendingKey),payload);assert.equal(s.getItem(one.key),main);
 }
});
test('pending no-op is not accepted as durable and does not write main',async()=>{
 const s=storage(),ss=session(),one=create(s,ss);await one.persist(rawBook());const main=s.getItem(one.key);
 ss.setItem=()=>{};assert.equal(await one.persist(rawBook('55.7')),false);
 assert.equal(one.status.durablePending,false);assert.equal(s.getItem(one.key),main);
});
test('foreign writer and source journals are preserved but never replayed',async()=>{
 for(const patch of [{writerId:'another-tab'},{sourceSetSha:'another-source'}]){
  const s=storage(),ss=session(),one=create(s,ss,{locks:null});
  assert.equal(await one.persist(rawBook('55.7')),false);
  const payload=JSON.stringify({...JSON.parse(ss.getItem(one.pendingKey)),...patch});
  ss.setItem(one.pendingKey,payload);const reload=create(s,ss);
  assert.equal(reload.recoveryReadOnly,true);assert.equal(reload.status.kind,'error');
  assert.equal(reload.boot.memory.drafts.one,undefined);
  assert.equal(await reload.persist(rawBook('99')),false);
  assert.equal(ss.getItem(one.pendingKey),payload);assert.equal(s.getItem(one.key),null);
 }
});
test('main committed before journal cleanup is recognized without replay',async()=>{
 const s=storage(),ss=session(),one=create(s,ss);const remove=ss.removeItem;ss.removeItem=()=>{throw Error('cleanup interrupted')};
 assert.equal(await one.persist(rawBook('55.7')),false);const main=s.getItem(one.key);
 ss.removeItem=remove;const reload=create(s,ss);
 assert.equal(reload.recoveryReadOnly,false);assert.equal(reload.boot.memory.drafts.one.weight,'55.7');
 assert.equal(ss.getItem(one.pendingKey),null);assert.equal(s.getItem(one.key),main);
});
test('clone journal cleanup cannot clear the original tab pending snapshot',async()=>{
 const s=storage(),aSession=session(),jobs=[];const a=create(s,aSession,{locks:{request:(_k,_o,fn)=>new Promise(resolve=>jobs.push(()=>resolve(fn())))}});
 const writing=a.persist(rawBook('55.7'));const bSession=storage();for(const [k,v]of aSession.values)bSession.setItem(k,v);
 jobs[0]();await writing;
 const b=create(s,bSession);assert.equal(b.recoveryReadOnly,false);assert.equal(bSession.getItem(a.pendingKey),null);
 assert.equal(aSession.getItem(a.pendingKey),null);assert.equal(b.boot.memory.drafts.one.readingId,'raw-one');
});
