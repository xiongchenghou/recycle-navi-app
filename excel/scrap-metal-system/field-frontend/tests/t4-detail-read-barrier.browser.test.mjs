import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
const root=new URL('../src/',import.meta.url).pathname;
const source=await readFile(process.env.T4_BARRIER_SOURCE||root+'FieldLiveCompact.jsx','utf8');
// The T4 detail (T4Detail.jsx) carries its own stylesheets; esbuild drops CSS imports here, so they are served beside.
const css=(await Promise.all(['FieldLiveCompact.css','T4v19.css','T4Screens.css'].map(name=>readFile(root+name,'utf8')))).join('\n');
const harness=`
import {createRoot} from 'react-dom/client';
function BarrierHarness(){
 const [values,setValues]=useState({reading:'',other:'0'}),[busy,setBusy]=useState(false),[scopeValid,setScopeValid]=useState(true),[state,setState]=useState(null),[owner,setOwner]=useState('reading'),[token,setToken]=useState('reading-controller-1');
 const raw=values[owner];
 window.writes=window.writes||[];window.finishAck=()=>setBusy(false);window.loseScope=()=>setScopeValid(false);window.setReadingState=setState;
 window.selections=window.selections||[];
 window.switchReading=()=>{setOwner('other');setToken('other-controller');setBusy(false);};
 const scope={workId:'work',lineId:'line',readingId:owner};
 const draft={itemId:'101',unitCode:'kg',weight:raw,deductionWeight:'0'};
 const reading={...scope,status:state||(busy?'syncing':'ready'),canEdit:true,canRecord:false,pendingCount:busy?1:0,draft};
 const rows=['reading','other'].map((id,i)=>({scope:{workId:'work',lineId:'line',readingId:id},key:'line:'+id,ordinal:i+1,productId:'101',name:'鉄くず',recorded:false,raw:{...draft,weight:values[id]},original:null}));
 const selectReading=async selected=>{
  window.selections.push(selected);
  if(window.rejectSelection)return false;
  setOwner(selected.readingId);setToken('reading-controller-2');setBusy(true);setState('syncing');setScopeValid(false);
  return new Promise(resolve=>{window.finishSelection=()=>{setBusy(false);setState(null);setScopeValid(true);setTimeout(()=>resolve(true),0);};});
 };
 return <FieldLiveCompact layout="t4" page="detail" locale="ja" identity={{workId:'work',plate:{number:'1234'}}}
 notice={{kind:'ready'}} reading={reading} rows={rows} rowCapabilities={Object.fromEntries(rows.map(row=>[row.key,{select:true}]))} entryToken={token} entryWorkToken="parent"
 catalog={{status:'ready',items:[{productId:'101',name:'鉄くず',unitCode:'kg'}],complete:true}}
 capabilities={{input:!busy,deduction:!busy}} entryScopeValid={scopeValid}
 actions={{rawInput:async(s,f,value)=>{window.writes.push({scope:s,field:f,value});setValues(previous=>({...previous,[s.readingId]:value}));if(window.writes.length===1)setBusy(true);return true;},selectReading,target:()=>{}}}/>;
}
createRoot(document.getElementById('root')).render(<BarrierHarness/>);`;

test('same-reading refresh buffers native keypad digits without issuing writes until its original gate returns',async t=>{
 const built=await build({stdin:{contents:source+harness,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'empty'}});
 const script=built.outputFiles[0].text;
 const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/app.js'?'application/javascript':req.url==='/app.css'?'text/css':'text/html');res.end(req.url==='/app.js'?script:req.url==='/app.css'?css:'<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
 try{
  browser=await chromium.launch(chromiumOptions);const page=await browser.newPage({viewport:{width:1200,height:719},hasTouch:true,isMobile:true});page.setDefaultTimeout(2500);
  await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());await page.goto(origin);
  await page.locator('[data-et-weight]').first().tap();await page.locator('[data-floating-keypad]').waitFor();
  await page.locator('[data-key="1"]').tap();await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.canInput==='false');
  await t.test('second touch stays usable during the same original read barrier',async()=>{
   assert.equal(await page.locator('[data-key="2"]').isDisabled(),false);
   await page.locator('[data-key="2"]').tap();assert.equal(await page.locator('[data-keypad-expression]').textContent(),'12');
   assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>x.value),['1']);
  });
  await t.test('Enter keeps the last local value while the network gate remains closed',async()=>{
   await page.locator('[data-key="Enter"]').tap();await page.locator('[data-floating-keypad]').waitFor({state:'detached'});
   assert.equal(await page.locator('[data-t4-detail]').getAttribute('data-buf'),'12');
   assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>x.value),['1']);
   await page.evaluate(()=>window.finishAck());await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.rawWeight==='12');
   assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>x.value),['1','12']);
  });
  await t.test('lost scope disables new digits and retains the existing original value',async()=>{
   await page.locator('[data-et-weight]').first().tap();await page.locator('[data-floating-keypad]').waitFor();await page.evaluate(()=>window.loseScope());
   // The scope change renders on React's next task; the digit must be disabled by then (bounded wait, then the key press).
   await page.waitForFunction(()=>document.querySelector('[data-floating-keypad] [data-key="4"]')?.disabled===true,null,{timeout:1000});await page.keyboard.press('4');
   assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>x.value),['1','12']);
   await page.keyboard.press('Escape');await page.locator('[data-floating-keypad]').waitFor({state:'detached'});
  });
  // DT3 2026-10-12 (never block the yard): a send whose answer is unknown (connection gone) keeps taking keys through the same
  // guarded input, which journals them behind the original; blocked, inactive and recorded still take none.
  await t.test('an unknown answer keeps digits going through the guarded input',async()=>{
   await page.reload();await page.locator('[data-et-weight]').first().tap();await page.locator('[data-floating-keypad]').waitFor();
   await page.evaluate(()=>window.setReadingState('unknown'));
   await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.readingStatus==='unknown');
   assert.equal(await page.locator('[data-key="4"]').isDisabled(),false);await page.keyboard.press('4');
   await page.waitForFunction(()=>window.writes.length===1);assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>x.value),['4']);
   await page.keyboard.press('Escape');await page.locator('[data-floating-keypad]').waitFor({state:'detached'});
   await page.evaluate(()=>{window.writes.length=0;});
  });
  await t.test('blocked, inactive and recorded states disable digits even if the capability remains true',async()=>{
   await page.reload();await page.locator('[data-et-weight]').first().tap();await page.locator('[data-floating-keypad]').waitFor();
   for(const state of ['blocked','inactive','recorded']){
    await page.evaluate(value=>window.setReadingState(value),state);
    await page.waitForFunction(value=>document.querySelector('[data-t4-detail]')?.dataset.readingStatus===value,state);
    assert.equal(await page.locator('[data-key="4"]').isDisabled(),true);await page.keyboard.press('4');assert.deepEqual(await page.evaluate(()=>window.writes),[]);
   }
   await page.keyboard.press('Escape');await page.locator('[data-floating-keypad]').waitFor({state:'detached'});
  });
  await t.test('a replacement reading receives no old buffered digits; a real original-row tap restores them only after its trusted gate returns',async()=>{
   await page.reload();await page.locator('[data-et-weight]').first().tap();await page.locator('[data-key="1"]').tap();await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.canInput==='false');await page.locator('[data-key="2"]').tap();
   await page.evaluate(()=>window.switchReading());await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.rawWeight==='0');
   assert.equal(await page.locator('[data-key="3"]').isDisabled(),true);await page.waitForTimeout(450);
   assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>[x.scope.readingId,x.value]),[['reading','1']]);
   assert.equal(await page.locator('[data-t4-detail]').getAttribute('data-buf'),'12');
   await page.keyboard.press('Escape');await page.locator('[data-floating-keypad]').waitFor({state:'detached'});
   const original=page.locator('[data-reading-id="reading"] [data-et-weight]');
   await page.evaluate(()=>{window.rejectSelection=true;});
   await original.tap();await page.waitForFunction(()=>window.selections.length===1);
   assert.deepEqual(await page.evaluate(()=>window.selections),[{workId:'work',lineId:'line',readingId:'reading'}]);
   await page.waitForTimeout(450);
   assert.equal(await page.locator('[data-t4-detail]').getAttribute('data-raw-weight'),'0');
   assert.equal(await page.locator('[data-t4-detail]').getAttribute('data-buf'),'12');
   assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>[x.scope.readingId,x.value]),[['reading','1']]);
   await page.evaluate(()=>{window.rejectSelection=false;});
   await original.tap();await page.waitForFunction(()=>window.selections.length===2);
   await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.readingStatus==='syncing');
   assert.equal(await page.locator('[data-t4-detail]').getAttribute('data-buf'),'12');
   await page.waitForTimeout(450);
   assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>[x.scope.readingId,x.value]),[['reading','1']]);
   await page.evaluate(()=>window.finishSelection());await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.rawWeight==='12');
   assert.deepEqual((await page.evaluate(()=>window.writes)).map(x=>[x.scope.readingId,x.value]),[['reading','1'],['reading','12']]);
  });
 }finally{await browser?.close();await new Promise(r=>server.close(r));}
});
