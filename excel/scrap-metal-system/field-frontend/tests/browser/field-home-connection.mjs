// FIELD-65 #37: a known browser disconnect must be visible before a car is tapped.
// Real home and browser events; synthetic read-only cards; all resources fulfilled
// from an in-memory component bundle. No service, backend, device or full build.
import test from 'node:test';
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {chromium,chromiumOptions} from './browserRuntime.mjs';

const root=fileURLToPath(new URL('../..',import.meta.url));
const origin='http://127.0.0.1:41837';
const entry=`
import React from 'react';import {createRoot} from 'react-dom/client';
import './src/tokens.css';import './src/ui.css';import './src/ViewportLayout.css';
import './src/TouchScreens.css';import './src/Locale.css';import './src/FieldConnectionEntry.css';import './src/FieldLiveCompact.css';
import {FieldConnectedHome} from './src/FieldConnectedHome.jsx';
const params=new URL(location.href).searchParams,locale=params.get('locale')||'ja';
const items=params.has('empty')?[]:[1,2,3,4,5,6,7,8].map(n=>({workId:'synthetic-'+n,callDate:'2026-10-11',callNumber:n,plate:{number:'9999',region:'品川',class:'300',kana:'あ'},lifecycle:'open',epoch:1,seq:0,vehicleHint:null}));
const cards={byWork:Object.fromEntries(items.map(item=>[item.workId,{status:'ready',lifecycle:'open',fieldPartStatus:'weighing',atCursor:{epoch:1,seq:0}}]))};
const cardController={getSnapshot:()=>cards,subscribe:()=>()=>{},load(){},retry(){}};
// ?listError: the list read itself failed (first load / 再取得) while Wi-Fi is up; the background re-read does not run over an error.
const state=params.has('listError')?{status:'error',error:{code:'FIELD_WORK_LIST_FAILED'},complete:false,items}:{status:'ready',error:null,complete:true,items};
// refresh: the home's 1-second background re-read. window.refreshMode: 'ok' answers (unchanged list → false), 'fail' rejects as an
// unreachable backend does (Wi-Fi up), 'skip' resolves null as the receiver does when another read is still in flight.
window.refreshMode='ok';
const controller={getSnapshot:()=>state,subscribe:()=>()=>{},getCardStatusController:()=>cardController,refresh:()=>window.refreshMode==='fail'?Promise.reject(new Error('unreachable')):Promise.resolve(window.refreshMode==='skip'?null:false)};
window.homeEvents=[];
// ?delete: every car offers the delete cross (a qualified native deletion controller that says eligible and, like the real one, notifies once its eligibility is read).
const discardProps=params.has('delete')?{discardStorage:{read:()=>[]},discardControllerFactory:()=>({getSnapshot:()=>({status:'idle',eligible:true,productCount:0}),subscribe:listener=>{const t=setTimeout(listener,0);return()=>clearTimeout(t);},refreshEligibility(){},hasPending:()=>false,discard(){homeEvents.push({type:'discard'});},queryPending(){}})}:{};
createRoot(document.getElementById('root')).render(<div className='c-field-connection-live'><FieldConnectedHome {...discardProps} menu={<details className='t4-menuhost' data-connection-menu='true'><summary className='t4-menu' aria-label='menu'>≡</summary></details>} controller={controller} locale={locale} shiftMode='TEST' onOpenWork={item=>homeEvents.push({type:'open',id:item.workId})} onCreate={()=>homeEvents.push({type:'create'})} onSendWork={item=>homeEvents.push({type:'send',id:item.workId})}/></div>);
`;
const plugins=process.env.FIELD37_MUTATION==='drop-offline-listener'?[{name:'drop-offline-listener',setup(builder){
 builder.onLoad({filter:/\/FieldConnectedHome\.jsx$/},args=>{
  const original=readFileSync(args.path,'utf8'),contents=original.replace("window.addEventListener('offline', update);",'');
  if(contents===original)throw Error('FIELD37 mutation did not apply');
  return {contents,loader:'jsx',resolveDir:fileURLToPath(new URL('.',import.meta.url))};
 });
}}]:[];
const built=await build({stdin:{contents:entry,resolveDir:root,sourcefile:'field37-home-fixture.jsx',loader:'jsx'},bundle:true,jsx:'automatic',format:'esm',outfile:join(root,'fixture.js'),write:false,define:{'process.env.NODE_ENV':'"production"'},plugins});
const js=built.outputFiles.find(file=>file.path.endsWith('.js')).text,css=built.outputFiles.find(file=>file.path.endsWith('.css')).text;
const html='<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"></head><body><div id="root"></div><script type="module" src="/fixture.js"></script></body></html>';
const copy={ja:'通信が切れています。新しい車は内場で伝票を作ります（口頭で伝えてください）',zh:'网络断了。新来的车由内场开单（请口头告诉内场）',en:'Connection lost. The office makes the slip for new cars (tell them in person)',vi:'Mất kết nối. Văn phòng sẽ lập phiếu cho xe mới (hãy báo trực tiếp)'};
const geometry=()=>{
 const rect=el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};};
 return [...document.querySelectorAll('[data-visit-id],summary.t4-menu,[data-home-new]')].map(rect);
};

test('known offline is a stable four-language home notice, preserving car/new/menu targets without claiming backend availability',async()=>{
 const browser=await chromium.launch(chromiumOptions);
 try{
  for(const viewport of [{width:941,height:1449},{width:960,height:480},{width:960,height:400}])for(const locale of Object.keys(copy)){
   const context=await browser.newContext({viewport,hasTouch:true,serviceWorkers:'block'});
   try{
    const page=await context.newPage(),errors=[];page.on('pageerror',error=>errors.push(error.message));
    await context.route('**/*',route=>{
     const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();
     const assets={'/fixture.js':['text/javascript',js],'/fixture.css':['text/css',css],'/':['text/html',html]},asset=assets[url.pathname];
     return asset?route.fulfill({contentType:asset[0],body:asset[1]}):route.abort();
    });
    await page.goto(origin+'/?locale='+locale);await page.locator('[data-visit-id]').nth(7).waitFor();
    const before=await page.evaluate(geometry),notice=page.locator('[data-home-offline]');
    assert.equal(await notice.count(),0,'online does not claim the backend is available');
    await context.setOffline(true);await page.waitForTimeout(100);
    assert.equal(await notice.count(),1,'browser-known offline must be visible without tapping a car');
    assert.equal(await notice.textContent(),copy[locale]);
    assert.equal(await notice.getAttribute('role'),'status');
    assert.deepEqual(await page.evaluate(geometry),before,'the offline notice must not move car, send, new or menu targets');
    const noticeGeometry=await notice.evaluate(el=>{
     const r=el.getBoundingClientRect(),overlap=other=>{const b=other.getBoundingClientRect();return r.left<b.right&&r.right>b.left&&r.top<b.bottom&&r.bottom>b.top;};
     return {font:parseFloat(getComputedStyle(el).fontSize),within:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,overlap:[...document.querySelectorAll('[data-home-new],.t4-badge,summary.t4-menu,[data-t4-lang]')].some(overlap)};
    });
    assert.ok(noticeGeometry.font>=16&&noticeGeometry.within&&!noticeGeometry.overlap,'offline wording remains readable and does not cover header controls');
    await page.evaluate(()=>window.dispatchEvent(new Event('offline')));await page.waitForTimeout(60);
    assert.equal(await notice.count(),1,'repeated offline events keep one fixed notice');
    // 大王 10-19: cut off, no new car (the office makes that slip). The button is grey and a forced tap creates nothing.
    assert.equal(await page.locator('[data-home-new]').isDisabled(),true,'offline: ＋ 新しい来場 is grey');
    await page.locator('[data-home-new]').tap({force:true});
    assert.deepEqual(await page.evaluate(()=>homeEvents),[],'offline: no create');
    await context.setOffline(false);await page.waitForTimeout(100);
    // Online alone is not an answer (#993 Codex P1): the cut stays until the next background re-read answers.
    assert.equal(await notice.count(),1,'online alone keeps the cut until the backend answers');
    await page.waitForTimeout(1300);
    assert.equal(await notice.count(),0,'the first answering re-read removes the offline warning without a connected/success claim');
    await page.locator('[data-home-new]').tap();
    assert.deepEqual(await page.evaluate(()=>homeEvents),[{type:'create'}],'back online the existing create action works again');
    await page.touchscreen.tap(4,viewport.height-4);await page.waitForTimeout(200); // release the draft's :active press scale on ＋ 新しい来場
    assert.deepEqual(await page.evaluate(geometry),before);
    assert.deepEqual(errors,[]);
    console.log('PASS #37 '+viewport.width+'x'+viewport.height+' '+locale);
   }finally{await context.close();}
  }
  // In this route-fulfilled harness Chromium starts navigator.onLine=true even
  // with context offline=true. Supply the known browser signal before React
  // mounts to cover initialization; event transitions above use real setOffline.
  const context=await browser.newContext({viewport:{width:960,height:400},hasTouch:true,serviceWorkers:'block'});
  try{
   const page=await context.newPage();page.setDefaultTimeout(5000);
   await context.addInitScript(()=>Object.defineProperty(navigator,'onLine',{get:()=>false,configurable:true}));
   await context.route('**/*',route=>{const path=new URL(route.request().url()).pathname,asset=path==='/fixture.js'?['text/javascript',js]:path==='/fixture.css'?['text/css',css]:['text/html',html];return route.fulfill({contentType:asset[0],body:asset[1]});});
   await page.goto(origin+'/?locale=zh&empty');await page.locator('[data-home-new]').waitFor();
   assert.equal(await page.evaluate(()=>navigator.onLine),false,'initial offline fixture must expose the browser disconnect');
   assert.equal(await page.locator('[data-home-offline]').textContent(),copy.zh);
   assert.equal(await page.locator('[data-home-new]').isDisabled(),true);
   await page.locator('[data-home-new]').tap({force:true});assert.deepEqual(await page.evaluate(()=>homeEvents),[]);
   console.log('PASS #37 initially offline empty home');
  }finally{await context.close();}
  // The backend stops answering while Wi-Fi is up (navigator.onLine stays true): the failing background re-read is the signal.
  {
  const context=await browser.newContext({viewport:{width:960,height:400},hasTouch:true,serviceWorkers:'block'});
  try{
   const page=await context.newPage();page.setDefaultTimeout(5000);
   await context.route('**/*',route=>{const path=new URL(route.request().url()).pathname,asset=path==='/fixture.js'?['text/javascript',js]:path==='/fixture.css'?['text/css',css]:['text/html',html];return route.fulfill({contentType:asset[0],body:asset[1]});});
   await page.goto(origin+'/?locale=ja&delete');await page.locator('[data-visit-id]').nth(7).waitFor();
   await page.waitForTimeout(1300);
   assert.equal(await page.locator('[data-visit-remove]').count(),8,'対照: online every car can be deleted');
   await page.locator('[data-visit-remove]').first().tap();await page.locator('[data-visit-delete-dialog]').waitFor();
   assert.equal(await page.locator('[data-home-offline]').count(),0,'対照: re-reads answer → no notice');
   assert.equal(await page.locator('[data-home-new]').isDisabled(),false);
   await page.evaluate(()=>{window.refreshMode='fail';});await page.waitForTimeout(1300);
   assert.equal(await page.evaluate(()=>navigator.onLine),true,'Wi-Fi is still up');
   assert.equal(await page.locator('[data-home-offline]').textContent(),copy.ja,'a failing re-read says the connection is lost');
   assert.equal(await page.locator('[data-home-new]').isDisabled(),true,'and no new car');
   assert.equal(await page.locator('[data-visit-delete-dialog]').count(),0,'an open delete question closes (deleting is a write)');
   assert.equal(await page.locator('[data-visit-remove]').count(),0,'and no delete cross');
   await page.locator('[data-home-new]').tap({force:true});assert.deepEqual(await page.evaluate(()=>homeEvents),[]);
   // A stalled retry: the next ticks are skipped (null). No answer came back, so the lock stays (#992 Codex P1).
   await page.evaluate(()=>{window.refreshMode='skip';});await page.waitForTimeout(2300);
   assert.equal(await page.locator('[data-home-offline]').count(),1,'a skipped re-read does not clear the lock');
   assert.equal(await page.locator('[data-home-new]').isDisabled(),true);
   assert.equal(await page.locator('[data-visit-remove]').count(),0);
   await page.evaluate(()=>{window.refreshMode='ok';});await page.waitForTimeout(1300);
   assert.equal(await page.locator('[data-home-offline]').count(),0,'the next re-read that answers clears it');
   assert.equal(await page.locator('[data-visit-remove]').count(),8);
   await page.locator('[data-home-new]').tap();assert.deepEqual(await page.evaluate(()=>homeEvents),[{type:'create'}]);
   console.log('PASS #37 unreachable backend with Wi-Fi up');
   // The browser coming back online is not proof the backend answers (#993 Codex P1): while no re-read has answered yet (skipped
   // ticks) the cut stays; the first answer clears it.
   await page.evaluate(()=>{window.refreshMode='skip';homeEvents.length=0;});
   await context.setOffline(true);await page.locator('[data-home-offline]').waitFor();
   await context.setOffline(false);await page.waitForTimeout(2300);
   assert.equal(await page.evaluate(()=>navigator.onLine),true);
   assert.equal(await page.locator('[data-home-offline]').count(),1,'back online without an answer keeps the lock');
   assert.equal(await page.locator('[data-home-new]').isDisabled(),true);
   assert.equal(await page.locator('[data-visit-remove]').count(),0);
   await page.locator('[data-home-new]').tap({force:true});assert.deepEqual(await page.evaluate(()=>homeEvents),[]);
   await page.evaluate(()=>{window.refreshMode='ok';});await page.waitForTimeout(1300);
   assert.equal(await page.locator('[data-home-offline]').count(),0,'the first answer after reconnecting clears it');
   assert.equal(await page.locator('[data-home-new]').isDisabled(),false);
   console.log('PASS #37 back online stays locked until the backend answers');
   // The list read itself failed (no background re-read runs over an error): the same lock, Wi-Fi up (#992 Codex P1).
   await page.goto(origin+'/?locale=ja&listError');await page.locator('[data-visit-id]').first().waitFor();
   assert.equal(await page.evaluate(()=>navigator.onLine),true);
   assert.equal(await page.locator('[data-home-offline]').textContent(),copy.ja,'a failed list read says the connection is lost');
   assert.equal(await page.locator('[data-home-new]').isDisabled(),true,'and no new car');
   await page.locator('[data-home-new]').tap({force:true});assert.deepEqual(await page.evaluate(()=>homeEvents),[]);
   console.log('PASS #37 failed list read with Wi-Fi up');
  }finally{await context.close();}
  }
 }finally{await browser.close();}
});

test('mobile 390x844 keeps the offline notice readable without covering home entry controls',async()=>{
 const browser=await chromium.launch(chromiumOptions);
 const context=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,serviceWorkers:'block'});
 try{
  const page=await context.newPage();page.setDefaultTimeout(5000);
  await context.route('**/*',route=>{const url=new URL(route.request().url());if(url.origin!==origin)return route.abort();const asset=url.pathname==='/fixture.js'?['text/javascript',js]:url.pathname==='/fixture.css'?['text/css',css]:['text/html',html];return route.fulfill({contentType:asset[0],body:asset[1]});});
  await page.goto(origin+'/?locale=en');await page.locator('[data-visit-id]').nth(7).waitFor();
  const before=await page.evaluate(geometry),headerGeometry=()=>[...document.querySelectorAll('[data-home-new],.t4-badge,summary.t4-menu,[data-t4-lang]')].map(el=>{const r=el.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height};}),headerBefore=await page.evaluate(headerGeometry);
  await context.setOffline(true);await page.waitForTimeout(100);
  const notice=page.locator('[data-home-offline]');assert.equal(await notice.count(),1);
  const rendered=await notice.evaluate(el=>{
   const r=el.getBoundingClientRect(),overlap=other=>{const b=other.getBoundingClientRect();return r.left<b.right&&r.right>b.left&&r.top<b.bottom&&r.bottom>b.top;};
   return {width:r.width,height:r.height,top:r.top,bottom:r.bottom,scrollWidth:el.scrollWidth,clientWidth:el.clientWidth,font:parseFloat(getComputedStyle(el).fontSize),within:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,overlap:[...document.querySelectorAll('[data-home-new],.t4-badge,summary.t4-menu,[data-t4-lang]')].some(overlap)};
  });
  console.log('#37 mobile rendered '+JSON.stringify(rendered));
  // The 10-19 wording (「…新しい車は内場で伝票を作ります（口頭で伝えてください）」) wraps to two lines at 390 px; it still must not overflow.
  assert.ok(rendered.scrollWidth<=rendered.clientWidth&&rendered.height<=96,'mobile offline text must fit its notice without a narrow overflowing column');
  assert.ok(rendered.font>=16&&rendered.within&&!rendered.overlap,'mobile notice must not cover New visit, shift or menu');
  assert.deepEqual(await page.evaluate(headerGeometry),headerBefore,'the mobile footer warning must keep New visit, shift and menu in place');
  assert.equal(await page.locator('[data-visit-id]').count(),8,'the warning retains all original car entries');
  assert.equal(await page.locator('[data-home-new]').isDisabled(),true);
  await page.locator('[data-home-new]').tap({force:true});assert.deepEqual(await page.evaluate(()=>homeEvents),[]);
  await context.setOffline(false);await page.waitForTimeout(1300);await page.touchscreen.tap(4,840);await page.waitForTimeout(200);assert.equal(await notice.count(),0);assert.deepEqual(await page.evaluate(geometry),before);
  console.log('PASS #37 mobile 390x844');
 }finally{await context.close();await browser.close();}
});
