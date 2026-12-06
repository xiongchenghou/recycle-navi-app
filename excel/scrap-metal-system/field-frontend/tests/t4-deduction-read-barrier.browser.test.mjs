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
function DeductionHarness(){
 const [draft,setDraft]=useState({itemId:'101',unitCode:'kg',weight:'55',deductionWeight:''});
 const [busy,setBusy]=useState(false),[state,setState]=useState('ready'),[scopeValid,setScopeValid]=useState(true);
 const latest=useRef(null),ack=useRef(null);
 const fixed=useMemo(()=>{
  const sessionState={status:'paired',error:null};
  const catalogState={status:'ready',items:[{productId:'101',name:'鉄くず',unitCode:'kg',masterRevision:1}],complete:true,error:null};
  const session={getSnapshot:()=>sessionState,subscribe:()=>()=>{}};
  const parent={getSnapshot:()=>latest.current.work,subscribe:()=>()=>{},refresh:async()=>{}};
  const reading={getSnapshot:()=>latest.current.raw,subscribe:()=>()=>{},hasPending:()=>latest.current.raw.pendingCount>0,
   setInput:(field,value)=>{
    const s=latest.current.raw;
    window.writes.push({scope:{workId:latest.current.work.workId,lineId:s.lineId,readingId:s.readingId},field,value});
    setDraft(previous=>({...previous,[field]:value}));
    if(window.writes.length===1){setBusy(true);return new Promise(resolve=>{ack.current=resolve;});}
    return Promise.resolve();
   },queryPending:async()=>{}};
  const catalog={getSnapshot:()=>catalogState,subscribe:()=>()=>{}};
  const connection={getController:()=>latest.current.scopeValid?parent:null,getReadingController:()=>reading,
   getReadingDrafts:()=>latest.current.drafts,getRemovalController:()=>null,getCatalogController:()=>catalog,
   isDurable:()=>true,canSendToOffice:()=>false};
  return {session,parent,reading,catalog,connection};
 },[]);
 const raw={status:state==='ready'&&busy?'syncing':state,lineId:'line',readingId:'reading',draft,canEdit:true,canRecord:false,pendingCount:busy?1:0,error:null};
 const work={status:busy?'loading':'ready',error:null,workId:'work',view:{workId:'work',atCursor:{epoch:1},
  kernel:{result:{state:{lifecycle:'open',lines:{}},summary:{plate:{number:'1234'}}}},
  readingSources:[],fieldState:{fieldPart:{status:'weighing'},sourceStates:[]}}};
 const drafts=[{controller:fixed.reading,state:raw,number:1}];
 latest.current={raw,work,drafts,scopeValid};
 window.writes=window.writes||[];window.currentDraft=draft;
 window.finishAck=()=>{setBusy(false);ack.current?.();ack.current=null;};
 window.setReadingState=value=>{setBusy(false);setState(value);};
 window.changeUnit=value=>setDraft(previous=>({...previous,unitCode:value}));
 window.loseScope=()=>setScopeValid(false);
 return <div className="c-field-connection-live c-field-connection-has-work"><FieldLiveConnected {...fixed}
  work={work} raw={raw} drafts={drafts} removalState={{}} submitState={{}} locale="ja"
  readingCopy={{conflict:'unit conflict',failed:'input failed'}}/></div>;
}
createRoot(document.getElementById('root')).render(<DeductionHarness/>);`;

test('deduction entry intent survives a read barrier while Connected retains trusted write gates',async t=>{
 const built=await build({stdin:{contents:source+harness,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'empty'}});
 const script=built.outputFiles[0].text;
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/app.js'?'application/javascript':req.url==='/app.css'?'text/css':'text/html');res.end(req.url==='/app.js'?script:req.url==='/app.css'?css:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
 try{
  browser=await chromium.launch(chromiumOptions);
  const page=await browser.newPage({viewport:{width:1200,height:719},hasTouch:true,isMobile:true});page.setDefaultTimeout(2500);
  await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  const openDeduction=async()=>{await page.goto(origin);await page.locator('[data-et-deduction]').first().tap();await page.locator('[data-floating-keypad][data-field="deductionWeight"]').waitFor();};
  await t.test('kg deduction collects 12 locally during ACK loading and sends only to its original deduction scope after readiness',async()=>{
   await openDeduction();await page.locator('[data-key="1"]').tap();
   await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.canInput==='false');
   assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>[x.field,x.value]),[['deductionWeight','1']]);
   try{assert.equal(await page.locator('[data-key="2"]').isDisabled(),false,'same kg deduction keypad must remain locally usable during its ACK read');}
   catch(error){if(process.env.T4_DEDUCTION_EVIDENCE){await mkdir(process.env.T4_DEDUCTION_EVIDENCE,{recursive:true});await page.screenshot({path:process.env.T4_DEDUCTION_EVIDENCE+'/deduction-ack-disabled.png'});}throw error;}
   await page.locator('[data-key="2"]').tap();assert.equal(await page.locator('[data-keypad-expression]').textContent(),'12');
   assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>[x.field,x.value]),[['deductionWeight','1']],'closed trusted gate receives no second write');
   await page.locator('[data-key="Enter"]').tap();await page.locator('[data-floating-keypad]').waitFor({state:'detached'});
   assert.equal(await page.locator('[data-t4-detail]').getAttribute('data-buf'),'12');
   await page.evaluate(()=>window.finishAck());await page.waitForFunction(()=>window.currentDraft.deductionWeight==='12');
   assert.deepEqual(await page.evaluate(()=>window.writes),[
    {scope:{workId:'work',lineId:'line',readingId:'reading'},field:'deductionWeight',value:'1'},
    {scope:{workId:'work',lineId:'line',readingId:'reading'},field:'deductionWeight',value:'12'}]);
   assert.equal(await page.evaluate(()=>window.currentDraft.weight),'55','deduction input never becomes gross weight');
  });
  // DT3 2026-10-12: an unknown answer keeps deduction digits going through the guarded input (journalled behind the original).
  await t.test('an unknown answer keeps deduction digits going through the guarded input',async()=>{
   await openDeduction();await page.evaluate(()=>window.setReadingState('unknown'));
   await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.readingStatus==='unknown');
   assert.equal(await page.locator('[data-key="4"]').isDisabled(),false);await page.keyboard.press('4');
   await page.waitForFunction(()=>window.writes.length===1);
   assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>[x.field,x.value]),[['deductionWeight','4']]);
   await page.evaluate(()=>{window.writes.length=0;});
  });
  await t.test('blocked, inactive, recorded and lost scope still disable deduction keys and issue no write',async()=>{
   for(const state of ['blocked','inactive','recorded','lost-scope']){
    await openDeduction();await page.evaluate(value=>value==='lost-scope'?window.loseScope():window.setReadingState(value),state);
    await page.waitForFunction(()=>document.querySelector('[data-key="4"]')?.disabled===true);
    await page.keyboard.press('4');assert.deepEqual(await page.evaluate(()=>window.writes),[],state);
   }
  });
  await t.test('a real non-kg unit change retains the weight fallback and cannot accept deduction digits',async()=>{
   await openDeduction();await page.evaluate(()=>window.changeUnit('本'));
   await page.waitForFunction(()=>document.querySelector('[data-key="4"]')?.disabled===true);
   await page.keyboard.press('4');assert.deepEqual(await page.evaluate(()=>window.writes),[]);
   assert.equal(await page.locator('[data-et-deduction]').first().isDisabled(),true);
   await page.keyboard.press('Escape');await page.locator('[data-floating-keypad]').waitFor({state:'detached'});
   await page.locator('[data-et-weight]').first().tap();await page.locator('[data-floating-keypad][data-field="weight"]').waitFor();
   await page.locator('[data-key="4"]').tap();await page.waitForFunction(()=>window.writes.length===1);
   assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>[x.field,x.value]),[['weight','4']]);
   assert.equal(await page.evaluate(()=>window.currentDraft.deductionWeight),'');
  });
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
