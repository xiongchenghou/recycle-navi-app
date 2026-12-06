import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
import {createFakeFieldBackend} from './browser/fakeFieldBackend.mjs';
import {serveFakeField,pairAndHome} from './browser/serveFakeField.mjs';

// DT3 2026-10-12 (values silently written wrong, also in the database): the same key pressed a second time within ~50 ms,
// before the first press's click arrived, reset that press's mark, so its late click typed the digit again.
// Key log: d:4 d:4 c:4 d:. c:4(extra) d:5 → adb 4 4 . 5 Enter recorded 44.45 / 44.54 / 444.5 (7 of 8).
// Real build and page; the touch events are dispatched exactly in that interleaving with real gaps between them, once with
// clicks as Chrome sends them (a PointerEvent naming its pointer) and once as plain MouseEvents (no pointer named).
const items=[['201','ピカ銅']].map(([productId,name])=>({productId,name,categoryId:'c1',category:'銅',unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'0',masterRevision:'a'.repeat(64)}));
// [event, key, pointerId, gap before it in ms]: the DT3 log, then the rest of 4 4 . 5 Enter.
const DT3=[['d','4',11,0],['u','4',11,15],['d','4',12,25],['c','4',11,10],['d','.',13,25],['u','4',12,5],['c','4',12,5],
 ['d','5',14,25],['u','.',13,1],['c','.',13,9],['u','5',14,20],['c','5',14,10],['d','Enter',15,30],['u','Enter',15,25],['c','Enter',15,10]];
const play=(page,selector,steps,clickKind)=>page.evaluate(async({selector,steps,clickKind})=>{
 const at=k=>document.querySelector(selector.replace('KEY',k));
 for(const [type,k,id,gap] of steps){
  await new Promise(r=>setTimeout(r,gap));
  const b=at(k);if(!b)continue; // the keypad closes after Enter
  const pointer={bubbles:true,cancelable:true,composed:true,pointerType:'touch',pointerId:id,isPrimary:true,button:0};
  if(type==='d')b.dispatchEvent(new PointerEvent('pointerdown',pointer));
  else if(type==='u')b.dispatchEvent(new PointerEvent('pointerup',pointer));
  else b.dispatchEvent(clickKind==='pointer'?new PointerEvent('click',{...pointer,detail:1}):new MouseEvent('click',{bubbles:true,cancelable:true,detail:1,button:0}));
 }
},{selector,steps,clickKind});
const weights=backend=>backend.requests.filter(r=>r.path==='shared-work/line'&&r.body?.command).map(r=>r.body.command)
 .flatMap(c=>c.type==='inputChanged'&&c.payload?.field==='weight'?[c.payload.value]:c.type==='appendReading'?[c.payload.inputs.weight]:[]);

test('the DT3 interleaving of two quick presses of one key types each press once',async t=>{
 const served=await serveFakeField(),browser=await chromium.launch(chromiumOptions);
 try{
  for(const clickKind of ['pointer','plain'])await t.test(`detail keypad, ${clickKind} clicks: 4 4 . 5 Enter is 44.5`,async()=>{
   const context=await browser.newContext({viewport:{width:1200,height:719},isMobile:true,hasTouch:true});
   const page=await context.newPage(),backend=createFakeFieldBackend({startCreated:true,catalogItems:items});page.setDefaultTimeout(10000);await backend.install(page);
   try{
    await page.goto(served.origin);await pairAndHome(page);await page.locator('[data-visit-id]').first().tap();await page.locator('[data-t4-detail]').waitFor();
    await page.locator('[data-next-empty="true"] [data-et-name]').tap();await page.locator('[data-item-picker] [data-pick="list"]').filter({hasText:/^ピカ銅$/}).tap();
    await page.waitForFunction(()=>!document.querySelector('[data-item-picker]'));
    await page.locator('#t4-rows tr').first().locator('[data-et-weight]').tap();await page.locator('[data-floating-keypad]').waitFor();
    await play(page,'[data-floating-keypad] [data-key="KEY"]',DT3.slice(0,-3),clickKind);
    assert.equal(await page.locator('[data-keypad-expression]').textContent(),'44.5','the keypad shows 44.5 before Enter');
    await play(page,'[data-floating-keypad] [data-key="KEY"]',DT3.slice(-3),clickKind);
    await page.waitForFunction(()=>!document.querySelector('[data-floating-keypad]'));
    await page.waitForFunction(()=>{const d=document.querySelector('[data-t4-detail]')?.dataset;return d&&d.pending==='0'&&!('buf' in d)&&d.readingStatus==='ready';},null,{timeout:20000});
    assert.equal(await page.locator('[data-t4-detail]').getAttribute('data-raw-weight'),'44.5');
    assert.equal(weights(backend).at(-1),'44.5','the server holds 44.5');
    assert.ok(!weights(backend).some(w=>/^(44\.45|44\.54|444\.5|444|44\.4)$/.test(w)),`no wrong value was ever sent: ${weights(backend).join(' ')}`);
   }finally{await context.close();}
  });
  for(const clickKind of ['pointer','plain'])await t.test(`plate number keypad, ${clickKind} clicks: 4 4 then 5 is 445`,async()=>{
   const context=await browser.newContext({viewport:{width:1200,height:719},isMobile:true,hasTouch:true});
   const page=await context.newPage(),backend=createFakeFieldBackend({startCreated:false,catalogItems:items});page.setDefaultTimeout(10000);await backend.install(page);
   try{
    await page.goto(served.origin);await pairAndHome(page);await page.locator('[data-home-new]').tap();await page.locator('[data-arrival-panel="number"]').waitFor();
    await play(page,'[data-number-key="KEY"]',[['d','4',21,0],['u','4',21,15],['d','4',22,25],['c','4',21,10],['d','5',23,25],['u','4',22,5],['c','4',22,5],['u','5',23,20],['c','5',23,10]],clickKind);
    assert.equal(await page.locator('[data-plate-number]').getAttribute('data-plate-number'),'445');
   }finally{await context.close();}
  });
 }finally{await browser.close();await served.close();}
});
