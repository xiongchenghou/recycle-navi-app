import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
import {createFakeFieldBackend} from './browser/fakeFieldBackend.mjs';
import {serveFakeField,pairAndHome} from './browser/serveFakeField.mjs';

// DT3 2026-10-12: with an unrecorded row, a reload showed the rows shuffled (7 of 9 times) until 続きを入力 — the server lists
// readings by line id (random UUIDs) and this terminal's creation numbers only return once the journal is read back.
// Real build, journal and controllers on the synthetic wire: four rows (the last unrecorded), then reload several times and
// sample the order from the first frame the detail shows.
const items=[['201','ピカ銅'],['202','真鍮'],['203','込銅'],['204','砲金']].map(([productId,name])=>({productId,name,categoryId:'c1',category:'銅',unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'0',masterRevision:'a'.repeat(64)}));
const settle=page=>page.waitForFunction(()=>{const d=document.querySelector('[data-t4-detail]')?.dataset;return d&&d.pending==='0'&&!('buf' in d);},null,{timeout:15000});
const order=page=>page.evaluate(()=>[...document.querySelectorAll('#t4-rows tr[data-reading-id] [data-et-name]')].map(td=>td.textContent));
const ids=page=>page.evaluate(()=>[...document.querySelectorAll('#t4-rows tr[data-reading-id]')].map(tr=>tr.dataset.readingId));

test('a reload shows the rows in their original order from the first frame',async()=>{
 const served=await serveFakeField(),browser=await chromium.launch(chromiumOptions);
 try{
  const context=await browser.newContext({viewport:{width:1200,height:719},isMobile:true,hasTouch:true});
  // Deterministic ids that DEcrease, so every later line sorts before the earlier ones in the server list (the shuffle DT3 saw
  // depends on random UUIDs; here it is the worst case every time). Ids are only identities; nothing orders by them on purpose.
  await context.addInitScript(()=>{let n=0xffffff;crypto.randomUUID=()=>{const h=(n--).toString(16).padStart(8,'0');return `${h}-0000-4000-8000-${h.padStart(12,'0')}`;};});
  const page=await context.newPage(),backend=createFakeFieldBackend({startCreated:true,catalogItems:items});page.setDefaultTimeout(10000);await backend.install(page);
  await page.goto(served.origin);await pairAndHome(page);await page.locator('[data-visit-id]').first().tap();await page.locator('[data-t4-detail]').waitFor();await settle(page);
  for(const [name,w] of [['ピカ銅','11'],['真鍮','22'],['込銅','33'],['砲金','44']]){
   await page.locator('[data-next-empty="true"] [data-et-name]').tap();await page.locator('[data-item-picker] [data-pick="list"]').filter({hasText:new RegExp(`^${name}$`)}).tap();
   await page.waitForFunction(()=>!document.querySelector('[data-item-picker]'));await settle(page);
   await page.locator('#t4-rows tr[data-reading-id]').last().locator('[data-et-weight]').tap();await page.locator('[data-floating-keypad]').waitFor();
   for(const k of w)await page.locator(`[data-floating-keypad] [data-key="${k}"]`).tap();await page.locator('[data-floating-keypad] [data-key="Enter"]').tap();
   await page.waitForFunction(()=>!document.querySelector('[data-floating-keypad]'));await settle(page);
  }
  const before=await order(page);assert.deepEqual(before,['ピカ銅','真鍮','込銅','砲金']);
  const beforeIds=await ids(page);
  // From here on every catalog read is held back 1.2 s, as on a slow connection right after a reload.
  const waited=[];await page.route('**/api/field-agent/catalog**',async route=>{waited.push(1);await new Promise(r=>setTimeout(r,1200));await route.fallback();});
  // The fixture's line ids make the server order differ from the creation order (otherwise this test would prove nothing).
  const serverOrder=backend.whole.readingSources.map(r=>Object.values(backend.whole.kernel.result.state.lines[r.lineId].readings)[0]?.inputs?.itemId);
  assert.deepEqual(serverOrder,['204','203','202','201'],'the server lists the newest line first (line-id order)');
  for(let i=0;i<4;i++){
   await page.reload();await page.locator('[data-visit-id], [data-t4-detail]').first().waitFor();
   if(await page.locator('[data-t4-detail]').count()===0)await page.locator('[data-visit-id]').first().tap();
   await page.locator('#t4-rows tr[data-reading-id]').nth(3).waitFor();
   // The order is the rows' identity (reading ids), sampled from the first frame — independent of when the catalog arrives.
   // Meanwhile the names wait as neutral bars: 「品目名を表示できません」 never shows while the catalog is on its way.
   const seen=[],texts=[];for(let t=0;t<10;t++){seen.push(await ids(page));texts.push(await order(page));await page.waitForTimeout(100);}
   for(const s of seen)assert.deepEqual(s,beforeIds,`reload ${i+1}: every sampled frame keeps the original order`);
   for(const s of texts)assert.ok(!s.some(name=>name.includes('品目名を表示できません')),`reload ${i+1}: no "name unavailable" while the catalog arrives (${s})`);
   assert.ok(waited.length>0||i>0,'the catalog was held back, so the waiting state was really seen');
   // Then the catalog is there: the names, in the original order.
   await page.waitForFunction(()=>!document.querySelector('#t4-rows [data-name-pending]')&&document.querySelectorAll('#t4-rows tr[data-reading-id]').length>=4,null,{timeout:15000});
   assert.deepEqual(await order(page),before,`reload ${i+1}: the names, in order`);
  }
  await context.close();
 }finally{await browser.close();await served.close();}
});
