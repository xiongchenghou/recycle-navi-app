import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {chromium,chromiumOptions} from './browserRuntime.mjs';
import {createFakeFieldBackend} from './fakeFieldBackend.mjs';
import {serveFakeField,pairAndHome,fieldRoot} from './serveFakeField.mjs';

// One full T4 pass on the real build and the synthetic wire, both DT3 orientations:
// pick an item → 総重 85.2 / 皮重 5.2 / 雑質 5% / 扣重 3.2 → 扣 kg 4.00 and 純重 72.8 (PC口径) → 送信 → 送信済み,
// then the language switch (日・中・EN・VI) changes the screen text and survives a reload.
const out=join(fieldRoot,'output','t4-five-send-flow');mkdirSync(out,{recursive:true});
const served=await serveFakeField(),browser=await chromium.launch(chromiumOptions);
const settle=page=>page.waitForFunction(()=>{const d=document.querySelector('[data-t4-detail]')?.dataset;return d&&d.pending==='0'&&!('buf' in d);},null,{timeout:15000});
const type=async(page,cell,text)=>{await cell.tap();await page.locator('[data-floating-keypad]').waitFor();
 for(const k of text)await page.locator(`[data-floating-keypad] [data-key="${k}"]`).tap();
 await page.locator('[data-floating-keypad] [data-key="Enter"]').tap();await page.waitForFunction(()=>!document.querySelector('[data-floating-keypad]'));await settle(page);};
const cellText=(page,selector)=>page.locator(`#t4-rows tr`).first().locator(selector).evaluate(el=>el.firstChild?.textContent??'');
try{
 for(const viewport of [{width:1200,height:719},{width:720,height:1199}]){
  const context=await browser.newContext({viewport,deviceScaleFactor:1.5,isMobile:true,hasTouch:true});
  const page=await context.newPage(),errors=[];page.setDefaultTimeout(10000);page.on('pageerror',e=>errors.push(String(e)));
  const backend=createFakeFieldBackend({startCreated:true,catalogItems:[{productId:'201',name:'ピカ銅',categoryId:'c1',category:'銅',unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'0',defaultDustRateRaw:null,masterRevision:'a'.repeat(64)}]});
  await backend.install(page);
  try{
   await page.goto(served.origin);await pairAndHome(page);
   await page.locator('[data-visit-id]').first().tap();await page.locator('[data-t4-detail]').waitFor();await settle(page);
   await page.locator('[data-next-empty="true"] [data-et-name]').tap();await page.locator('[data-item-picker] [data-product-id="201"][data-pick="list"]').tap();
   await page.waitForFunction(()=>!document.querySelector('[data-item-picker]'));await settle(page);
   const row=page.locator('#t4-rows tr').first();
   await type(page,row.locator('[data-et-weight]'),'85.2');
   await type(page,row.locator('[data-et-tare]'),'5.2');
   await type(page,row.locator('[data-et-garbage-rate]'),'5');
   await type(page,row.locator('[data-et-deduction]'),'3.2');
   assert.equal(await page.locator('#t4-rows tr').first().locator('[data-et-garbage-weight]').evaluate(el=>el.childNodes[1]?.textContent),'4.00','扣 kg = round((85.2 − 5.2) × 5 / 100, 2)');
   assert.equal(await cellText(page,'[data-et-net]'),'72.8','純重 = 85.2 − 5.2 − 4.00 − 3.2');
   assert.equal(await page.locator('#t4-total').textContent(),'72.8','純重合計 bottom right');
   console.log(`PASS ${viewport.width}: five values give 扣 4.00 kg and 純重 72.8 kg`);
   await page.locator('[data-send-office]').tap();await page.locator('[data-send-confirm]').tap();await page.locator('[data-detail-sent]').waitFor();
   assert.equal(backend.whole.fieldState.fieldPart.status,'complete');
   const source=backend.whole.readingSources.find(r=>r.recordedSource)?.recordedSource;
   assert.deepEqual({gross:source.grossDecimal,tare:source.tareDecimal,rate:source.dustRateDecimal,deduction:source.deductionDecimal,v:source.measurementVersion},{gross:'85.2',tare:'5.2',rate:'5',deduction:'3.2',v:2},'the five originals reach the server');
   assert.equal(await page.locator('[data-send-office]').getAttribute('data-office-sent'),'true');
   assert.match(await page.locator('[data-send-office]').textContent(),/送信済み ✓/);
   assert.ok(await page.locator('#t4-band').evaluate(el=>getComputedStyle(el).display!=='none'),'the green sent band shows');
   console.log(`PASS ${viewport.width}: 送信 → 送信済み with the green band; the server holds 85.2 / 5.2 / 5 / 3.2`);
   await page.screenshot({path:join(out,`${viewport.width}-sent.png`)});
   // Language: 中 (portrait opens the switch first).
   const lang=page.locator('[data-t4-lang]');
   if(viewport.width<=820)await lang.locator('button.t4-on').tap();
   await lang.locator('[data-lang="zh"]').tap();
   await page.locator('[data-t4][lang="zh-CN"]').waitFor();
   assert.match(await page.locator('[data-send-office]').textContent(),/已发送 ✓/);
   assert.equal(await page.locator('.t4-ftot small').textContent(),'净重合计');
   assert.equal(await page.locator('#t4-rows tr').first().locator('[data-et-name]').textContent(),'ピカ銅','item names are data and stay as they are');
   await page.reload();await page.locator('[data-field-home], [data-t4-detail]').first().waitFor();
   assert.equal(await page.evaluate(()=>localStorage.getItem('jinwa-field-locale-v1')),'zh');assert.equal(await page.locator('[data-t4][lang="zh-CN"]').count(),1,'the choice stays on this terminal');
   console.log(`PASS ${viewport.width}: 中 switches the screen text (data unchanged) and is remembered`);
   await page.screenshot({path:join(out,`${viewport.width}-zh.png`)});
   assert.deepEqual(errors,[]);
  }finally{await context.close();}
 }
}finally{await browser.close();await served.close();}
