import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
import {createFakeFieldBackend} from './browser/fakeFieldBackend.mjs';
import {serveFakeField,pairAndHome} from './browser/serveFakeField.mjs';

// 大王 2026-10-12: product names, plate regions and kana follow the screen's language (「整个换成当前语言」), and the language
// switcher names every language in itself (a Chinese colleague on a Vietnamese screen must still find 中文 / 日本語).
// Display only: what is sent stays the Japanese value / ID. Real build on the synthetic wire; product names from nameVi (1.3).
const items=[['201','真鍮','Đồng thau vàng loại một (sạch, không lẫn tạp chất)'],['202','ピカ銅',null]].map(([productId,name,nameVi])=>({productId,name,...(nameVi?{nameEn:'Brass',nameVi,nameZh:'黄铜',namesRevision:'b'.repeat(64)}:{nameEn:null,nameVi:null,nameZh:null,namesRevision:null}),
 categoryId:'c1',category:'銅',unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'0',masterRevision:'a'.repeat(64)}));
const text=(page,selector)=>page.locator(selector).first().textContent();
// Nothing on the plate page is cut or overflows in romaji: every kana / region button fits its text, no panel scrolls sideways,
// the page does not overflow the screen.
const plateFits=page=>page.evaluate(()=>{
 // A button does not report overflowing text in scrollWidth: measure the text itself against the button's inner box.
 const textOver=b=>{const r=document.createRange();r.selectNodeContents(b);const t=r.getBoundingClientRect(),box=b.getBoundingClientRect();return t.width>box.width+0.5||t.left<box.left-0.5||t.right>box.right+0.5;};
 const cut=[...document.querySelectorAll('#t4-plate [data-plate-choice]')].filter(b=>b.getClientRects().length&&textOver(b)).map(b=>b.textContent);
 const panels=[...document.querySelectorAll('#t4-plate .t4-panel,#t4-plate #t4-kanas,#t4-plate .t4-krow')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className||e.id);
 return {cut,panels,page:document.documentElement.scrollWidth>innerWidth+1};});
const switcher=page=>page.evaluate(()=>Object.fromEntries([...document.querySelectorAll('[data-t4-lang] [data-lang]')].map(b=>[b.dataset.lang,b.textContent.replace(/\s*▾$/,'')])));

test('in Vietnamese the data reads Vietnamese / romaji, the switcher still says 中文 and 日本語, and the values sent are unchanged',async t=>{
 const served=await serveFakeField(),browser=await chromium.launch(chromiumOptions);
 try{
  await t.test('landscape',async()=>{
   const context=await browser.newContext({viewport:{width:1200,height:719},isMobile:true,hasTouch:true});
   const page=await context.newPage(),backend=createFakeFieldBackend({startCreated:false,catalogItems:items});page.setDefaultTimeout(10000);await backend.install(page);
   const errors=[];page.on('pageerror',e=>errors.push(String(e)));
   try{
    await page.goto(served.origin);await pairAndHome(page);await page.locator('[data-home-new]').waitFor();
    await page.locator('[data-t4-lang] [data-lang="vi"]').tap();await page.locator('[data-t4][lang="vi"]').first().waitFor();
    assert.deepEqual(await switcher(page),{ja:'日本語',zh:'中文',en:'English',vi:'Tiếng Việt'},'each language in its own name');
    assert.equal(await page.locator('[data-t4-lang]').first().getAttribute('aria-label'),'言語 · 语言 · Language · Ngôn ngữ');
    // New arrival: regions and kana in romaji; the work is created with the Japanese values.
    await page.locator('[data-home-new]').tap();await page.locator('[data-arrival-t4]').waitFor();
    for(const k of '1234')await page.locator(`[data-number-key="${k}"]`).tap();
    await page.locator('#t4-rsearch').fill('Sagami');
    const region=page.locator('[data-plate-choice="region"][data-value="相模"]');
    assert.equal(await region.textContent(),'Sagami');await region.tap();
    await page.locator('[data-plate-choice="kind"]',{hasText:/^300$/}).tap();
    const kana=page.locator('[data-plate-choice="kana"][data-value="さ"]');assert.equal(await kana.textContent(),'sa');await kana.tap();
    assert.equal(await page.locator('[data-plate-choice="kana"][data-value="を"]').textContent(),'wo');
    assert.deepEqual(await plateFits(page),{cut:[],panels:[],page:false},'landscape plate page in romaji');
    await page.setViewportSize({width:720,height:1199});await page.waitForTimeout(150);
    assert.deepEqual(await plateFits(page),{cut:[],panels:[],page:false},'portrait plate page in romaji');
    await page.setViewportSize({width:1200,height:719});await page.waitForTimeout(150);
    assert.match(await text(page,'#t4-pvT'),/Sagami/);assert.match(await text(page,'#t4-pvB'),/^sa1234$/);
    await page.locator('[data-arrival-open]').tap();await page.locator('[data-visit-id]').first().waitFor();
    const create=backend.requests.find(r=>r.path==='shared-work/create');
    assert.deepEqual(create.body.plate,{number:'1234',region:'相模',class:'300',kana:'さ'},'the Japanese values are sent');
    // Home card of the new car (相模 300 さ 1234): Sagami / sa.
    const card=page.locator('[data-visit-id] .t4-tk-plate').first();
    await page.waitForFunction(()=>document.querySelector('[data-visit-id] .t4-tk-plate')?.textContent.includes('1234'));
    assert.match(await card.textContent(),/Sagami/);assert.match(await card.textContent(),/sa/);assert.doesNotMatch(await card.textContent(),/相模|さ/);
    // Detail: plate chip, picker and row in Vietnamese; the reading is written with the product ID.
    await page.locator(`[data-visit-id="${backend.whole.workId}"]`).tap();await page.locator('[data-t4-detail]').waitFor();
    assert.match(await text(page,'#t4-platechip'),/Sagami 300 sa/);
    await page.locator('[data-next-empty="true"] [data-et-name]').tap();await page.locator('[data-item-picker]').waitFor();
    const tile=page.locator('[data-item-picker] [data-pick="list"][data-product-id="201"]');
    assert.equal(await tile.textContent(),items[0].nameVi);
    assert.equal(await page.locator('[data-item-picker] [data-pick="list"][data-product-id="202"]').textContent(),'ピカ銅','no nameVi yet: the Japanese name');
    // A long Vietnamese name fits its tile (no cut, no overflow) and no tile overlaps another.
    const fit=await page.evaluate(()=>{const tiles=[...document.querySelectorAll('[data-item-picker] .t4-tile')].map(e=>({e,r:e.getBoundingClientRect()}));
     const over=tiles.some((a,i)=>tiles.some((b,j)=>j>i&&a.r.left<b.r.right-0.5&&b.r.left<a.r.right-0.5&&a.r.top<b.r.bottom-0.5&&b.r.top<a.r.bottom-0.5));
     return {over,fits:tiles.every(({e})=>e.scrollWidth<=e.clientWidth+1&&e.scrollHeight<=e.clientHeight+1)};});
    assert.deepEqual(fit,{over:false,fits:true});
    await tile.tap();await page.waitForFunction(()=>!document.querySelector('[data-item-picker]'));
    await page.waitForFunction(()=>document.querySelector('#t4-rows tr [data-et-name]')?.textContent.includes('Đồng thau'));
    const sentItems=()=>backend.requests.filter(r=>r.path==='shared-work/line'&&r.body?.command).map(r=>r.body.command)
     .flatMap(c=>c.type==='appendReading'?[c.payload.inputs.itemId]:c.type==='inputChanged'&&c.payload.field==='itemId'?[c.payload.value]:[]).filter(Boolean);
    for(let i=0;i<50&&!sentItems().length;i++)await page.waitForTimeout(100);
    const itemWrites=backend.requests.filter(r=>r.path==='shared-work/line'&&r.body?.command).map(r=>r.body.command)
     .flatMap(c=>c.type==='appendReading'?[c.payload.inputs.itemId]:c.type==='inputChanged'&&c.payload.field==='itemId'?[c.payload.value]:[]).filter(Boolean);
    assert.ok(itemWrites.length>0&&itemWrites.every(v=>v==='201'),`the item is sent by its ID: ${itemWrites}`);
    // The office renames the product (namesRevision changes, masterRevision does not): the picker and the row show the new
    // name after the quiet re-read, and nothing is written for it.
    await page.waitForFunction(()=>{const d=document.querySelector('[data-t4-detail]')?.dataset;return d&&d.pending==='0';});
    const writesBefore=backend.requests.filter(r=>/shared-work\/(line|lease|business-write)/.test(r.path)).length;
    items[0].nameVi='Đồng thau (tên mới)';items[0].namesRevision='c'.repeat(64);
    // Names are re-read at most once a minute: a minute passes (the page's clock only; timers are untouched).
    await page.evaluate(()=>{const real=Date.now.bind(Date);Date.now=()=>real()+61000;});
    await page.locator('#t4-rows tr').first().locator('[data-et-name]').tap();await page.locator('[data-item-picker]').waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-item-picker] [data-pick="list"][data-product-id="201"]')?.textContent==='Đồng thau (tên mới)',null,{timeout:5000});
    await page.locator('[data-picker-close]').tap();await page.waitForFunction(()=>!document.querySelector('[data-item-picker]'));
    assert.equal(await page.locator('#t4-rows tr').first().locator('[data-et-name]').textContent(),'Đồng thau (tên mới)');
    await page.waitForTimeout(500);
    assert.equal(backend.requests.filter(r=>/shared-work\/(line|lease|business-write)/.test(r.path)).length,writesBefore,'a renamed product sends nothing');
    // The switcher in the detail bar fits (no overflow of the top bar).
    assert.equal(await page.evaluate(()=>{const b=document.querySelector('.t4-topbar');return b.scrollWidth<=b.clientWidth+1;}),true);
    assert.deepEqual(errors,[]);
   }finally{await context.close();}
  });
  await t.test('portrait: the closed switcher shows the globe and Tiếng Việt; opened, 中文 and 日本語',async()=>{
   const context=await browser.newContext({viewport:{width:720,height:1199},isMobile:true,hasTouch:true});
   const page=await context.newPage(),backend=createFakeFieldBackend({startCreated:true,catalogItems:items});page.setDefaultTimeout(10000);await backend.install(page);
   try{
    await page.goto(served.origin);await pairAndHome(page);await page.locator('[data-visit-id]').first().waitFor();
    const lang=page.locator('[data-t4-lang]').first();
    await lang.locator('[data-lang="ja"]').tap();await lang.locator('[data-lang="vi"]').tap();await page.locator('[data-t4][lang="vi"]').first().waitFor();
    assert.equal(await lang.locator('svg').isVisible(),true,'the globe shows as the way in');
    assert.equal((await lang.locator('[data-lang="vi"]').textContent()).replace(/\s*▾$/,''),'Tiếng Việt');assert.equal(await lang.locator('[data-lang="zh"]').isVisible(),false);
    await lang.locator('[data-lang="vi"]').tap();
    assert.equal(await lang.locator('[data-lang="zh"]').textContent(),'中文');assert.equal(await lang.locator('[data-lang="ja"]').textContent(),'日本語');
    await lang.locator('[data-lang="zh"]').tap();await page.locator('[data-t4][lang="zh-CN"]').first().waitFor();
   }finally{await context.close();}
  });
 }finally{await browser.close();await served.close();}
});
