import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
const runtime=new URL('../node_modules/',import.meta.url).pathname;
const built=await build({entryPoints:[new URL('./FieldConnectionEntry.jsx',import.meta.url).pathname],bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'react-runtime',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:'file://'+runtime+(a.path==='react'?'react/index.js':'react/jsx-runtime.js'),external:true}));}}]});
const entry=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

function fixture({status='ready',unit='kg',pending=0}={}){
 const events=[],view={workId:'work-A',kernel:{result:{state:{lifecycle:'open',lines:{}},summary:{lifecycle:'open'}}},fieldState:{fieldPart:{status:'weighing'}},readingSources:[]};
 let parentState={status:'ready',workId:'work-A',view,error:null};
 let readingState={status,lineId:'line-A',readingId:'reading-A',draft:{itemId:'P1',unitCode:unit,weight:'55.',deductionWeight:'2'},canEdit:['ready','unknown'].includes(status),canRecord:status==='ready',pendingCount:pending,error:null};
 let sessionState={status:'paired',error:null,revision:1};
 const session={getSnapshot:()=>sessionState};
 const parent={getSnapshot:()=>parentState,newWork(){events.push(['newWork']);},queryCreate(){events.push(['queryCreate']);},refresh(){events.push(['refreshWork']);}};
 const child={getSnapshot:()=>readingState,hasPending:()=>pending>0,setInput(field,value){events.push(['raw',field,value]);return Promise.resolve();},completeReading(){events.push(['record']);return Promise.resolve();},queryPending(){events.push(['queryReading']);return Promise.resolve();},refresh(){events.push(['refreshReading']);return Promise.resolve();}};
 const product={productId:'P1',name:'鉄くず',categoryId:'C1',category:'鉄',unitCode:unit,unitState:'KNOWN',defaultWeightDeductionRaw:'9',masterRevision:1};
 const catalogState={status:'ready',items:[product],complete:true,error:null};
 const catalog={getSnapshot:()=>catalogState,loadFirst(){events.push(['loadFirst']);},loadMore(){events.push(['loadMore']);}};
 let currentParent=parent,currentChild=child;
 const drafts=[{controller:child,state:readingState,number:1}];
 const connection={getController:()=>currentParent,getReadingController:()=>currentChild,getReadingDrafts:()=>drafts,getCatalogController:()=>catalog,getRemovalController:()=>null,
  selectReadingProduct(p,expected){events.push(['product',p,expected]);return Promise.resolve();},startReading(p,expected){events.push(['start',p,expected]);return Promise.resolve();},startAdditionalReading(p,expected){events.push(['next',p,expected]);return Promise.resolve();},selectReading(target,expected){events.push(['select',target,expected]);return Promise.resolve();}};
 const bind=()=>entry.createFieldLiveBindings?.({session,connection,parent,reading:child,catalog,onFailure:code=>events.push(['failure',code])});
 return {bind,events,parent,child,connection,session,catalog,product,parentState,readingState,catalogState,drafts,
  changeParent(v){currentParent=v;},changeChild(v){currentChild=v;},changeWork(id){parentState={...parentState,workId:id,view:{...view,workId:id}};},changeSession(v){sessionState=v;},changeReading(v){readingState={...readingState,...v};drafts[0].state=readingState;}};
}
test('compact raw input passes empty and tail-dot strings to the exact existing child, without default deduction or render effects',async()=>{
 const f=fixture(),b=f.bind();assert.deepEqual(f.events,[]);
 assert.equal(await b?.actions.rawInput({workId:'work-A',lineId:'line-A',readingId:'reading-A'},'weight','55.'),true);
 assert.equal(await b.actions.rawInput({workId:'work-A',lineId:'line-A',readingId:'reading-A'},'weight',''),true);
 assert.deepEqual(f.events,[['raw','weight','55.'],['raw','weight','']]);
});
test('old compact button cannot write after work, parent, child or qualification changes even when tuple text matches',async()=>{
 for(const mutate of [f=>f.changeWork('work-B'),f=>f.changeParent({...f.parent}),f=>f.changeChild({...f.child}),f=>f.changeSession({status:'error',error:'FIELD_QUALIFICATION_FAILED',revision:2})]){
  const f=fixture(),b=f.bind();mutate(f);
  assert.equal(await b?.actions.rawInput({workId:'work-A',lineId:'line-A',readingId:'reading-A'},'weight','87.'),false);
  assert.deepEqual(f.events,[]);
 }
});
test('raw target identity and deduction capability are rechecked at click time',async()=>{
 const f=fixture(),b=f.bind();
 assert.equal(await b?.actions.rawInput({workId:'work-A',lineId:'line-A',readingId:'other'},'weight','87.'),false);
 assert.equal(await b?.actions.rawInput({workId:'work-A',lineId:'line-A',readingId:'reading-A'},'itemId','P2'),false);
 f.changeReading({draft:{...f.readingState.draft,unitCode:'本'}});
 assert.equal(await b?.actions.rawInput({workId:'work-A',lineId:'line-A',readingId:'reading-A'},'deductionWeight','3'),false);
 assert.deepEqual(f.events,[]);
});
test('unknown keeps local raw and product intent on the original child; record, next and new arrival are unavailable',async()=>{
 const f=fixture({status:'unknown',pending:1}),b=f.bind(),scope={workId:'work-A',lineId:'line-A',readingId:'reading-A'};
 assert.equal(b?.capabilities.input,true);assert.equal(b?.capabilities.record,false);assert.equal(b?.capabilities.next,false);assert.equal(b?.capabilities.newWork,false);
 assert.equal(await b.actions.rawInput(scope,'weight','11.'),true);
 assert.equal(await b.actions.selectProduct(scope,f.product),true);
 assert.equal(await b.actions.recordReading(scope),false);assert.equal(await b.actions.nextReading({workId:'work-A'}),false);assert.equal(await b.actions.newWork({workId:'work-A'}),false);
 assert.deepEqual(f.events,[['raw','weight','11.'],['product',f.product,f.child]]);
});
test('unknown recovery uses only captured original query, never record, send or a replacement child',async()=>{
 const f=fixture({status:'unknown',pending:1}),b=f.bind(),scope={kind:'reading',workId:'work-A',lineId:'line-A',readingId:'reading-A'};
 assert.equal(await b?.actions.status.queryReading.run(scope),true);assert.deepEqual(f.events,[['queryReading']]);
 f.changeChild({...f.child});assert.equal(await b.actions.status.queryReading.run(scope),false);assert.deepEqual(f.events,[['queryReading']]);
});
test('catalog selection passes exact live DTO and expected original child; stale and failed catalogs do not write',async()=>{
 const f=fixture(),b=f.bind(),scope={workId:'work-A',lineId:'line-A',readingId:'reading-A'};
 assert.equal(await b?.actions.selectProduct(scope,f.product),true);assert.deepEqual(f.events,[['product',f.product,f.child]]);
 f.catalogState.status='error';assert.equal(await b.actions.selectProduct(scope,f.product),false);
 f.catalogState.status='ready';assert.equal(await b.actions.selectProduct(scope,{...f.product,masterRevision:2}),false);
 assert.equal(f.events.length,1);
});
test('record and next recheck the runtime lifecycle (a completed field part does not lock them) and preserve the original expected child',async()=>{
 const f=fixture(),b=f.bind(),scope={workId:'work-A',lineId:'line-A',readingId:'reading-A'};
 f.child.completeReading=()=>{f.events.push(['record']);f.changeReading({status:'recorded',canEdit:false,canRecord:false});};
 assert.equal(await b?.actions.recordReading(scope),true);assert.deepEqual(f.events,[['record']]);
 f.parentState.view.kernel.result.state.lifecycle='reviewing';
 assert.equal(await b.actions.nextReading({workId:'work-A'}),false);
 assert.equal(await b.actions.rawInput(scope,'weight','90'),false);assert.equal(f.events.length,1);
});
test('starting a weight-first reading coalesces repeated clicks and confirms the same newly accepted child',async()=>{
 const f=fixture();f.changeReading({lineId:null,readingId:null,status:'idle',canEdit:false,canRecord:false});let resolve;
 const next={getSnapshot:()=>({status:'ready',lineId:'line-B',readingId:'reading-B',canEdit:true}),hasPending:()=>false};
 f.connection.startAdditionalReading=()=>{f.events.push(['next']);f.changeChild(next);return new Promise(r=>{resolve=r;});};
 const b=f.bind(),first=b.actions.nextReading({workId:'work-A'}),second=b.actions.nextReading({workId:'work-A'});
 resolve();assert.equal(await first,true);assert.equal(await second,false);assert.deepEqual(f.events,[['next']]);
});
test('a new reading with an unknown outcome or a substituted selected child cannot confirm entry',async()=>{
 for(const replace of [false,true]){
  const f=fixture();let resolve;
  const next={getSnapshot:()=>({status:replace?'ready':'unknown',lineId:'line-B',readingId:'reading-B',canEdit:true}),hasPending:()=>!replace};
  f.connection.startAdditionalReading=()=>{f.changeChild(next);return new Promise(r=>{resolve=r;});};
  const b=f.bind(),operation=b.actions.nextReading({workId:'work-A'});
  if(replace)f.changeChild({...next});resolve();assert.equal(await operation,false);assert.deepEqual(f.events,[]);
 }
});
test('product-first start after a recorded child confirms the replacement accepted child without changing the old reading',async()=>{
 const f=fixture({status:'recorded'}),next={getSnapshot:()=>({status:'ready',lineId:'line-B',readingId:'reading-B',canEdit:true}),hasPending:()=>false};
 f.connection.startReading=(product,expected)=>{f.events.push(['start',product,expected]);f.changeChild(next);return Promise.resolve();};
 const b=f.bind();assert.equal(await b.actions.selectProduct({workId:'work-A',lineId:'line-A',readingId:'reading-A'},f.product),true);
 assert.deepEqual(f.events,[['start',f.product,f.child]]);assert.equal(f.child.getSnapshot().status,'recorded');
});
test('recording an unknown producer outcome cannot report confirmed completion',async()=>{
 const f=fixture();f.child.completeReading=()=>{f.changeReading({status:'unknown',canRecord:false});};
 const b=f.bind();assert.equal(await b.actions.recordReading({workId:'work-A',lineId:'line-A',readingId:'reading-A'}),false);
});
test('late action failure cannot publish a new child error or private exception',async()=>{
 const f=fixture();let reject;
 f.child.setInput=()=>new Promise((_,r)=>{reject=r;});const b=f.bind();
 const operation=b?.actions.rawInput({workId:'work-A',lineId:'line-A',readingId:'reading-A'},'weight','12.');
 assert.ok(operation instanceof Promise);
 f.changeChild({...f.child});reject(Object.assign(Error('PRIVATE'),{code:'PRIVATE'}));
 assert.equal(await operation,false);assert.deepEqual(f.events,[]);
});
test('recorded, blocked and recording snapshots keep raw but refuse editing, and unsupported correction is never enabled',async()=>{
 for(const status of ['recorded','blocked','recording']){
  const f=fixture({status}),b=f.bind();assert.equal(b?.capabilities.input,false);
  assert.equal(await b?.actions.rawInput({workId:'work-A',lineId:'line-A',readingId:'reading-A'},'weight','90'),false);
  assert.equal(b?.capabilities.correct,false);assert.deepEqual(f.events,[]);
 }
});
test('another pending retained reading blocks compact edits and transitions even if the selected child can edit',async()=>{
 const f=fixture(),b=f.bind();
 f.drafts.push({controller:{hasPending:()=>true},state:{lineId:'line-B',readingId:'reading-B',status:'unknown'},number:2});
 assert.equal(b.capabilities.input,false);assert.equal(b.capabilities.next,false);
 assert.equal(await b.actions.selectProduct({workId:'work-A',lineId:'line-A',readingId:'reading-A'},f.product),false);
 assert.equal(await b.actions.recordReading({workId:'work-A',lineId:'line-A',readingId:'reading-A'}),false);
 assert.deepEqual(f.events,[]);
});
test('a late failed next-reading action does not attach an error to a different current child',async()=>{
 const f=fixture();let reject;
 f.connection.startAdditionalReading=()=>new Promise((_,r)=>{reject=r;});
 const b=f.bind(),operation=b.actions.nextReading({workId:'work-A'});
 f.changeChild({...f.child});reject(Error('PRIVATE'));
 assert.equal(await operation,false);assert.deepEqual(f.events,[]);
});
test('original removal query refuses a changed target on the same controller object',async()=>{
 const f=fixture(),state={status:'unknown',lineId:'line-A',readingId:'reading-A'};
 const removal={getSnapshot:()=>state,hasPending:()=>true,queryPending(){f.events.push(['removalQuery']);}};
 f.connection.getRemovalController=()=>removal;
 const b=entry.createFieldLiveBindings({session:f.session,connection:f.connection,parent:f.parent,reading:f.child,removal,catalog:f.catalog});
 const scope={workId:'work-A',lineId:'line-A',readingId:'reading-A'};
 assert.equal(await b.actions.status.queryRemoval.run(scope),true);
 state.lineId='line-B';state.readingId='reading-B';
 assert.equal(await b.actions.status.queryRemoval.run(scope),false);
 assert.equal(await b.actions.status.queryRemoval.run({workId:'work-A',lineId:'line-B',readingId:'reading-B'}),false);
 assert.deepEqual(f.events,[['removalQuery']]);
});

test('a recorded row this terminal wrote can be corrected: begin through the connection, record sends the correction, cancel sends nothing',async()=>{
 const f=fixture({status:'recorded'});const calls=[];
 f.connection.canCorrect=c=>c===f.child&&f.child.getSnapshot().status==='recorded';
 f.connection.beginCorrection=(target,expected)=>{calls.push(['begin',target===f.child,expected===f.child]);f.changeReading({status:'ready',canEdit:true,correcting:true,canRecord:false});return Promise.resolve();};
 f.child.submitCorrection=()=>{calls.push(['submit']);f.changeReading({status:'recorded',canEdit:false,correcting:false,canRecord:false});return Promise.resolve();};
 f.child.cancelCorrection=()=>{calls.push(['cancel']);f.changeReading({status:'recorded',canEdit:false,correcting:false});return Promise.resolve();};
 const scope={workId:'work-A',lineId:'line-A',readingId:'reading-A'};
 let b=f.bind();assert.equal(b.canCorrect(scope),true);assert.equal(b.canCorrect({...scope,readingId:'other'}),false);
 assert.equal(await b.actions.beginCorrection(scope),true);assert.deepEqual(calls[0],['begin',true,true]);
 f.changeReading({canRecord:true});b=f.bind();
 assert.equal(b.capabilities.record,true);
 assert.equal(await b.actions.recordReading(scope),true);assert.deepEqual(calls.at(-1),['submit']);assert.ok(!f.events.some(e=>e[0]==='record'),'a correction is not a second completeReading');
 f.changeReading({status:'ready',canEdit:true,correcting:true});b=f.bind();
 assert.equal(await b.actions.cancelCorrection(scope),true);assert.deepEqual(calls.at(-1),['cancel']);
});
test('nothing can be corrected when the connection says no (adopted line, restored read-only row, other terminal)',async()=>{
 const f=fixture({status:'recorded'});f.connection.canCorrect=()=>false;f.connection.beginCorrection=()=>assert.fail('not called');
 const b=f.bind(),scope={workId:'work-A',lineId:'line-A',readingId:'reading-A'};
 assert.equal(b.canCorrect(scope),false);assert.equal(await b.actions.beginCorrection(scope),false);
});

test('record and next: records first, then starts the next reading; a failed record does not start another reading',async()=>{
 const scope={workId:'work-A',lineId:'line-A',readingId:'reading-A'};
 const f=fixture();let b=f.bind();
 f.child.completeReading=()=>{f.events.push(['record']);f.changeReading({status:'recorded',canEdit:false,canRecord:false});};
 assert.equal(typeof b.actions.recordAndNext,'function');
 const nextChild={getSnapshot:()=>({status:'ready',lineId:'line-B',readingId:'reading-B',canEdit:true}),hasPending:()=>false};
 f.connection.startAdditionalReading=()=>{f.events.push(['next']);f.changeChild(nextChild);return Promise.resolve();};
 assert.equal(await b.actions.recordAndNext(scope),true);
 const names=f.events.map(e=>e[0]);
 assert.ok(names.indexOf('record')>=0&&names.indexOf('next')>names.indexOf('record'),'record, then next: '+names.join(','));
 const g=fixture({status:'unknown'});const c=g.bind();
 assert.equal(await c.actions.recordAndNext(scope),false);assert.ok(!g.events.some(e=>e[0]==='next'||e[0]==='record'));
});

test('send to the office: offered when the connection says so, runs through the connection once, and its unknown answer is queried only', async () => {
 const f = fixture({ status: 'recorded' }); const calls = [];
 f.connection.canSendToOffice = () => true;
 let submit;
 f.connection.sendToOffice = () => { calls.push('send'); submit.status = 'sent'; return Promise.resolve(); };
 submit = { status: 'idle', getSnapshot() { return { status: this.status, error: 'FIELD_SUBMIT_UNKNOWN' }; }, queryPending() { calls.push('query'); return Promise.resolve(); } };
 f.connection.getSubmitController = () => submit;
 const b = f.bind(), scope = { workId: 'work-A' };
 assert.equal(b.capabilities.sendOffice, true);
 assert.equal(await b.actions.sendToOffice(scope), true); assert.deepEqual(calls, ['send']);
 submit.status = 'unknown'; const b2 = f.bind();
 assert.equal(b2.actions.status.querySubmit.enabled, true);
 assert.equal(await b2.actions.status.querySubmit.run({ kind: 'work', workId: 'work-A' }), true); assert.deepEqual(calls, ['send', 'query']);
 f.connection.canSendToOffice = () => false;
 assert.equal(f.bind().capabilities.sendOffice, false);
 assert.equal(await f.bind().actions.sendToOffice(scope), false); assert.equal(calls.length, 2, 'a refused send never reaches the connection');
});

test('record and next carries the item: the next reading starts on the same catalog item (pre-selected, still changeable); without a live catalog match it starts weight-first', async () => {
 const scope = { workId: 'work-A', lineId: 'line-A', readingId: 'reading-A' };
 const make = () => {
  const f = fixture(); const starts = [];
  f.child.completeReading = () => { f.events.push(['record']); f.changeReading({ status: 'recorded', canEdit: false, canRecord: false }); };
  const nextChild = { getSnapshot: () => ({ status: 'ready', lineId: 'line-B', readingId: 'reading-B', canEdit: true }), hasPending: () => false };
  f.connection.startAdditionalReading = (p, expected) => { starts.push([p, expected]); f.changeChild(nextChild); return Promise.resolve(); };
  return { f, starts };
 };
 const a = make();
 assert.equal(await a.f.bind().actions.recordAndNext(scope), true);
 assert.equal(a.starts.length, 1); assert.strictEqual(a.starts[0][0], a.f.product, 'the live catalog row of the item just recorded');
 const b = make(); b.f.catalogState.items = [];
 assert.equal(await b.f.bind().actions.recordAndNext(scope), true);
 assert.equal(b.starts[0][0], null, 'no matching live catalog row: weight first, as before');
});

test('a known send waiting for settlement offers only its original result recovery and rechecks qualification', async () => {
 const f=fixture({status:'recorded'}),calls=[];
 const submit={getSnapshot:()=>({status:'blocked',error:'FIELD_SUBMIT_SNAPSHOT_FAILED'}),queryPending:async()=>{calls.push('query');}};
 f.connection.getSubmitController=()=>submit;f.connection.canSendToOffice=()=>false;
 const b=f.bind(),scope={kind:'work',workId:'work-A'};
 assert.equal(b.actions.status.querySubmit.enabled,true);
 assert.equal(await b.actions.status.querySubmit.run(scope),true);
 assert.equal(await b.actions.sendToOffice?.(scope),undefined);
 f.changeSession({status:'error',error:'FIELD_QUALIFICATION_FAILED'});
 assert.equal(await b.actions.status.querySubmit.run(scope),false);
 assert.deepEqual(calls,['query']);
});
