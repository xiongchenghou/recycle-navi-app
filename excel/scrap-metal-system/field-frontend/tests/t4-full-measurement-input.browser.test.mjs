import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile, mkdir} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';

const root=new URL('../src/',import.meta.url).pathname;
const source=await readFile(process.env.T4_DEDUCTION_CONNECTED_SOURCE||root+'FieldLiveConnected.jsx','utf8');
// The T4 detail (T4Detail.jsx) carries its own stylesheets; esbuild drops CSS imports here, so they are served beside.
const css=(await Promise.all(['FieldLiveCompact.css','T4v19.css','T4Screens.css'].map(name=>readFile(root+name,'utf8')))).join('\n');
// Real Connected -> bindings -> Compact composition. Only the controller transport
// is synthetic: its first input holds an ACK/read barrier until the test releases it.
const harness=`
import {createRoot} from 'react-dom/client';
import {calculateFieldFiveMeasurement} from './fieldFiveMeasurement.mjs';
function DeductionHarness(){
 const [draft,setDraft]=useState({itemId:'101',unitCode:'kg',weight:'85.2',deductionWeight:'3.2',tareWeight:'5.2',dustRate:'5'});
 const [busy,setBusy]=useState(false),[state,setState]=useState('ready'),[scopeValid,setScopeValid]=useState(true),[recorded,setRecorded]=useState(false),[correcting,setCorrecting]=useState(false);
 const latest=useRef(null),ack=useRef(null);
 const fixed=useMemo(()=>{
  const sessionState={status:'paired',error:null};
  const catalogState={status:'ready',items:[{productId:'101',name:'鉄くず',unitCode:'kg',masterRevision:1,defaultDustRateRaw:'5'}],complete:true,error:null};
  const session={getSnapshot:()=>sessionState,subscribe:()=>()=>{}};
  const parent={getSnapshot:()=>latest.current.work,subscribe:()=>()=>{},refresh:async()=>{}};
  const reading={getSnapshot:()=>latest.current.raw,subscribe:()=>()=>{},hasPending:()=>latest.current.raw.pendingCount>0,
   setInput:(field,value)=>{
    const s=latest.current.raw;
    window.writes.push({scope:{workId:latest.current.work.workId,lineId:s.lineId,readingId:s.readingId},field,value});
    setDraft(previous=>({...previous,[field]:value}));
    if(window.holdAck&&window.writes.length===1){setBusy(true);return new Promise(resolve=>{ack.current=resolve;});}
    return Promise.resolve();
   },queryPending:async()=>{},cancelCorrection:async()=>{setCorrecting(false);setState('recorded');setDraft({itemId:'101',unitCode:'kg',weight:'85.2',deductionWeight:'3.2',tareWeight:'5.2',dustRate:'5'});await new Promise(r=>setTimeout(r,0));}};
  const catalog={getSnapshot:()=>catalogState,subscribe:()=>()=>{}};
  const connection={getController:()=>latest.current.scopeValid?parent:null,getReadingController:()=>reading,
   getReadingDrafts:()=>latest.current.drafts,getRemovalController:()=>null,getCatalogController:()=>catalog,
   isDurable:()=>true,canSendToOffice:()=>false,canCorrect:()=>latest.current.raw.status==='recorded'&&latest.current.scopeValid,beginCorrection:async()=>{setCorrecting(true);setState('ready');await new Promise(r=>setTimeout(r,0));}};
  return {session,parent,reading,catalog,connection};
 },[]);
 let measurementValid=false;try{measurementValid=calculateFieldFiveMeasurement(draft).valid;}catch{}
 const raw={status:state==='ready'&&busy?'syncing':state,lineId:'line',readingId:'reading',draft,correcting,canEdit:state==='ready',canRecord:correcting&&measurementValid,pendingCount:busy?1:0,error:null};
 const work={status:busy?'loading':'ready',error:null,workId:'work',view:{workId:'work',atCursor:{epoch:1},
  kernel:{result:{state:{lifecycle:'open',lines:recorded?{line:{readings:{reading:{inputs:draft,recorded:{value:72.8,unitCode:'kg',source:'small'}}}}}:{}},summary:{plate:{number:'1234'}}}},
  readingSources:recorded?[{lineId:'line',readingId:'reading',sourceStatus:'AUTHORITATIVE',recordedSource:{productId:'101',masterRevision:1,grossDecimal:'85.2',deductionDecimal:'3.2',tareDecimal:'5.2',dustRateDecimal:'5',measurementVersion:2,unitCode:'kg',sourceVersion:1}}]:[],fieldState:{fieldPart:{status:'weighing'},sourceStates:[]}}};
 const drafts=[{controller:fixed.reading,state:raw,number:1}];
 latest.current={raw,work,drafts,scopeValid};
 window.writes=window.writes||[];window.currentDraft=draft;
 window.finishAck=()=>{setBusy(false);ack.current?.();ack.current=null;};
 window.setReadingState=value=>{setBusy(false);setState(value);};
 window.changeUnit=value=>setDraft(previous=>({...previous,unitCode:value}));
 window.loseScope=()=>setScopeValid(false);window.makeRecorded=()=>{setRecorded(true);setState('recorded');setCorrecting(false);};window.originalSource=work.view.readingSources[0]?.recordedSource;
 return <div className="c-field-connection-live c-field-connection-has-work"><FieldLiveConnected {...fixed}
  work={work} raw={raw} drafts={drafts} removalState={{}} submitState={{}} locale="ja"
  readingCopy={{conflict:'unit conflict',failed:'input failed'}}/></div>;
}
createRoot(document.getElementById('root')).render(<DeductionHarness/>);`;


test('full measurement Connected uses four scoped manual keypads with derived dust and net',async t=>{
 const built=await build({stdin:{contents:source+harness,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'empty'}});
 const script=built.outputFiles[0].text;
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/app.js'?'application/javascript':req.url==='/app.css'?'text/css':'text/html');res.end(req.url==='/app.js'?script:req.url==='/app.css'?css:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
 try{
  browser=await chromium.launch(chromiumOptions);
  const page=await browser.newPage({viewport:{width:720,height:1199},hasTouch:true,isMobile:true});page.setDefaultTimeout(2500);
  await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  const open=async(field,selector)=>{await page.locator(selector).first().tap();await page.locator(`[data-floating-keypad][data-field="${field}"]`).waitFor();};
  await t.test('five values render and four numeric cells open only by explicit tap; rate uses percent',async()=>{
   await page.goto(origin);await page.locator('[data-et-tare]').first().waitFor();
   assert.equal(await page.locator('[data-floating-keypad]').count(),0);
   assert.match(await page.locator('[data-et-garbage-weight]').first().textContent(),/4/);
   assert.match(await page.locator('[data-et-net]').first().textContent(),/72.8/);
   for(const [field,selector] of [['weight','[data-et-weight]'],['tareWeight','[data-et-tare]'],['dustRate','[data-et-garbage-rate]'],['deductionWeight','[data-et-deduction]']]){
    await open(field,selector);assert.match(await page.locator('[data-floating-keypad]').textContent(),field==='dustRate'?/%/:/kg/);
    await page.keyboard.press('Escape');await page.locator('[data-floating-keypad]').waitFor({state:'detached'});
   }
   assert.deepEqual(await page.evaluate(()=>window.writes),[]);
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  });
  await t.test('tare and percent buffer only inside their original scope during ACK; resumed writes retain the field',async()=>{
   for(const [field,selector] of [['tareWeight','[data-et-tare]'],['dustRate','[data-et-garbage-rate]']]){
    await page.goto(origin);await page.evaluate(()=>window.holdAck=true);await open(field,selector);
    await page.locator('[data-key="1"]').tap();await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.canInput==='false');
    await page.locator('[data-key="2"]').tap();assert.equal(await page.locator('[data-keypad-expression]').textContent(),'12');
    assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>[x.field,x.value]),[[field,'1']]);
    await page.locator('[data-key="Enter"]').tap();await page.evaluate(()=>window.finishAck());await page.waitForFunction(f=>window.currentDraft[f]==='12',field);
    assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>[x.field,x.value]),[[field,'1'],[field,'12']]);
   }
  });
  await t.test('an existing recorded source stays immutable while all four current correction fields remain editable',async()=>{
   await page.goto(origin);await page.evaluate(()=>window.makeRecorded());
   await open('weight','[data-et-weight]');await page.locator('[data-key="1"]').tap();await page.locator('[data-key="0"]').tap();await page.locator('[data-key="0"]').tap();await page.locator('[data-key="Enter"]').tap();await page.locator('[data-floating-keypad]').waitFor({state:'detached'});
   for(const selector of ['[data-et-weight]','[data-et-tare]','[data-et-garbage-rate]','[data-et-deduction]'])assert.equal(await page.locator(selector).first().isDisabled(),false,selector+' must be editable during this correction');
   for(const [field,selector,value] of [['tareWeight','[data-et-tare]','7'],['dustRate','[data-et-garbage-rate]','6'],['deductionWeight','[data-et-deduction]','4']]){await open(field,selector);await page.locator('[data-key="'+value+'"]').tap();await page.locator('[data-key="Enter"]').tap();await page.locator('[data-floating-keypad]').waitFor({state:'detached'});assert.equal(await page.evaluate(f=>window.currentDraft[f],field),value);}
   const original=await page.evaluate(()=>window.originalSource);assert.equal(original.grossDecimal,'85.2');assert.equal(original.tareDecimal,'5.2');assert.equal(original.dustRateDecimal,'5');assert.equal(original.deductionDecimal,'3.2');
  });
  await t.test('each recorded numeric cell explicitly enters correction on the selected field without a write until typing',async()=>{
   for(const [field,selector] of [['weight','[data-et-weight]'],['tareWeight','[data-et-tare]'],['dustRate','[data-et-garbage-rate]'],['deductionWeight','[data-et-deduction]']]){
    await page.goto(origin);await page.evaluate(()=>window.makeRecorded());await open(field,selector);
    assert.equal(await page.locator('[data-t4-detail]').getAttribute('data-correcting'),'true');assert.deepEqual(await page.evaluate(()=>window.writes),[]);
    assert.equal(await page.locator('[data-key="4"]').isDisabled(),false);await page.locator('[data-key="4"]').tap();await page.waitForFunction(()=>window.writes.length>0);assert.equal(await page.evaluate(()=>window.writes[0].field),field);
   }
  });
  await t.test('invalid correction shows its row and existing measurement reason only after keypad closes, then cancel keeps the original source',async()=>{
   await page.goto(origin);await page.evaluate(()=>window.makeRecorded());const original=await page.evaluate(()=>window.originalSource);
   for(const [field,selector,value] of [['weight','[data-et-weight]','100'],['tareWeight','[data-et-tare]','10'],['dustRate','[data-et-garbage-rate]','10'],['deductionWeight','[data-et-deduction]','100']]){
    await open(field,selector);for(const key of value)await page.locator('[data-key="'+key+'"]').tap();
    assert.equal(await page.locator('[data-check-measurement="true"]').count(),0,'no measurement note while keypad is open');
    await page.locator('[data-key="Enter"]').tap();await page.locator('[data-floating-keypad]').waitFor({state:'detached'});
    if(field==='dustRate')assert.equal(await page.locator('[data-send-correction]').isDisabled(),false,'valid 100/10/10/3.2 is still saveable');
   }
   assert.equal(await page.locator('[data-send-correction]').isDisabled(),true);
   await page.locator('.t4-foot [data-check-measurement="true"]').waitFor();
   assert.match(await page.locator('[data-check-measurement="true"]').textContent(),/明細 1.*重量・雑質率を確認してください/);
   await open('deductionWeight','[data-et-deduction]');assert.equal(await page.locator('[data-check-measurement="true"]').count(),0);await page.keyboard.press('Escape');await page.locator('[data-floating-keypad]').waitFor({state:'detached'});
   await page.locator('[data-cancel-correction]').tap();await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.correcting==='false');
   assert.equal(await page.locator('[data-check-measurement="true"]').count(),0);assert.deepEqual(await page.evaluate(()=>window.originalSource),original);
   assert.deepEqual(await page.evaluate(()=>window.currentDraft),{itemId:'101',unitCode:'kg',weight:'85.2',deductionWeight:'3.2',tareWeight:'5.2',dustRate:'5'});
   assert.equal(await page.locator('[data-et-net]').first().evaluate(el=>el.firstChild.textContent),'72.8');
  });
  await t.test('rate 101 never enters raw state or transport; each new field closes for unknown and lost scope',async()=>{
   await page.goto(origin);await open('dustRate','[data-et-garbage-rate]');
   for(const key of ['1','0','1'])await page.locator(`[data-key="${key}"]`).tap();
   assert.equal(await page.evaluate(()=>window.currentDraft.dustRate),'10');
   assert.equal((await page.evaluate(()=>window.writes)).some(w=>w.value==='101'),false);
   for(const [field,selector] of [['tareWeight','[data-et-tare]'],['dustRate','[data-et-garbage-rate]']])for(const state of ['unknown','blocked','inactive','recorded','lost-scope']){
    await page.goto(origin);await open(field,selector);await page.evaluate(value=>value==='lost-scope'?window.loseScope():window.setReadingState(value),state);
    await page.waitForFunction(()=>document.querySelector('[data-key="4"]')?.disabled===true);await page.keyboard.press('4');assert.deepEqual(await page.evaluate(()=>window.writes),[]);
   }
  });
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
