import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
import {createFakeFieldBackend} from './browser/fakeFieldBackend.mjs';
import {serveFakeField,pairAndHome} from './browser/serveFakeField.mjs';

// DT3 2026-10-12: with the connection gone, one failed background read replaced the whole page by 「この作業を開けませんでした」
// and typing 41.5 left 4 kg (the first digit went out, then the keys stopped). Rule: never block the yard — keep the page and
// what was typed, say the connection is gone, keep taking keys on this device, and send by the existing journal / original-key
// recovery when the connection is back. Also covers quick typing right after the connection returns (DT3 once recorded 44.45
// for 4, 4, ., 5, Enter). Real build, journal and controllers; the synthetic server drops every request while "offline".
const items=[['201','ピカ銅'],['202','真鍮']].map(([productId,name])=>({productId,name,categoryId:'c1',category:'銅',unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'0',masterRevision:'a'.repeat(64)}));
const detail=page=>page.evaluate(()=>{const d=document.querySelector('[data-t4-detail]')?.dataset;return d?{...d}:null;});
const settled=page=>page.waitForFunction(()=>{const d=document.querySelector('[data-t4-detail]')?.dataset;return d&&d.pending==='0'&&!('buf' in d)&&d.readingStatus==='ready';},null,{timeout:20000});
const weights=backend=>backend.requests.filter(r=>r.path==='shared-work/line'&&r.body?.command).map(r=>r.body.command).flatMap(c=>c.type==='inputChanged'&&c.payload?.field==='weight'?[c.payload.value]:c.type==='appendReading'?[c.payload.inputs.weight]:[]);
const burst=(page,keys)=>page.evaluate(keys=>{for(const k of keys){const b=document.querySelector(`[data-floating-keypad] [data-key="${k}"]`);
 b.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,pointerType:'touch',isPrimary:true}));b.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerType:'touch'}));b.dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));}},keys);
const weightCell=page=>page.locator('#t4-rows tr').first().locator('[data-et-weight]');
// DT3: the notice covered the 車番・車牌 switch and the plate. It must cover no control at all, in either orientation: it sits
// under the top bar and pushes the page down (nothing overflows the screen).
const noticeCoversNothing=async(page,label)=>{
 const r=await page.evaluate(()=>{
  const n=document.querySelector('[data-offline-notice]').getBoundingClientRect(),bar=document.querySelector('.t4-topbar').getBoundingClientRect();
  const hit=(a,b)=>a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom;
  const controls=[...document.querySelectorAll('[data-t4] button,[data-t4] [role="button"],[data-t4] [tabindex],[data-t4] td[data-et-name],[data-t4] td[data-et-weight],[data-t4] .t4-platechip,[data-t4] .t4-seg')]
   .filter(el=>!el.closest('[data-offline-notice]')&&el.getClientRects().length)
   .filter(el=>hit(n,el.getBoundingClientRect())).map(el=>el.outerHTML.slice(0,80));
  // Nothing at the notice's centre but the notice itself: it is in the page, not laid over it.
  const top=document.elementFromPoint(n.left+n.width/2,n.top+n.height/2);
  return {controls,belowBar:n.top>=bar.bottom-0.5,onTop:!!top?.closest('[data-offline-notice]'),
   overflow:document.documentElement.scrollWidth>innerWidth+1||document.documentElement.scrollHeight>innerHeight+1};
 });
 assert.deepEqual(r.controls,[],`${label}: the notice covers no control`);
 assert.equal(r.belowBar,true,`${label}: the notice sits below the top bar`);assert.equal(r.onTop,true,`${label}: the notice is visible`);
 assert.equal(r.overflow,false,`${label}: the page still fits the screen`);
};
// DT3: in landscape the band pushed 「＋ 行を追加」 down until only its edge showed. With the default rows it stays whole, unscrolled,
// and a tap at its centre reaches it.
const addRowWhole=async(page,label)=>{
 const r=await page.evaluate(()=>{
  const b=document.querySelector('#t4-addrow').getBoundingClientRect(),w=document.querySelector('.t4-tablewrap').getBoundingClientRect();
  const hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);
  return {inside:b.top>=w.top-0.5&&b.bottom<=w.bottom+0.5&&b.bottom<=innerHeight,reaches:!!hit?.closest('#t4-addrow'),scrolled:document.querySelector('.t4-tablewrap').scrollTop,
   b:[Math.round(b.top),Math.round(b.bottom)],w:[Math.round(w.top),Math.round(w.bottom)]};
 });
 assert.equal(r.scrolled,0,label);
 assert.ok(r.inside,`${label}: 「＋ 行を追加」 is wholly visible (button ${r.b}, table ${r.w})`);assert.ok(r.reaches,`${label}: a tap reaches it`);
};

test('a lost connection keeps the page and the typed value, and sends it once the connection is back',async t=>{
 const served=await serveFakeField(),browser=await chromium.launch(chromiumOptions);
 try{
  for(const [label,browserOffline] of [['server unreachable, browser still online',false],['browser offline',true]])await t.test(label,async()=>{
   const context=await browser.newContext({viewport:{width:1200,height:719},isMobile:true,hasTouch:true});
   const page=await context.newPage(),backend=createFakeFieldBackend({startCreated:true,catalogItems:items});page.setDefaultTimeout(10000);await backend.install(page);
   const errors=[];page.on('pageerror',e=>errors.push(String(e)));
   try{
    await page.goto(served.origin);await pairAndHome(page);await page.locator('[data-visit-id]').first().tap();await page.locator('[data-t4-detail]').waitFor();
    await page.locator('[data-next-empty="true"] [data-et-name]').tap();await page.locator('[data-item-picker] [data-pick="list"]').filter({hasText:/^ピカ銅$/}).tap();
    await page.waitForFunction(()=>!document.querySelector('[data-item-picker]'));await settled(page);
    // The connection drops.
    backend.setOffline(true);if(browserOffline)await context.setOffline(true);
    await weightCell(page).tap();await page.locator('[data-floating-keypad]').waitFor();
    for(const k of ['4','1','.','5'])await page.locator(`[data-floating-keypad] [data-key="${k}"]`).tap({timeout:3000});
    await page.locator('[data-floating-keypad] [data-key="Enter"]').tap({timeout:3000});
    await page.waitForTimeout(3000); // several background reads fail meanwhile
    if(!browserOffline)assert.ok(backend.offlineAttempts.includes('shared-work/business-snapshot-v2'),'background reads of the work failed meanwhile');
    assert.equal(await page.locator('[data-work-pending]').count(),0,'the page is not replaced by an error page');
    assert.equal(await page.locator('[data-t4-detail]').count(),1,'the detail stays');
    assert.equal((await weightCell(page).textContent()).replace(/kg$/,''),'41.5','the typed 41.5 stays on screen');
    await page.locator('[data-offline-notice]').waitFor({timeout:2000});
    await noticeCoversNothing(page,'landscape');await addRowWhole(page,'landscape');
    await page.setViewportSize({width:720,height:1199});await page.waitForTimeout(150);await noticeCoversNothing(page,'portrait');await addRowWhole(page,'portrait');
    await page.setViewportSize({width:1200,height:719});await page.waitForTimeout(150);
    // Still taking keys: deduction 2 while offline.
    await page.locator('#t4-rows tr').first().locator('[data-et-deduction]').tap();await page.locator('[data-floating-keypad]').waitFor();
    await page.locator('[data-floating-keypad] [data-key="2"]').tap({timeout:3000});await page.locator('[data-floating-keypad] [data-key="Enter"]').tap({timeout:3000});
    await page.waitForFunction(()=>!document.querySelector('[data-floating-keypad]'));
    assert.equal((await page.locator('#t4-rows tr').first().locator('[data-et-deduction]').textContent()).replace(/kg$/,''),'2');
    // The connection is back: everything typed reaches the server without a tap.
    backend.setOffline(false);if(browserOffline)await context.setOffline(false);
    await page.waitForFunction(()=>!document.querySelector('[data-offline-notice]'),null,{timeout:20000});
    await settled(page);
    assert.equal(weights(backend).at(-1),'41.5','the server holds 41.5');
    const deduction=backend.requests.filter(r=>r.path==='shared-work/line'&&r.body?.command?.payload?.field==='deductionWeight').map(r=>r.body.command.payload.value).at(-1);
    assert.equal(deduction,'2','the server holds deduction 2');
    assert.equal((await detail(page)).rawWeight,'41.5');
    // Quick typing right after the connection returns.
    await weightCell(page).tap();await page.locator('[data-floating-keypad]').waitFor();
    await burst(page,['4','4','.','5','Enter']);
    await page.waitForFunction(()=>!document.querySelector('[data-floating-keypad]'));await settled(page);
    assert.equal((await detail(page)).rawWeight,'44.5','4, 4, ., 5 is 44.5');assert.equal(weights(backend).at(-1),'44.5');
    assert.deepEqual(errors,[]);
   }finally{await context.close();}
  });
 }finally{await browser.close();await served.close();}
});

// DT3 (seen once): rows done, then offline 41.5 showed 41.5 while the database held 4 and the page stayed stuck. Reproduced: the
// server applied 4 but its answer was lost; after the connection came back the query found 4 applied, the read that must follow
// failed (the network still flaky), and the reading was left 'unknown' with nothing left to ask about — no query, no replay, the
// queued 41 / 41.5 never sent. That read failure is now the existing re-readable state, re-read by itself until it succeeds.
test('a lost answer settled after reconnecting survives a failed follow-up read and sends the rest',async()=>{
 const served=await serveFakeField(),browser=await chromium.launch(chromiumOptions);
 const context=await browser.newContext({viewport:{width:1200,height:719},isMobile:true,hasTouch:true});
 const page=await context.newPage(),backend=createFakeFieldBackend({startCreated:true,catalogItems:items});page.setDefaultTimeout(10000);await backend.install(page);
 let failReads=0;await page.route(/business-snapshot-v2/,route=>{if(failReads>0){failReads--;return route.abort('internetdisconnected');}return route.fallback();});
 try{
  await page.goto(served.origin);await pairAndHome(page);await page.locator('[data-visit-id]').first().tap();await page.locator('[data-t4-detail]').waitFor();
  await page.locator('[data-next-empty="true"] [data-et-name]').tap();await page.locator('[data-item-picker] [data-pick="list"]').filter({hasText:/^ピカ銅$/}).tap();
  await page.waitForFunction(()=>!document.querySelector('[data-item-picker]'));await settled(page);
  await weightCell(page).tap();await page.locator('[data-floating-keypad]').waitFor();
  backend.loseNextLine();await page.locator('[data-floating-keypad] [data-key="4"]').tap();
  await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.readingStatus==='unknown');
  backend.setOffline(true);
  for(const k of ['1','.','5','Enter'])await page.locator(`[data-floating-keypad] [data-key="${k}"]`).tap({timeout:3000});
  await page.waitForTimeout(1500);
  failReads=3;backend.setOffline(false);
  await settled(page);
  assert.equal(weights(backend).at(-1),'41.5','the server holds 41.5');
  assert.equal((await detail(page)).rawWeight,'41.5');
  assert.equal((await weightCell(page).textContent()).replace(/kg$/,''),'41.5');
 }finally{await context.close();await browser.close();await served.close();}
});
