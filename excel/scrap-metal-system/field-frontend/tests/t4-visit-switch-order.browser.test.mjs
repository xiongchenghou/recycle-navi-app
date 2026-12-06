import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
import {createFakeFieldBackend} from './browser/fakeFieldBackend.mjs';
import {serveFakeField,pairAndHome} from './browser/serveFakeField.mjs';

// DT3 2026-10-12: a visit with rows; back to the list, open ANOTHER visit, back, open the first visit again and pick an item:
// the new row was drawn as row 1 and stayed there after its weight. (Only going home, or staying, was fine.) Real build,
// journal and controllers on the synthetic wire; line ids decrease so the server's line-id order is the reverse of creation.
const items=[['201','ピカ銅'],['202','真鍮'],['203','込銅'],['204','砲金']].map(([productId,name])=>({productId,name,categoryId:'c1',category:'銅',unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'0',masterRevision:'a'.repeat(64)}));
const OTHER='00000000-0000-4000-8000-000000000900';
const settle=page=>page.waitForFunction(()=>{const d=document.querySelector('[data-t4-detail]')?.dataset;return d&&d.pending==='0'&&!('buf' in d);},null,{timeout:15000});
const order=page=>page.evaluate(()=>[...document.querySelectorAll('#t4-rows tr[data-reading-id] [data-et-name]')].map(td=>td.textContent));
const pick=async(page,name)=>{await page.locator('[data-next-empty="true"] [data-et-name]').tap();
 await page.locator('[data-item-picker] [data-pick="list"]').filter({hasText:new RegExp(`^${name}$`)}).tap();await page.waitForFunction(()=>!document.querySelector('[data-item-picker]'));await settle(page);};
const weigh=async(page,row,w)=>{await row.locator('[data-et-weight]').tap();await page.locator('[data-floating-keypad]').waitFor();
 for(const k of w)await page.locator(`[data-floating-keypad] [data-key="${k}"]`).tap();await page.locator('[data-floating-keypad] [data-key="Enter"]').tap();
 await page.waitForFunction(()=>!document.querySelector('[data-floating-keypad]'));await settle(page);};
const home=async page=>{await page.locator('[data-back-home]').tap();await page.locator('[data-visit-id]').first().waitFor();};
const open=async(page,id)=>{await page.locator(`[data-visit-id="${id}"]`).tap();await page.locator('[data-t4-detail]').waitFor();await settle(page);};

test('after working on another visit, a new row on this visit is the last row, before and after its weight',async()=>{
 const served=await serveFakeField(),browser=await chromium.launch(chromiumOptions);
 try{
  const context=await browser.newContext({viewport:{width:1200,height:719},isMobile:true,hasTouch:true});
  await context.addInitScript(()=>{let n=0xffffff;crypto.randomUUID=()=>{const h=(n--).toString(16).padStart(8,'0');return `${h}-0000-4000-8000-${h.padStart(12,'0')}`;};});
  const page=await context.newPage(),backend=createFakeFieldBackend({startCreated:true,catalogItems:items,extraCars:1});page.setDefaultTimeout(10000);await backend.install(page);
  const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(served.origin);await pairAndHome(page);const A=backend.whole.workId;await open(page,A);
  for(const [name,w] of [['ピカ銅','11'],['真鍮','22'],['込銅','33']]){await pick(page,name);await weigh(page,page.locator('#t4-rows tr[data-reading-id]').last(),w);}
  assert.deepEqual(await order(page),['ピカ銅','真鍮','込銅']);
  await home(page);await open(page,OTHER);await home(page);await open(page,A);
  assert.deepEqual(await order(page),['ピカ銅','真鍮','込銅'],'the rows come back in their order');
  await pick(page,'砲金');
  assert.deepEqual(await order(page),['ピカ銅','真鍮','込銅','砲金'],'the new row is the last row');
  await weigh(page,page.locator('#t4-rows tr[data-reading-id]').filter({has:page.locator('[data-et-name]',{hasText:/^砲金$/})}),'44');
  assert.deepEqual(await order(page),['ピカ銅','真鍮','込銅','砲金'],'and stays last after its weight');
  await page.waitForTimeout(1500);assert.deepEqual(await order(page),['ピカ銅','真鍮','込銅','砲金'],'and after the next reads');
  assert.deepEqual(errors,[]);
 }finally{await browser.close();await served.close();}
});
