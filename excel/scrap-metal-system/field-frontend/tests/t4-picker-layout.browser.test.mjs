import test from 'node:test';
import assert from 'node:assert/strict';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
import {createFakeFieldBackend} from './browser/fakeFieldBackend.mjs';
import {serveFakeField,pairAndHome} from './browser/serveFakeField.mjs';

// DT3 2026-10-12: the picker had a 7th column (最近使った商品, an approved feature); in portrait long names wrapped out of their
// tiles and tiles covered each other (鉛 hidden under 鉄くず（コイル）). Ruling: recent items are one row above the categories
// (scrolls sideways when full), the categories keep the draft's six columns, in both orientations.
// Guard: no item tile overlaps another, every tile lies wholly inside its scrolling container, and a tap on its centre (once scrolled
// into view) reaches that tile.
const cats=[['鉄',['鉄くず（コイル）','鉄くず（プレス）','H2','H1','鋳物','新断ち（ブリキ）']],['銅',['ピカ銅','込銅','真鍮（バルブ付き）','砲金','銅線（被覆あり）']],
 ['アルミ',['アルミ缶','アルミサッシ（ビス付き）','アルミ雑']],['ステン',['SUS304','SUS430（磁性あり）']],['非鉄',['鉛','亜鉛','雑線']],['その他',['基板','モーター（大型）','バッテリー']]];
let id=100;const items=cats.flatMap(([category,names],c)=>names.map(name=>({productId:String(++id),name,categoryId:'c'+c,category,unitCode:'kg',unitState:'RESOLVED',defaultWeightDeductionRaw:'0',masterRevision:'a'.repeat(64)})));
const recent=['101','108','118','102','112','105','110','120'];

test('item picker: recent row above six category columns; no tile overlaps or leaves its tappable area',async t=>{
 const served=await serveFakeField(),browser=await chromium.launch(chromiumOptions);
 try{
  for(const viewport of [{width:720,height:1199},{width:1200,height:719}])await t.test(`${viewport.width}x${viewport.height}`,async()=>{
   const context=await browser.newContext({viewport,deviceScaleFactor:1.5,isMobile:true,hasTouch:true});
   await context.addInitScript(ids=>{try{localStorage.setItem('jinwa-field-recent-items-v1',JSON.stringify(ids));}catch{}},recent);
   const page=await context.newPage(),backend=createFakeFieldBackend({startCreated:true,catalogItems:items});page.setDefaultTimeout(10000);await backend.install(page);
   try{
    await page.goto(served.origin);await pairAndHome(page);await page.locator('[data-visit-id]').first().tap();await page.locator('[data-t4-detail]').waitFor();
    await page.locator('[data-next-empty="true"] [data-et-name]').tap();await page.locator('[data-item-picker]').waitFor();await page.waitForTimeout(300);
    const layout=await page.evaluate(()=>{
     const rect=el=>{const r=el.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom,width:r.width,height:r.height};};
     const tiles=[...document.querySelectorAll('[data-item-picker] [data-product-id]:not([data-pick="prev"])')];
     // Inside the container's scrolled content: the recent row slides sideways, a column scrolls down.
     const out=tiles.map(el=>{const box=el.parentElement.closest('[data-recent-items],.t4-col'),r=rect(el),b=rect(box),x=r.left-b.left+box.scrollLeft,y=r.top-b.top+box.scrollTop;
      return {name:el.textContent,kind:el.dataset.pick,r,inside:x>=-.5&&x+r.width<=box.scrollWidth+.5&&y>=-.5&&y+r.height<=box.scrollHeight+.5&&
       (box.matches('[data-recent-items]')?r.top>=b.top-.5&&r.bottom<=b.bottom+.5:r.left>=b.left-.5&&r.right<=b.right+.5),
       textFits:el.scrollWidth<=el.clientWidth+1&&el.scrollHeight<=el.clientHeight+1};});
     return {tiles:out,columns:document.querySelectorAll('[data-item-picker] .t4-col').length,recentColumn:!!document.querySelector('[data-item-picker] .t4-col[data-recent-items]'),
      recentRow:!!document.querySelector('[data-item-picker] [data-recent-items]:not(.t4-col)'),overflow:document.documentElement.scrollWidth>innerWidth};
    });
    assert.equal(layout.recentColumn,false,'recent items are not a column');
    assert.equal(layout.recentRow,true,'recent items are a row above the categories');
    assert.equal(layout.columns,6,'the draft\'s six category columns');
    assert.equal(layout.overflow,false);
    for(const tile of layout.tiles){assert.ok(tile.inside,`tile inside its container: ${JSON.stringify(tile)}`);assert.ok(tile.textFits,`name fits its tile: ${tile.name}`);}
    for(let i=0;i<layout.tiles.length;i++)for(let j=i+1;j<layout.tiles.length;j++){const a=layout.tiles[i].r,b=layout.tiles[j].r;
     const overlap=a.left<b.right-.5&&b.left<a.right-.5&&a.top<b.bottom-.5&&b.top<a.bottom-.5;
     assert.ok(!overlap,`${layout.tiles[i].name} and ${layout.tiles[j].name} overlap`);}
    // Every tile is reachable: scroll it into view inside its own container, then the centre hits it.
    const misses=await page.evaluate(()=>[...document.querySelectorAll('[data-item-picker] [data-product-id]')].flatMap(el=>{
     el.scrollIntoView({block:'nearest',inline:'nearest'});const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
     return el.contains(hit)?[]:[`${el.textContent} → ${hit?.outerHTML.slice(0,80)}`];}));
    assert.deepEqual(misses,[],'every tile can be tapped');
    await page.locator('[data-item-picker] [data-pick="list"]').filter({hasText:/^鉛$/}).tap();
    await page.waitForFunction(()=>!document.querySelector('[data-item-picker]'));
    assert.equal(await page.locator('#t4-rows tr').first().locator('[data-et-name]').textContent(),'鉛');
   }finally{await context.close();}
  });
 }finally{await browser.close();await served.close();}
});
