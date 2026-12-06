import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';

// 大王 2026-10-12: when the office finishes a visit (or this terminal deletes it) the car goes "like a bubble, at once".
// The home draws the leaving car once more, popping where it stood (transform + opacity, ~0.35 s), and then it is gone.
// Checked here: the card is finally removed; while it pops it cannot be tapped; the other cars do not move; with reduced
// motion it is gone at once. (The animation's details are not tested.) Real T4Home in a small harness.
const root=new URL('../src/',import.meta.url).pathname;
const css=(await Promise.all(['T4v19.css','T4Screens.css'].map(name=>readFile(root+name,'utf8')))).join('\n');
const harness=`
import {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {T4Home} from './T4Home.jsx';
const car=(n,i)=>({id:'00000000-0000-4000-8000-00000000000'+n,callNumber:n,plate:{number:String(1000+n),region:'相模',kind:'300',kana:'さ'},status:'現場作業中',
 fieldStageLabel:'現場作業中',fieldStageTone:'work',evidenceStatus:null,localCargo:[],items:[],removable:false});
function Harness(){
 const [visits,setVisits]=useState([1,2,3,4].map(car));
 window.remove=n=>setVisits(v=>v.filter(x=>x.callNumber!==n));
 window.add=n=>setVisits(v=>[...v,car(n)]);
 window.opened=window.opened||[];
 return <T4Home locale="ja" T={t=>t} visits={visits} onOpen={id=>window.opened.push(id)} onCreate={()=>{}}/>;
}
createRoot(document.getElementById('root')).render(<Harness/>);`;
const id=n=>'00000000-0000-4000-8000-00000000000'+n;
const boxes=page=>page.evaluate(()=>Object.fromEntries([...document.querySelectorAll('[data-visit-id]')].map(e=>{const r=e.getBoundingClientRect();return [e.dataset.visitId,[Math.round(r.x),Math.round(r.y)]];})));

test('a leaving car pops and is gone; it cannot be tapped meanwhile; the others stay put',async t=>{
 const built=await build({stdin:{contents:harness,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'empty'}});
 const script=built.outputFiles[0].text;
 const server=createServer((req,res)=>{res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type',req.url==='/app.js'?'application/javascript':req.url==='/app.css'?'text/css':'text/html');
  res.end(req.url==='/app.js'?script:req.url==='/app.css'?css:'<!doctype html><html><body style="margin:0;height:100vh"><link rel="stylesheet" href="/app.css"><div id="root" style="height:100%"></div><script src="/app.js"></script></body></html>');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
 try{
  browser=await chromium.launch(chromiumOptions);
  for(const reducedMotion of ['no-preference','reduce'])await t.test(`reduced motion: ${reducedMotion}`,async()=>{
   const page=await browser.newPage({viewport:{width:1200,height:719},hasTouch:true,isMobile:true,reducedMotion});
   try{
    await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());await page.goto(origin);
    await page.waitForFunction(()=>document.querySelectorAll('[data-visit-id]').length===4);
    const before=await boxes(page);
    await page.evaluate(()=>window.remove(2));
    if(reducedMotion==='reduce'){
     assert.equal(await page.locator(`[data-visit-id="${id(2)}"]`).count(),0,'gone at once');
    }else{
     // A P3: the popping car is no longer a [data-visit-id] (a selector for cars must not find it).
     assert.equal(await page.locator(`[data-visit-id="${id(2)}"]`).count(),0,'no longer a car');
     const ghost=page.locator(`[data-popping-visit-id="${id(2)}"]`);
     assert.equal(await ghost.getAttribute('data-popping'),'true','it pops');
     // A tap during the pop does nothing.
     const r=await ghost.boundingBox();await page.touchscreen.tap(r.x+r.width/2,r.y+r.height/2);
     assert.deepEqual(await page.evaluate(()=>window.opened),[]);
     assert.equal(await ghost.evaluate(e=>getComputedStyle(e).pointerEvents),'none');
     await page.waitForFunction(i=>!document.querySelector(`[data-popping-visit-id="${i}"]`),id(2),{timeout:2000});
    }
    const after=await boxes(page);
    assert.deepEqual(after,Object.fromEntries(Object.entries(before).filter(([k])=>k!==id(2))),'the other cars did not move');
    await page.locator(`[data-visit-id="${id(3)}"]`).tap();assert.deepEqual(await page.evaluate(()=>window.opened),[id(3)],'the others still open');
    // A P2: a second car leaves, then two new ones come: they fill the first empty slots (where 1 and 2 stood), no holes.
    const slot1=before[id(1)],slot2=before[id(2)];
    await page.evaluate(()=>window.remove(3));await page.waitForFunction(i=>!document.querySelector(`[data-popping-visit-id="${i}"]`),id(3),{timeout:2000});
    await page.evaluate(()=>{window.add(5);window.add(6);});await page.waitForFunction(()=>document.querySelectorAll('[data-visit-id]').length===3);
    await page.waitForTimeout(100);
    const now=await boxes(page);
    assert.deepEqual([now[id(5)],now[id(6)]],[slot2,before[id(3)]],'the new cars take the first free slots');
    assert.deepEqual(now[id(4)],before[id(4)],'4 stays put');
   }finally{await page.close();}
  });
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
