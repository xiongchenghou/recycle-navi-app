import test from 'node:test';
import assert from 'node:assert/strict';
import { createFieldWorkConnection } from './fieldWorkConnection.mjs';
import { readFileSync } from 'node:fs';
function removalSetup() {
 const listeners=new Set(), changes=new Set();let status='paired',client={prepare(){},send(){},queryOutcome(){}},guard,reading;
 let work={status:'ready',workId:'work-A',view:{kernel:{result:{state:{lifecycle:'open'}}},fieldState:{fieldPart:{status:'weighing'}}}};
 const removals=[];
 const connection=createFieldWorkConnection({session:{getSnapshot:()=>({status}),subscribe:f=>listeners.add(f),getWorkClient:()=>client},
  createController:opts=>{guard=opts.canStartNewWork;return {getSnapshot:()=>work,subscribe:f=>{changes.add(f);return()=>changes.delete(f);},invalidate(){}};},
  createReadingController:opts=>reading={opts,invalidated:false,pending:false,status:'idle',getSnapshot(){return {lineId:this.status==='idle'?null:'line',status:this.status};},hasPending(){return this.pending;},invalidate(){this.invalidated=true;},start(){this.status='ready';return Promise.resolve();}},
  createRemovalController:opts=>{const r={opts,invalidated:false,pending:false,status:'idle',ids:[],getSnapshot(){return {status:this.status};},hasPending(){return this.pending;},removeReading(line,reading){this.ids.push([line,reading]);this.pending=true;this.status='unknown';return Promise.resolve();},invalidate(){this.invalidated=true;}};removals.push(r);return r;}});
 connection.getController();
 return {connection,removals,guard:()=>guard(),reading:()=>reading,
  switchWork(){work={...work,workId:'work-B'};for(const f of changes)f();},
  deleteRecordedLine(){work.view.kernel.result.state.deletedLineIds=['line'];for(const f of changes)f();},
  leave(){status='leaving';for(const f of listeners)f();},
  requalify(){status='paired';client={prepare(){},send(){},queryOutcome(){}};for(const f of listeners)f();},
 };
}
test('removal bridge is stable without writes and shares the existing per-work allocator across qualification',()=>{
 const h=removalSetup();assert.equal(typeof h.connection.getRemovalController,'function');
 const r=h.connection.getRemovalController(),reading=h.connection.getReadingController();
 assert.strictEqual(h.connection.getRemovalController(),r);assert.deepEqual(r.ids,[]);
 assert.deepEqual([reading.opts.allocateClientSeq(),r.opts.allocateClientSeq(),reading.opts.allocateClientSeq()],[0,1,2]);
 h.leave();h.requalify();assert.equal(h.connection.getRemovalController().opts.allocateClientSeq(),3);
});
test('an unresolved removal blocks new work and new readings without discarding its original lane',async()=>{
 const h=removalSetup();assert.equal(typeof h.connection.removeReading,'function');
 await h.connection.removeReading('line-A','reading-A');assert.equal(h.guard(),false);
 await assert.rejects(h.connection.startReading({}));await assert.rejects(h.connection.removeReading('line-A','reading-B'));
 assert.deepEqual(h.removals[0].ids,[['line-A','reading-A']]);
});
test('unrecorded small-reading draft blocks removal, but recorded source permits an explicit new deletion',async()=>{
 const h=removalSetup();assert.equal(typeof h.connection.removeReading,'function');
 const child=h.connection.getReadingController();child.status='ready';await assert.rejects(h.connection.removeReading('line-A','reading-A'));assert.equal(h.removals.length,0);
 child.status='recorded';await h.connection.removeReading('line-A','reading-A');assert.equal(h.removals.length,1);
});
test('qualification exit and actual work replacement fence old deletion controllers',()=>{
 const h=removalSetup();assert.equal(typeof h.connection.getRemovalController,'function');
 const a=h.connection.getRemovalController();h.switchWork();assert.equal(a.invalidated,true);
 const b=h.connection.getRemovalController();assert.notStrictEqual(a,b);h.leave();assert.equal(b.invalidated,true);assert.equal(h.connection.getRemovalController(),null);
});
test('a fully verified removal permits a new explicit target with a fresh controller, not resetting the sequence',async()=>{
 const h=removalSetup();assert.equal(typeof h.connection.removeReading,'function');await h.connection.removeReading('line-A','reading-A');
 const a=h.removals[0];assert.equal(a.opts.allocateClientSeq(),0);a.pending=false;a.status='removed';
 await h.connection.removeReading('line-A','reading-B');const b=h.removals[1];assert.equal(a.invalidated,true);assert.equal(b.opts.allocateClientSeq(),1);
 assert.deepEqual(b.ids,[['line-A','reading-B']]);
});
test('a verified parent tombstone retires a completed child display, not leaving a stale recorded input card',()=>{
 const h=removalSetup(),child=h.connection.getReadingController();child.status='recorded';h.deleteRecordedLine();
 assert.equal(child.invalidated,true);assert.notStrictEqual(h.connection.getReadingController(),child);assert.equal(h.connection.getReadingController().getSnapshot().lineId,null);
});
test('discovery capability is optional and stable without implicit list reads',()=>{
 let client={},calls=0;const listeners=new Set();
 const session={getSnapshot:()=>({status:'paired'}),subscribe:f=>listeners.add(f),getWorkClient:()=>client};
 const connection=createFieldWorkConnection({session,createController:()=>({invalidate(){}})});
 assert.equal(typeof connection.getWorkListController,'function');assert.equal(connection.getWorkListController(),null);
 client={readWorks:async()=>{calls++;return {items:[],nextToken:null};}};for(const f of listeners)f();
 const c=connection.getWorkListController();assert.strictEqual(connection.getWorkListController(),c);assert.equal(calls,0);
});
test('late discovery cannot resurrect after qualification leave or poison the new client',async()=>{
 let resolve,client={readWorks:()=>new Promise(r=>{resolve=r;})};let status='paired';const listeners=new Set();
 const session={getSnapshot:()=>({status}),subscribe:f=>listeners.add(f),getWorkClient:()=>client};
 const connection=createFieldWorkConnection({session,createController:()=>({invalidate(){}})});
 assert.equal(typeof connection.getWorkListController,'function');const old=connection.getWorkListController(),p=old.loadFirst();await Promise.resolve();
 status='leaving';for(const f of listeners)f();assert.equal(connection.getWorkListController(),null);
 status='paired';client={readWorks:async()=>({items:[],nextToken:null})};for(const f of listeners)f();const fresh=connection.getWorkListController();
 resolve({items:[],nextToken:null});await assert.rejects(p);assert.equal(old.getSnapshot().items.length,0);assert.equal(fresh.getSnapshot().status,'idle');
 await fresh.loadFirst();assert.equal(fresh.getSnapshot().complete,true);
});
test('discovery invalidation keeps a new collection made by a reentrant old-work subscriber',()=>{
 let client={readWorks:async()=>({items:[],nextToken:null})},restored;const listeners=new Set();
 const session={getSnapshot:()=>({status:'paired'}),subscribe:f=>listeners.add(f),getWorkClient:()=>client};
 const connection=createFieldWorkConnection({session,createController:()=>({invalidate(){restored=connection.getWorkListController();}})});
 assert.equal(typeof connection.getWorkListController,'function');const old=connection.getWorkListController();connection.getController();
 client={readWorks:async()=>({items:[],nextToken:null})};for(const f of listeners)f();assert.notStrictEqual(restored,old);assert.strictEqual(connection.getWorkListController(),restored);
});
test('actual parent selection preserves an unfinished child, replaces recorded ownership only after a valid whole cut',async()=>{
 const fixture=JSON.parse(readFileSync(new URL('../docs/acceptance/fixtures/field-source-v2-three-states.json',import.meta.url),'utf8')).result;
 const a=fixture.workId,b='00000000-0000-4000-8000-000000000002';let childStatus='ready',fail=false;
 const client={prepare(){},send(){},queryOutcome(){},readSnapshotV2:async command=>{
  if(fail&&command.workId===b)throw Error('lost target');const v=structuredClone(fixture);
  v.workId=v.kernel.result.workId=v.kernel.result.state.workId=v.kernel.result.summary.workId=command.workId;return v;
 }};
 const connection=createFieldWorkConnection({session:{getSnapshot:()=>({status:'paired'}),subscribe:()=>()=>{},getWorkClient:()=>client},
  createReadingController:()=>({getSnapshot:()=>({status:childStatus,lineId:'line'}),hasPending:()=>false,invalidate(){},start(){}})});
 const parent=connection.getController(),summary=id=>({...structuredClone(fixture.kernel.result.summary),workId:id});
 assert.equal(typeof parent.openWork,'function');await parent.openWork(summary(a));const child=connection.getReadingController();
 await assert.rejects(parent.openWork(summary(b)),{code:'FIELD_WORK_BUSY'});assert.strictEqual(connection.getReadingController(),child);
 childStatus='recorded';fail=true;await assert.rejects(parent.openWork(summary(b)));assert.strictEqual(connection.getReadingController(),child);
 assert.equal(parent.getSnapshot().workId,a);fail=false;await parent.openWork(summary(b));assert.equal(parent.getSnapshot().workId,b);
 assert.notStrictEqual(connection.getReadingController(),child);assert.equal(parent.getSnapshot().view.workId,b);
});
function setup() {
  let status = 'idle', client = {}, calls = 0, invalidations = 0;
  const listeners = new Set();
  const session = { getSnapshot: () => ({ status }), subscribe: f => { listeners.add(f); return () => listeners.delete(f); },
    getWorkClient: () => { if (status !== 'paired') throw Error('unavailable'); return client; } };
  const connection = createFieldWorkConnection({ session, createController: passed => {
    calls++; assert.strictEqual(passed.client, client); return { invalidate: () => { invalidations++; } };
  } });
  return { connection, set(next, fresh = false) { status = next; if (fresh) client = {}; for (const f of listeners) f(); },
    counts: () => [calls, invalidations] };
}
test('qualified work controller is stable across presentation reads and cannot be made before pairing', () => {
  const h = setup(); assert.equal(h.connection.getController(), null); h.set('paired');
  const c = h.connection.getController(); assert.ok(c); assert.strictEqual(h.connection.getController(), c);
  assert.deepEqual(h.counts(), [1, 0]);
});
test('leaving immediately fences old work, unknown leave never reuses it, fresh qualification gets a new controller', () => {
  const h = setup(); h.set('paired'); const old = h.connection.getController(); h.set('leaving');
  assert.deepEqual(h.counts(), [1, 1]); assert.equal(h.connection.getController(), null);
  h.set('error'); assert.equal(h.connection.getController(), null); h.set('paired', true);
  assert.notStrictEqual(h.connection.getController(), old); assert.deepEqual(h.counts(), [2, 1]);
});
test('a changed private client cannot repurpose old work even if public status remains paired', () => {
  const h = setup(); h.set('paired'); const old = h.connection.getController(); h.set('paired', true);
  assert.notStrictEqual(h.connection.getController(), old); assert.deepEqual(h.counts(), [2, 1]);
});

test('catalog capability is optional and stable within the same qualification', () => {
  let client = {}, status = 'paired'; const listeners = new Set();
  const session = { getSnapshot: () => ({ status }), subscribe: f => { listeners.add(f); }, getWorkClient: () => client };
  const connection = createFieldWorkConnection({ session, createController: () => ({ invalidate() {} }) });
  assert.equal(typeof connection.getCatalogController, 'function');
  assert.equal(connection.getCatalogController(), null);
  client = { readCatalog: async () => ({ items: [], nextToken: null }) }; for (const f of listeners) f();
  const catalog = connection.getCatalogController(); assert.ok(catalog);
  assert.strictEqual(connection.getCatalogController(), catalog);
  status = 'leaving'; for (const f of listeners) f();
  assert.equal(connection.getCatalogController(), null);
});

test('qualification change fences a late catalog page without poisoning the new collection', async () => {
  let resolve, client = { readCatalog: () => new Promise(r => { resolve = r; }) }; const listeners = new Set();
  const session = { getSnapshot: () => ({ status: 'paired' }), subscribe: f => { listeners.add(f); }, getWorkClient: () => client };
  const connection = createFieldWorkConnection({ session, createController: () => ({ invalidate() {} }) });
  assert.equal(typeof connection.getCatalogController, 'function');
  const old = connection.getCatalogController(), pending = old.loadFirst(); await Promise.resolve();
  client = { readCatalog: async () => ({ items: [], nextToken: null }) }; for (const f of listeners) f();
  const fresh = connection.getCatalogController(); assert.notStrictEqual(fresh, old);
  resolve({ items: [], nextToken: null }); await assert.rejects(pending, { code: 'FIELD_CATALOG_INACTIVE' });
  assert.equal(fresh.getSnapshot().status, 'idle'); assert.equal(old.getSnapshot().complete, false);
  await fresh.loadFirst(); assert.equal(fresh.getSnapshot().complete, true);
});

test('invalidating work cannot erase a catalog controller created by a reentrant subscriber', () => {
  let client = { readCatalog: async () => ({ items: [], nextToken: null }) }; const listeners = new Set(); let restored;
  const session = { getSnapshot: () => ({ status: 'paired' }), subscribe: f => { listeners.add(f); }, getWorkClient: () => client };
  const connection = createFieldWorkConnection({ session, createController: () => ({ invalidate() { restored = connection.getCatalogController(); } }) });
  assert.equal(typeof connection.getCatalogController, 'function');
  const old = connection.getCatalogController(); connection.getController();
  client = { readCatalog: async () => ({ items: [], nextToken: null }) }; for (const f of listeners) f();
  assert.notStrictEqual(restored, old); assert.strictEqual(connection.getCatalogController(), restored);
});

function readingSetup() {
  const events=new Set(), changes=new Set(), children=[]; let status='paired',workState={status:'idle',workId:null,view:null};
  let client={prepare(){},send(){},queryOutcome(){}}; let newWorkGuard;
  const parent={getSnapshot:()=>workState,subscribe:f=>{changes.add(f);return()=>changes.delete(f);},refresh(){},observeWriteCursor(){},invalidate(){}};
  const connection=createFieldWorkConnection({session:{getSnapshot:()=>({status}),subscribe:f=>events.add(f),getWorkClient:()=>client},
    createController:opts=>{newWorkGuard=opts.canStartNewWork;return parent;},
    createReadingController:opts=>{
      const id=children.length+1;let state={status:'idle',lineId:null,canEdit:false},pending=false;const child={opts,invalidated:false,calls:[],selections:[],getSnapshot:()=>state,hasPending:()=>pending,
        start(product,inputs){this.calls.push({product,inputs});state={status:'ready',lineId:`line-${id}`,readingId:`reading-${id}`,canEdit:true,draft:{itemId:product?.productId??'',unitCode:product?.unitCode??'',...inputs}};return Promise.resolve();},
        resumes:0,resume(){this.resumes++;return Promise.resolve();},selectProduct(product){this.selections.push(product);return Promise.resolve();},
        invalidate(){this.invalidated=true;},set(next,busy=false){state={...state,status:next,lineId:next==='idle'?null:`line-${id}`,canEdit:['ready','unknown','syncing','error'].includes(next)};pending=busy;},
        input(weight,deductionWeight='0'){state={...state,draft:{...state.draft,weight,deductionWeight}};}};
      children.push(child);return child;
    }});
  connection.getController();
  return {connection,children,parent,guard:()=>newWorkGuard(),work(id='work-A'){
    workState={status:'ready',workId:id,view:{kernel:{result:{state:{lifecycle:'open'}}},fieldState:{fieldPart:{status:'weighing'}}}};
    for(const f of changes)f();
  },leave(){status='leaving';for(const f of events)f();},requalify(){status='paired';client={prepare(){},send(){},queryOutcome(){}};for(const f of events)f();}};
}
test('reading bridge stays absent until validated work, then is stable without implicit writes',()=>{
  const h=readingSetup();assert.equal(typeof h.connection.getReadingController,'function');
  assert.equal(h.connection.getReadingController(),null);h.work();const c=h.connection.getReadingController();
  assert.strictEqual(h.connection.getReadingController(),c);assert.equal(h.children.length,1);assert.equal(c.calls.length,0);
});
test('explicit catalog selection starts neutral raw and never applies a master default',async()=>{
  const h=readingSetup();assert.equal(typeof h.connection.startReading,'function');h.work();
  const product={productId:'9007199254740993',unitCode:'kg',defaultWeightDeductionRaw:'12.5'};
  await h.connection.startReading(product);assert.deepEqual(h.children[0].calls,[{product,inputs:{weight:'',deductionWeight:'0'}}]);
  assert.equal(h.guard(),false);
});
test('weight-first bridge starts with no product and later selection keeps the same unfinished child',async()=>{
 const h=readingSetup();h.work();const child=h.connection.getReadingController();
 await h.connection.startReading(null,child);const seq=child.opts.allocateClientSeq();
 assert.deepEqual(child.calls,[{product:null,inputs:{weight:'',deductionWeight:'0'}}]);
 const product={productId:'9007199254740993',unitCode:'kg',defaultWeightDeductionRaw:'99'};
 assert.equal(typeof h.connection.selectReadingProduct,'function');
 await h.connection.selectReadingProduct(product,child);
 assert.strictEqual(h.connection.getReadingController(),child);assert.equal(h.children.length,1);
 assert.equal(child.invalidated,false);assert.deepEqual(child.selections,[product]);assert.equal(child.calls.length,1);
 assert.equal(child.opts.allocateClientSeq(),seq+1);assert.equal(h.guard(),false);
});
test('same-child product intent is allowed during raw syncing or unknown but not recording, blocked, or recorded',async()=>{
 const h=readingSetup();h.work();const child=h.connection.getReadingController();await h.connection.startReading(null);
 assert.equal(typeof h.connection.selectReadingProduct,'function');
 for(const status of ['ready','syncing','unknown','error']){child.set(status,true);await h.connection.selectReadingProduct({productId:status},child);}
 assert.equal(child.selections.length,4);
 for(const status of ['recording','blocked','recorded','idle']){
  child.set(status);await assert.rejects(h.connection.selectReadingProduct({},child),{code:'FIELD_READING_UNAVAILABLE'});
 }
 assert.equal(child.selections.length,4);assert.equal(child.calls.length,1);
});
test('stale page actions cannot start or select a reading in a different work or fresh qualification',async()=>{
 const h=readingSetup();h.work();const old=h.connection.getReadingController();await h.connection.startReading(null);
 assert.equal(typeof h.connection.selectReadingProduct,'function');h.work('work-B');
 await assert.rejects(h.connection.startReading(null,old),{code:'FIELD_READING_UNAVAILABLE'});
 await assert.rejects(h.connection.selectReadingProduct({},old),{code:'FIELD_READING_UNAVAILABLE'});
 const fresh=h.connection.getReadingController();assert.equal(fresh.calls.length,0);assert.equal(old.selections.length,0);
 h.leave();h.requalify();
 await assert.rejects(h.connection.startReading(null,fresh),{code:'FIELD_READING_UNAVAILABLE'});
 await assert.rejects(h.connection.selectReadingProduct({},fresh),{code:'FIELD_READING_UNAVAILABLE'});
 assert.equal(h.connection.getReadingController().calls.length,0);
});
test('product selection fails closed while work is loading or not open (a completed field part does not lock it)',async()=>{
 const h=readingSetup();h.work();const child=h.connection.getReadingController();await h.connection.startReading(null);
 assert.equal(typeof h.connection.selectReadingProduct,'function');const original=h.parent.getSnapshot();
 for(const changed of [{...original,status:'loading'},{...original,view:{...original.view,kernel:{result:{state:{lifecycle:'completed'}}}}}]){
  h.parent.getSnapshot=()=>changed;await assert.rejects(h.connection.selectReadingProduct({},child),{code:'FIELD_READING_UNAVAILABLE'});
 }
 assert.equal(child.selections.length,0);
});
test('another verified reading shares one work sequence while completed history remains on server',async()=>{
  const h=readingSetup();assert.equal(typeof h.connection.startReading,'function');h.work();
  await h.connection.startReading({productId:'1'});const first=h.children[0];
  assert.deepEqual([first.opts.allocateClientSeq(),first.opts.allocateClientSeq()],[0,1]);
  first.set('recorded');await h.connection.startReading({productId:'2'});const second=h.children[1];
  assert.equal(first.invalidated,true);assert.equal(second.opts.allocateClientSeq(),2);
  h.work();assert.strictEqual(h.connection.getReadingController(),second);assert.equal(second.opts.allocateClientSeq(),3);
});
test('unknown, rejected draft and unrecorded reading block replacement and a new vehicle',async()=>{
  const h=readingSetup();assert.equal(typeof h.connection.startReading,'function');h.work();await h.connection.startReading({});
  for(const [status,pending] of [['unknown',true],['blocked',false],['ready',false],['recorded',true]]){
    h.children[0].set(status,pending);assert.equal(h.guard(),false);
    await assert.rejects(h.connection.startReading({}),{code:'FIELD_READING_BUSY'});assert.equal(h.children.length,1);
  }
  h.children[0].set('recorded');assert.equal(h.guard(),true);
});
test('work change fences old child, partitions sequence by work and never resets a returning work counter',()=>{
  const h=readingSetup();assert.equal(typeof h.connection.getReadingController,'function');h.work('work-A');
  const a=h.connection.getReadingController();assert.equal(a.opts.allocateClientSeq(),0);
  h.work('work-B');const b=h.connection.getReadingController();assert.equal(a.invalidated,true);assert.equal(b.opts.allocateClientSeq(),0);
  h.work('work-A');const a2=h.connection.getReadingController();assert.equal(b.invalidated,true);assert.equal(a2.opts.allocateClientSeq(),1);
});
test('qualification leave fences reading capability and cannot reuse an original child on fresh pairing',()=>{
  const h=readingSetup();assert.equal(typeof h.connection.getReadingController,'function');h.work();const old=h.connection.getReadingController();
  assert.equal(old.opts.allocateClientSeq(),0);
  h.leave();assert.equal(old.invalidated,true);assert.equal(h.connection.getReadingController(),null);
  h.requalify();h.connection.getController();const fresh=h.connection.getReadingController();assert.notStrictEqual(fresh,old);
  assert.equal(fresh.opts.allocateClientSeq(),1); // Qualification cannot reset a known work's sequence.
});
test('multiple unfinished weight-first drafts retain independent identities and explicit selection restores the original',async()=>{
 const h=readingSetup();h.work();await h.connection.startReading(null);const first=h.connection.getReadingController();first.input('55.','2');
 assert.equal(typeof h.connection.startAdditionalReading,'function');assert.equal(typeof h.connection.selectReading,'function');
 await h.connection.startAdditionalReading(null,first);const second=h.connection.getReadingController();second.input('12','0');
 assert.notStrictEqual(second,first);assert.equal(first.invalidated,false);assert.equal(first.getSnapshot().draft.weight,'55.');
 assert.equal(typeof h.connection.getReadingDrafts,'function');
 assert.deepEqual(h.connection.getReadingDrafts().map(row=>[row.state.lineId,row.state.readingId,row.state.draft.weight]),[['line-1','reading-1','55.'],['line-2','reading-2','12']]);
 await h.connection.selectReading(first,second);assert.strictEqual(h.connection.getReadingController(),first);
 assert.equal(first.resumes,1);
 await h.connection.selectReadingProduct({productId:'1',unitCode:'kg'},first);assert.equal(first.selections.length,1);assert.equal(second.selections.length,0);
 assert.equal(h.children.length,2);assert.equal(h.guard(),false);assert.equal(second.getSnapshot().draft.weight,'12');
});
test('retained drafts share one work sequence without resetting or authorizing an inactive child to write',async()=>{
 const h=readingSetup();h.work();await h.connection.startReading(null);const first=h.connection.getReadingController();
 assert.equal(typeof h.connection.startAdditionalReading,'function');assert.equal(typeof first.opts.canWrite,'function');
 assert.equal(first.opts.canWrite(),true);assert.equal(first.opts.allocateClientSeq(),0);
 await h.connection.startAdditionalReading({productId:'1'},first);const second=h.connection.getReadingController();
 assert.equal(first.opts.canWrite(),false);assert.equal(second.opts.canWrite(),true);assert.equal(second.opts.allocateClientSeq(),1);
 await h.connection.selectReading(first,second);assert.equal(first.opts.canWrite(),true);assert.equal(second.opts.canWrite(),false);
 assert.equal(first.opts.allocateClientSeq(),2);
});
test('any pending retained draft blocks switching and another append without destroying the original query lane',async()=>{
 const h=readingSetup();h.work();await h.connection.startReading(null);const first=h.connection.getReadingController();
 assert.equal(typeof h.connection.startAdditionalReading,'function');await h.connection.startAdditionalReading(null,first);const second=h.connection.getReadingController();
 for(const status of ['unknown','syncing','recording']){
  first.set(status,true);await assert.rejects(h.connection.selectReading(first,second),{code:'FIELD_READING_BUSY'});
  await assert.rejects(h.connection.startAdditionalReading(null,second),{code:'FIELD_READING_BUSY'});
  assert.strictEqual(h.connection.getReadingController(),second);assert.equal(second.opts.canWrite(),false);assert.equal(first.invalidated,false);
 }
 assert.equal(h.children.length,2);
});
test('recorded active reading cannot hide a retained unfinished draft from work/removal guards',async()=>{
 const h=readingSetup();h.work();await h.connection.startReading(null);const first=h.connection.getReadingController();
 assert.equal(typeof h.connection.startAdditionalReading,'function');await h.connection.startAdditionalReading(null,first);const second=h.connection.getReadingController();second.set('recorded');
 assert.equal(h.guard(),false);await assert.rejects(h.connection.startReading(null),{code:'FIELD_READING_BUSY'});
 await assert.rejects(h.connection.removeReading('other-line','other-reading'),{code:'FIELD_READING_BUSY'});
 await h.connection.selectReading(first,second);first.set('recorded');assert.equal(h.guard(),true);
});
test('qualification or actual work replacement fences all retained drafts and refuses stale selection targets',async()=>{
 for(const replacement of ['work','qualification']){
  const h=readingSetup();h.work();await h.connection.startReading(null);const first=h.connection.getReadingController();
  assert.equal(typeof h.connection.startAdditionalReading,'function');await h.connection.startAdditionalReading(null,first);const second=h.connection.getReadingController();
  if(replacement==='work')h.work('work-B');else{h.leave();h.requalify();}
  const fresh=h.connection.getReadingController();assert.equal(first.invalidated,true);assert.equal(second.invalidated,true);
  await assert.rejects(h.connection.selectReading(first,fresh),{code:'FIELD_READING_UNAVAILABLE'});
  await assert.rejects(h.connection.startAdditionalReading(null,second),{code:'FIELD_READING_UNAVAILABLE'});
  assert.equal(h.connection.getReadingDrafts().length,0);assert.equal(fresh.calls.length,0);
 }
});
test('draft collection is a stable readonly view and excludes an unstarted replacement',async()=>{
 const h=readingSetup();h.work();assert.equal(typeof h.connection.getReadingDrafts,'function');
 const empty=h.connection.getReadingDrafts();assert.equal(empty.length,0);assert.strictEqual(h.connection.getReadingDrafts(),empty);
 await h.connection.startReading(null);const rows=h.connection.getReadingDrafts();assert.equal(rows.length,1);
 assert.strictEqual(h.connection.getReadingDrafts(),rows);assert.ok(Object.isFrozen(rows)&&Object.isFrozen(rows[0]));
 assert.throws(()=>rows.push({}));
 assert.equal(rows[0].number,1);
});
test('an idle replacement may append without discarding other unfinished drafts',async()=>{
 const h=readingSetup();h.work();await h.connection.startReading(null);const first=h.connection.getReadingController();
 await h.connection.startAdditionalReading(null,first);const second=h.connection.getReadingController();second.set('idle');
 await h.connection.startAdditionalReading(null,second);assert.equal(first.invalidated,false);assert.equal(second.calls.length,2);
 assert.equal(h.children.length,2);assert.equal(h.connection.getReadingDrafts().length,2);
});
