import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
import {createFakeFieldBackend} from './browser/fakeFieldBackend.mjs';
import {serveFakeField,pairAndHome} from './browser/serveFakeField.mjs';

// Production (2026-10-12): after the PC or an administrator ended a visit (lifecycle final; the coming forced delete does the
// same, and 1.0 ended two by hand today), DT3's 来場一覧 kept the car and its 「車番 N: …削除できません」 line until a reload.
// The home now re-reads the list at the work-read rhythm; a car ended elsewhere leaves within seconds with its line; such
// lines can be closed and fold away by themselves; a visit ended while its detail is open says so and goes back to the list.
const OTHER='00000000-0000-4000-8000-000000000900';
const cards=page=>page.evaluate(()=>[...document.querySelectorAll('[data-visit-id]')].map(e=>e.dataset.visitId));
const lines=page=>page.locator('[data-discard-notice]');
const start=async(browser,served,options={})=>{
 const context=await browser.newContext({viewport:{width:1200,height:719},isMobile:true,hasTouch:true});
 const page=await context.newPage(),backend=createFakeFieldBackend({startCreated:true,extraCars:1,...options});page.setDefaultTimeout(10000);await backend.install(page);
 const errors=[];page.on('pageerror',e=>errors.push(String(e)));
 await page.goto(served.origin);await pairAndHome(page);await page.waitForFunction(()=>document.querySelectorAll('[data-visit-id]').length===2);
 return {context,page,backend,errors};
};

test('a visit ended elsewhere leaves the home and the detail',async t=>{
 const served=await serveFakeField(),browser=await chromium.launch(chromiumOptions);
 try{
  await t.test('the home drops the ended car and its 削除できません line within seconds',async()=>{
   const {context,page,backend,errors}=await start(browser,served,{discardEligible:'LEGACY_HISTORY_UNPROVEN'});
   try{
    await page.waitForFunction(()=>document.querySelectorAll('[data-discard-notice]').length===2);
    assert.match(await lines(page).first().textContent(),/車番/);
    backend.finishWork(OTHER);
    await page.waitForFunction(id=>!document.querySelector(`[data-visit-id="${id}"]`),OTHER,{timeout:5000});
    assert.deepEqual(await cards(page),[backend.whole.workId]);
    await page.waitForFunction(()=>document.querySelectorAll('[data-discard-notice]').length===1,null,{timeout:2000});
    assert.deepEqual(errors,[]);
   }finally{await context.close();}
  });
  await t.test('a 削除できません line can be closed, and folds away by itself after a few seconds',async()=>{
   const {context,page}=await start(browser,served,{discardEligible:'LEGACY_HISTORY_UNPROVEN'});
   try{
    await page.waitForFunction(()=>document.querySelectorAll('[data-discard-notice]').length===2);
    await lines(page).first().locator('[data-notice-close]').tap();
    await page.waitForFunction(()=>document.querySelectorAll('[data-discard-notice]').length===1,null,{timeout:1000});
    await page.waitForFunction(()=>document.querySelectorAll('[data-discard-notice]').length===0,null,{timeout:12000});
    await page.waitForTimeout(2500);assert.equal(await lines(page).count(),0,'a closed line does not come back with the next read');
   }finally{await context.close();}
  });
  // 2026-10-13 DT3: 内場が伝票タブを作った普通の車ごとに「車番 N: …削除できません」が出続けていた。誰も削除を押していないので出さない。
  await t.test('cars the office already holds as a PC tab show no 削除できません line nobody asked for',async()=>{
   const {context,page,errors}=await start(browser,served,{discardEligible:'PC_TAB_CREATED'});
   try{
    await page.waitForTimeout(3000);assert.equal(await lines(page).count(),0);
    assert.deepEqual(errors,[]);
   }finally{await context.close();}
  });
  for(const [locale,text] of [['ja','内場で終了'],['zh','内场'],['en','office'],['vi','văn phòng']])
   await t.test(`the open detail of a visit ended elsewhere says so (${locale}) and goes back to the list`,async()=>{
    const {context,page,backend,errors}=await start(browser,served);
    try{
     if(locale!=='ja'){await page.locator('.t4-lang button',{hasText:{zh:'中',en:'EN',vi:'VI'}[locale]}).first().tap();}
     await page.locator(`[data-visit-id="${backend.whole.workId}"]`).tap();await page.locator('[data-t4-detail]').waitFor();
     backend.finishWork(backend.whole.workId);
     await page.locator('[data-visit-ended]').waitFor({timeout:5000});
     assert.equal(await page.locator('[data-t4-detail]').count(),0,'back on the list');
     assert.match((await page.locator('[data-visit-ended]').textContent()).toLowerCase(),new RegExp(text.toLowerCase()));
     assert.deepEqual(await cards(page),[OTHER],'the ended car is gone');
     await page.locator(`[data-visit-id="${OTHER}"]`).tap();await page.locator('[data-t4-detail]').waitFor();
     assert.deepEqual(errors,[]);
    }finally{await context.close();}
   });
 }finally{await browser.close();await served.close();}
});
