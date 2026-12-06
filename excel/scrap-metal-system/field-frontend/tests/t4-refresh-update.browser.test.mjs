import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
import {createFakeFieldBackend} from './browser/fakeFieldBackend.mjs';
import {serveFakeField,pairAndHome} from './browser/serveFakeField.mjs';

// v20 (大王 approved D's draft): 🔄 top right, left of the language switch, on the three screens: it runs the screen's existing read
// and stays; a newer build on the server shows 「新しいバージョンがあります」 under the top bar, 「更新」 reloads, grey while a typed
// value is not yet handed over. Also D's finding: the arrival list's car zone scrolled 38 px with nothing to show.
const items=[{productId:'201',name:'ピカ銅',categoryId:'c1',category:'銅',unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'0',masterRevision:'a'.repeat(64)}];
const refreshBeforeLang=page=>page.evaluate(()=>{const b=document.querySelector('[data-refresh]');return !!b&&b.nextElementSibling?.matches('[data-t4-lang]');});
const reads=(backend,path)=>backend.requests.filter(r=>r.path===path).length;
const newBuild=async(page,origin)=>{
 // The server now has another entry bundle; the page checks when it becomes visible (and every 90 s).
 await page.route(`${origin}/`,route=>route.fulfill({status:200,contentType:'text/html',body:'<!doctype html><script type="module" crossorigin src="/assets/index-NEWBUILD1.js"></script>'}));
 await page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
};

test('🔄 and the new-version band',async t=>{
 const served=await serveFakeField(),browser=await chromium.launch(chromiumOptions);
 try{
  for(const [w,h] of [[1200,719],[720,1199]])await t.test(`${w}x${h}`,async()=>{
   const context=await browser.newContext({viewport:{width:w,height:h},isMobile:true,hasTouch:true});
   const page=await context.newPage(),backend=createFakeFieldBackend({startCreated:true,catalogItems:items,extraCars:1});page.setDefaultTimeout(10000);await backend.install(page);
   const errors=[];page.on('pageerror',e=>errors.push(String(e)));
   try{
    await page.goto(served.origin);await pairAndHome(page);await page.waitForFunction(()=>document.querySelectorAll('[data-visit-id]').length===2);
    // D: no idle scroll in the car zone.
    assert.equal(await page.evaluate(()=>{const z=document.querySelector('.t4-zone');return z.scrollHeight-z.clientHeight;}),0,'the car zone does not scroll with nothing below');
    // Home: 🔄 left of the language switch reads the list again and stays.
    assert.equal(await refreshBeforeLang(page),true);
    let before=reads(backend,'shared-work/list');await page.locator('[data-refresh]').tap();
    await page.waitForFunction(()=>true);for(let i=0;i<30&&reads(backend,'shared-work/list')===before;i++)await page.waitForTimeout(100);
    assert.ok(reads(backend,'shared-work/list')>before,'the list is read again');assert.equal(await page.locator('[data-home-t4]').count(),1,'still home');
    // Plate page: the button is there, left of the language switch.
    await page.locator('[data-home-new]').tap();await page.locator('#t4-plate').waitFor();assert.equal(await refreshBeforeLang(page),true);
    // A P3: a plate half typed here is only in memory, so with a newer build 「更新」 is grey while anything is typed.
    await newBuild(page,served.origin);await page.locator('#t4-plate [data-update-band]').waitFor({timeout:3000});
    assert.equal(await page.locator('[data-update-reload]').isDisabled(),false,'nothing typed yet: 更新 is offered');
    await page.locator('[data-number-key="4"]').tap();
    assert.equal(await page.locator('[data-update-reload]').isDisabled(),true,'a typed plate keeps 更新 grey');
    await page.locator('[data-number-key="C"]').tap();
    assert.equal(await page.locator('[data-update-reload]').isDisabled(),false,'cleared: 更新 offered again');
    await page.unroute(`${served.origin}/`);
    await page.locator('[data-return-arrivals]').tap();await page.locator('[data-home-t4]').waitFor();
    // Detail: 🔄 reads the work again and stays.
    await page.locator(`[data-visit-id="${backend.whole.workId}"]`).tap();await page.locator('[data-t4-detail]').waitFor();
    assert.equal(await refreshBeforeLang(page),true);
    before=reads(backend,'shared-work/business-snapshot-v2');await page.locator('[data-refresh]').tap();
    for(let i=0;i<30&&reads(backend,'shared-work/business-snapshot-v2')===before;i++)await page.waitForTimeout(100);
    assert.ok(reads(backend,'shared-work/business-snapshot-v2')>before);assert.equal(await page.locator('[data-t4-detail]').count(),1,'still on the detail');
    // A newer build: the band under the top bar; 「更新」 grey while the keypad holds a value, then it reloads.
    await newBuild(page,served.origin);
    await page.locator('[data-update-band]').waitFor({timeout:3000});
    assert.equal(await page.evaluate(()=>{const b=document.querySelector('[data-update-band]').getBoundingClientRect(),bar=document.querySelector('.t4-topbar').getBoundingClientRect();return b.top>=bar.bottom-0.5;}),true,'under the top bar');
    await page.locator('[data-next-empty="true"] [data-et-name]').tap();await page.locator('[data-item-picker] [data-pick="list"]').first().tap();
    await page.waitForFunction(()=>!document.querySelector('[data-item-picker]'));
    await page.locator('#t4-rows tr').first().locator('[data-et-weight]').tap();await page.locator('[data-floating-keypad]').waitFor();
    // 12 is handed over (and settles); "+3" still lives only in the keypad: grey although nothing is on its way.
    for(const k of ['1','2','+','3'])await page.locator(`[data-floating-keypad] [data-key="${k}"]`).tap();
    await page.waitForFunction(()=>{const d=document.querySelector('[data-t4-detail]')?.dataset;return d&&d.pending==='0'&&d.readingStatus==='ready'&&!('buf' in d);},null,{timeout:10000});
    await page.waitForTimeout(300);
    assert.equal(await page.locator('[data-update-reload]').isDisabled(),true,'grey while the keypad still holds an expression');
    await page.locator('[data-floating-keypad] [data-key="Enter"]').tap();await page.waitForFunction(()=>!document.querySelector('[data-floating-keypad]'));
    await page.waitForFunction(()=>{const b=document.querySelector('[data-update-reload]');return b&&!b.disabled;},null,{timeout:10000});
    assert.equal(backend.requests.filter(r=>r.path==='shared-work/line'&&r.body?.command?.payload?.field==='weight').map(r=>r.body.command.payload.value).at(-1),'15','15 reached the server before 更新 was offered');
    await page.unroute(`${served.origin}/`);
    await page.evaluate(()=>{window.__beforeReload=true;});
    await Promise.all([page.waitForEvent('load'),page.locator('[data-update-reload]').tap()]);
    assert.equal(await page.evaluate(()=>window.__beforeReload===true),false,'the page reloaded');
    assert.deepEqual(errors,[]);
   }finally{await context.close();}
  });
 }finally{await browser.close();await served.close();}
});
