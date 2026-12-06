import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
import {createFakeFieldBackend,setFakeLatency} from './browser/fakeFieldBackend.mjs';
import {serveFakeField,pairAndHome} from './browser/serveFakeField.mjs';

// DT3 report (2026-10-11): 1, 2, Enter on the detail keypad recorded 1 — the last digit was lost.
// Root cause (Codex handover §6): after a normal ACK the trusted re-read briefly closes canInput; the keypad's
// disabled keys and buffer owner were bound to that short-lived scope, so the next keys were dropped; a deduction
// target also fell back to weight during an ordinary loading. End to end here: the real build, controllers and
// journal against the synthetic wire on a slow link. "2" and "Enter" are tapped exactly while the input gate is
// closed (data-can-input=false), which is when DT3 lost the digit. Red on 1e9cd8d08, green from d9e6e58c1.
const sentValues=(backend,field)=>backend.requests.filter(r=>r.path==='shared-work/line'&&r.body?.command).map(r=>r.body.command)
 .flatMap(c=>c.type==='appendReading'&&c.payload?.inputs?.[field]!==undefined?[c.payload.inputs[field]]:c.type==='inputChanged'&&c.payload?.field===field?[c.payload.value]:[]);
const detail=page=>page.evaluate(()=>({...document.querySelector('[data-t4-detail]').dataset}));
const tapKey=async(page,k)=>{const box=await page.locator(`[data-floating-keypad] [data-key="${k}"]`).boundingBox();await page.touchscreen.tap(box.x+box.width/2,box.y+box.height/2);};

test('1, 2, Enter while the ACK read closes the input gate keeps 12',async t=>{
 const served=await serveFakeField(),browser=await chromium.launch(chromiumOptions);
 try{
  for(const [label,cell,field,draftKey] of [['weight-first row','[data-add-weight="true"]','weight','rawWeight'],['row with an item','[data-et-weight]','weight','rawWeight'],['deduction on a row with an item','[data-et-deduction]','deductionWeight',null]]){
   await t.test(label,async()=>{
    const context=await browser.newContext({viewport:{width:1200,height:719},isMobile:true,hasTouch:true,deviceScaleFactor:1.5});
    const page=await context.newPage(),backend=createFakeFieldBackend({startCreated:true});page.setDefaultTimeout(10000);
    await backend.install(page);
    try{
     await page.goto(served.origin);await pairAndHome(page);
     await page.locator('[data-visit-id]').first().tap();await page.locator('[data-t4-detail]').waitFor();
     if(cell!=='[data-add-weight="true"]'){
      await page.locator('[data-next-empty="true"] [data-et-name]').tap();
      await page.locator('[data-product-id="101"]').first().tap();
      await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.rawItem==='101');
      await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.pending==='0');
     }
     setFakeLatency(300);
     await page.locator(cell).first().tap();await page.locator('[data-floating-keypad]').waitFor();
     await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.pending==='0');
     await tapKey(page,'1');
     await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.canInput==='false',null,{timeout:4000});
     await tapKey(page,'2');await tapKey(page,'Enter');
     await page.waitForFunction(()=>!document.querySelector('[data-floating-keypad]'),null,{timeout:4000});
     await page.waitForFunction(()=>{const d=document.querySelector('[data-t4-detail]')?.dataset;return d?.pending==='0'&&d.canInput==='true'&&d.buf===undefined;},null,{timeout:15000});
     setFakeLatency(0);
     if(draftKey)assert.equal((await detail(page))[draftKey],'12','the screen keeps 12');
     assert.equal(sentValues(backend,field).at(-1),'12',`the last ${field} sent to the server is 12`);
     if(field!=='weight')assert.notEqual(sentValues(backend,'weight').at(-1),'12','the deduction digits never land in the gross weight');
    }finally{setFakeLatency(0);await context.close();}
   });
  }
 }finally{await browser.close();await served.close();}
});
