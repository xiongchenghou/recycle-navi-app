// T4 real Chromium presentation check, synthetic verified read models only.
// No backend/service/device; actual DT3 tests remain a separate acceptance step.
// Run: node tests/browser/t4-home.mjs (PLAYWRIGHT_MODULE and CHROMIUM optional).
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { existsSync, readFileSync, readdirSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url),root=fileURLToPath(new URL('../..',import.meta.url));
let pw=process.env.PLAYWRIGHT_MODULE;
if(!pw)try{pw=require.resolve('playwright');}catch{
 const cache=join(homedir(),'.npm/_npx');
 pw=(existsSync(cache)?readdirSync(cache):[]).map(d=>join(cache,d,'node_modules/playwright')).find(p=>existsSync(join(p,'package.json')));
}
if(!pw)throw Error('Playwright unavailable. Set PLAYWRIGHT_MODULE.');
const {chromium}=require(pw);
const cache=join(homedir(),'Library/Caches/ms-playwright');
const executable=process.env.CHROMIUM||(existsSync(cache)?readdirSync(cache):[]).filter(d=>d.startsWith('chromium-')).sort().reverse().map(d=>{
 const dir=join(cache,d,'chrome-mac-arm64'),app=existsSync(dir)&&readdirSync(dir).find(f=>f.endsWith('.app'));
 return app?join(dir,app,'Contents/MacOS',app.replace(/\.app$/,'')):null;
}).find(p=>p&&existsSync(p));
const origin='http://127.0.0.1:41847';
const entry=`import React from 'react';import {createRoot} from 'react-dom/client';
import './src/tokens.css';import './src/ui.css';import './src/ViewportLayout.css';import './src/TouchScreens.css';import './src/Locale.css';import './src/FieldConnectionEntry.css';import './src/FieldLiveCompact.css';
import {FieldConnectedHome} from './src/FieldConnectedHome.jsx';
const locale=new URL(location.href).searchParams.get('locale')||'ja';
const items=Array.from({length:8},(_,i)=>({workId:'t4-'+i,callDate:'2026-10-11',callNumber:i+1,plate:{number:String(1234+i),region:i===7?'':'品川',class:'300',kana:i===7?'':'あ'},lifecycle:'open',epoch:1,seq:0,vehicleHint:null}));
const cards={byWork:Object.fromEntries(items.map((item,i)=>[item.workId,{status:'ready',lifecycle:'open',fieldPartStatus:i===2?'complete':'weighing',atCursor:{epoch:1,seq:0}}]))};
localStorage.setItem('jinwa-field-card-summary-v1',JSON.stringify({'t4-1':[{name:'鉄くず',value:10,unit:'kg'},{name:'銅B',value:2,unit:'kg'}]}));
localStorage.setItem('jinwa-field-inprogress-v1',JSON.stringify({'t4-1':1}));
const state={status:'ready',error:null,complete:true,items};
const cardController={getSnapshot:()=>cards,subscribe:()=>()=>{},load(){},retry(){}};
const controller={getSnapshot:()=>state,subscribe:()=>()=>{},getCardStatusController:()=>cardController};
window.homeEvents=[];
createRoot(document.getElementById('root')).render(<div className='c-field-connection-live'><details className='c-field-connection-menu'><summary aria-label='menu'>≡</summary></details><FieldConnectedHome controller={controller} locale={locale} shiftMode='TEST' onOpenWork={item=>homeEvents.push({type:'open',id:item.workId})} onCreate={()=>homeEvents.push({type:'create'})} onSendWork={item=>homeEvents.push({type:'send',id:item.workId})}/></div>);`;
const built=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'t4-home-fixture.jsx',loader:'jsx'},bundle:true,jsx:'automatic',format:'esm',outfile:join(root,'fixture.js'),write:false,define:{'process.env.NODE_ENV':'"production"'},});
const js=built.outputFiles.find(f=>f.path.endsWith('.js')).text,css=built.outputFiles.find(f=>f.path.endsWith('.css')).text;
const html='<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>';
const browser=await chromium.launch({headless:true,executablePath:executable});
const messages=[];
try{
 for(const viewport of [{width:1200,height:719},{width:720,height:1199}])for(const locale of ['ja','zh','en','vi']){
  const context=await browser.newContext({viewport,hasTouch:true,serviceWorkers:'block'});
  try{
   const page=await context.newPage();page.setDefaultTimeout(5000);const errors=[];page.on('pageerror',e=>errors.push(e.message));
   await context.route('**/*',route=>{const p=new URL(route.request().url());if(p.origin!==origin)return route.abort();const assets={'/':['text/html',html],'/fixture.js':['text/javascript',js],'/fixture.css':['text/css',css]},a=assets[p.pathname];return a?route.fulfill({contentType:a[0],body:a[1]}):route.abort();});
   await page.goto(origin+'/?locale='+locale);await page.locator('[data-visit-id]').nth(7).waitFor();
   const geometry=await page.evaluate(()=>{const r=el=>{const b=el.getBoundingClientRect();return{x:b.x,y:b.y,width:b.width,height:b.height,right:b.right,bottom:b.bottom};};return{cards:[...document.querySelectorAll('[data-visit-id]')].map(r),body:r(document.querySelector('.t4-cars')),scroll:[...document.querySelectorAll('.t4-zone')].map(el=>[el.scrollHeight,el.clientHeight]),whole:document.documentElement.scrollWidth,screen:innerWidth,symbols:document.querySelectorAll('symbol').length,uses:[...document.querySelectorAll('.t4-tk-art use')].map(el=>el.getAttribute('href')),touch:getComputedStyle(document.querySelector('.t4-carwrap')).touchAction};});
   assert.equal(geometry.cards.length,8);assert.equal(geometry.symbols,1);assert.equal(new Set(geometry.uses).size,1);assert.equal(geometry.uses.length,8);
   assert.equal(geometry.touch,'none','any part of the truck owns touch drag');
   assert.ok(geometry.whole<=geometry.screen,'no horizontal overflow');
   for(const c of geometry.cards){assert.deepEqual([c.width,c.height],[200,150]);assert.ok(c.x>=0&&c.right<=viewport.width&&c.y>=0&&c.bottom<=viewport.height,'all eight fixed-size trucks remain visible: '+JSON.stringify(c));}
   // The draft's zone keeps its canvas at min-height 100% under the title, so the zone itself may scroll by the title's
   // height (as the draft does); what matters is that all eight trucks are visible without scrolling.
   const zone=await page.locator('.t4-zone').boundingBox();
   for(const c of geometry.cards)assert.ok(c.bottom<=zone.y+zone.height&&c.right<=zone.x+zone.width,'eight trucks visible without scrolling: '+JSON.stringify(c));
   assert.equal(await page.locator('[data-visit-remove]').count(),0,'backend-unavailable deletion stays hidden');
   assert.ok((await page.locator('[data-visit-id="t4-1"] .t4-tk-state').textContent()).includes('12.0 kg'),'caption reads the existing local summary');
   assert.equal(await page.locator('[data-visit-id="t4-0"]').getAttribute('data-truck-stage'),'work');
   assert.equal(await page.locator('[data-visit-id="t4-1"]').getAttribute('data-truck-stage'),'busy');
   assert.equal(await page.locator('[data-visit-id="t4-2"]').getAttribute('data-truck-stage'),'sent');
   if(process.env.T4_HOME_EVIDENCE && ['ja','en'].includes(locale)){mkdirSync(process.env.T4_HOME_EVIDENCE,{recursive:true});await page.screenshot({path:join(process.env.T4_HOME_EVIDENCE,`home-${viewport.width}x${viewport.height}-${locale}.png`)});}
   const card=page.locator('[data-visit-id="t4-0"]');const before=await card.boundingBox();const x=before.x+100,y=before.y+80;
   const cdp=await context.newCDPSession(page);
   await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
   await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+7,y}]});
   await page.waitForTimeout(40);assert.ok((await card.getAttribute('class')).includes('t4-lifted'),'touch on truck body lifts after 6px');
   await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:x+55,y:y+90}]});await page.waitForTimeout(30);
   const held=await card.evaluate(el=>getComputedStyle(el).transform);assert.ok(held.includes('55')&&held.includes('90'),'RAF transform follows the finger');
   await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await page.waitForTimeout(40);
   const after=await card.boundingBox();assert.notDeepEqual(after,before,'drop saves a changed position');
   assert.equal(await card.evaluate(el=>getComputedStyle(el).transform),'none','drop has no overshoot/return transform');
   assert.deepEqual(await page.evaluate(()=>homeEvents),[],'drag click does not open the detail page');
   await card.tap();await page.waitForTimeout(20);assert.deepEqual(await page.evaluate(()=>homeEvents),[{type:'open',id:'t4-0'}],'a fresh touch tap opens the existing work');
   assert.ok(await page.evaluate(()=>Object.keys(JSON.parse(localStorage.getItem('jinwa-field-home-positions-v19'))||{}).length>0),'per-terminal position storage is used');
   await page.reload();await page.locator('[data-visit-id]').nth(7).waitFor();
   assert.deepEqual(await page.locator('[data-visit-id="t4-0"]').boundingBox(),after,'drop position restores after reload from the original storage');
   assert.deepEqual(errors,[]);
   console.log('PASS T4 home '+viewport.width+'x'+viewport.height+' '+locale);messages.push({viewport,locale,status:'PASS',geometry});
  }finally{await context.close();}
 }
}finally{await browser.close();}
if(process.env.T4_HOME_EVIDENCE)writeFileSync(join(process.env.T4_HOME_EVIDENCE,'browser-results.json'),JSON.stringify(messages,null,2));
