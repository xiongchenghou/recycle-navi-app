import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {chromium, chromiumOptions} from './browserRuntime.mjs';
const sourceDir=new URL('../../src/',import.meta.url).pathname;

// Mount the real composition in Chromium. Only its presentation child and
// guarded-action boundary are fixtures, so promise timing and React state are real.
const built=await build({stdin:{resolveDir:sourceDir,loader:'jsx',contents:`
import React from 'react';import {createRoot} from 'react-dom/client';import {FieldLiveConnected} from './FieldLiveConnected.jsx';
const raw={status:'ready',lineId:'L1',readingId:'R1',draft:{itemId:null,unitCode:'kg',weight:'',deductionWeight:''},pendingCount:0,canEdit:true};
const work={status:'ready',workId:'W1',view:{workId:'W1',kernel:{result:{state:{lifecycle:'open',lines:{}},summary:{}}},readingSources:[]}};
const product={productId:'P1',name:'鉄くず',unitCode:'kg'};
const reading={getSnapshot:()=>raw,hasPending:()=>false};const parent={getSnapshot:()=>work};const session={getSnapshot:()=>({status:'paired'})};
const cs={status:'ready',items:[product],complete:true};const catalog={getSnapshot:()=>cs,subscribe:()=>()=>{}};
const drafts=[{controller:reading,state:raw}];const connection={getController:()=>parent,getReadingController:()=>reading,getReadingDrafts:()=>drafts};
let rerender;window.__fixture={raw,work,product,parent,selectResult:null,owns:true,settle:null};connection.getController=()=>window.__fixture.owns?parent:null;
window.__bindings={capabilities:{},actions:{status:{},selectProduct:()=>{if(window.__fixture.local){raw.draft.itemId='P1';rerender();}return new Promise((resolve,reject)=>{window.__fixture.settle=()=>window.__fixture.kind==='reject'?reject(new Error('fixture rejection')):resolve(window.__fixture.kind==='success');});},rawInput:(_s,_f,value)=>{raw.draft.weight=value;rerender();}},canCorrect:()=>false};
function Harness(){const [,bump]=React.useState(0);rerender=()=>bump(n=>n+1);return <FieldLiveConnected {...{session,parent,connection,work,reading,raw,drafts,catalog,locale:'en',readingCopy:{failed:'Existing failure copy',conflict:'Existing conflict copy'}}}/>;}
createRoot(document.getElementById('root')).render(<Harness/>);
`},bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'fixture-boundaries',setup(b){if(process.env.FIELD_PICK_SOURCE_PATH)b.onLoad({filter:/FieldLiveConnected\.jsx$/},()=>({contents:readFileSync(process.env.FIELD_PICK_SOURCE_PATH,'utf8'),resolveDir:sourceDir,loader:'jsx'}));b.onResolve({filter:/FieldLiveCompact\.jsx$/},()=>({path:'view',namespace:'fixture'}));b.onResolve({filter:/fieldLiveBindings\.mjs$/},()=>({path:'bindings',namespace:'fixture'}));b.onLoad({filter:/.*/,namespace:'fixture'},a=>({resolveDir:sourceDir,loader:'jsx',contents:a.path==='bindings'?`export const createFieldLiveBindings=({onFailure})=>{window.__fixture.report=onFailure;return window.__bindings;};`:`import React from 'react';export function FieldLiveCompact({page,actions,inputError,reading}){return <section data-page={page}><button id="pick" onClick={()=>actions.selectProduct({workId:'W1'},window.__fixture.product)}>Pick</button><input id="raw" value={reading.draft.weight} onChange={e=>actions.rawInput({workId:'W1'},'weight',e.target.value)}/><p id="error">{inputError}</p></section>;}` }));}}]});
const js=built.outputFiles[0].text;
const server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/fixture.js'?'text/javascript':'text/html');res.end(req.url==='/fixture.js'?js:'<div id="root"></div><script type="module" src="/fixture.js"></script>');});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const browser=await chromium.launch(chromiumOptions);
async function fixture(local,kind){const page=await browser.newPage();await page.goto(`http://127.0.0.1:${server.address().port}/`);await page.waitForSelector('#pick');await page.evaluate(({local,kind})=>Object.assign(window.__fixture,{local,kind}),{local,kind});await page.click('#pick');return page;}
try{
 await test('late false retains input on detail without opening the keypad',async()=>{
  const page=await fixture(true,'false');await page.waitForSelector('[data-page=detail]');await page.fill('#raw','55.6');await page.evaluate(()=>window.__fixture.settle());await page.waitForTimeout(50);
  assert.equal(await page.textContent('#error'),'Existing failure copy');assert.equal(await page.inputValue('#raw'),'55.6');assert.equal(await page.getAttribute('[data-page]','data-page'),'detail');await page.close();
 });
 await test('early false reports failure without moving or clearing the existing input',async()=>{
  const page=await fixture(false,'false');await page.fill('#raw','12');await page.evaluate(()=>window.__fixture.settle());await page.waitForTimeout(50);
  assert.equal(await page.textContent('#error'),'Existing failure copy');assert.equal(await page.inputValue('#raw'),'12');assert.equal(await page.getAttribute('[data-page]','data-page'),'detail');await page.close();
 });
 await test('late rejection uses the same existing failure copy and keeps input',async()=>{
  const page=await fixture(true,'reject');await page.waitForSelector('[data-page=detail]');await page.fill('#raw','18');await page.evaluate(()=>window.__fixture.settle());await page.waitForTimeout(50);assert.equal(await page.textContent('#error'),'Existing failure copy');assert.equal(await page.inputValue('#raw'),'18');await page.close();
 });
 await test('a binding-specific refusal is retained rather than replaced by the generic false hint',async()=>{
  const page=await fixture(true,'false');await page.waitForSelector('[data-page=detail]');await page.evaluate(()=>{window.__fixture.report('FIELD_READING_UNIT_CONFLICT',{work:true});window.__fixture.settle();});await page.waitForTimeout(50);assert.equal(await page.textContent('#error'),'Existing conflict copy');await page.close();
 });
 await test('early rejection preserves a specific binding refusal and the current detail input',async()=>{
  const page=await fixture(false,'reject');await page.fill('#raw','23');
  await page.evaluate(()=>{window.__fixture.report('FIELD_READING_UNIT_CONFLICT',{work:true});window.__fixture.settle();});await page.waitForTimeout(50);
  assert.equal(await page.textContent('#error'),'Existing conflict copy');assert.equal(await page.inputValue('#raw'),'23');
  assert.equal(await page.getAttribute('[data-page]','data-page'),'detail');await page.close();
 });
 await test('a stale outcome cannot show its failure on another work',async()=>{
  const page=await fixture(true,'false');await page.waitForSelector('[data-page=detail]');await page.evaluate(()=>{window.__fixture.owns=false;window.__fixture.settle();});await page.waitForTimeout(50);assert.equal(await page.textContent('#error'),'');await page.close();
 });
 await test('successful settlement does not show failure or overwrite typed weight',async()=>{
  const page=await fixture(true,'success');await page.waitForSelector('[data-page=detail]');await page.fill('#raw','20');await page.evaluate(()=>window.__fixture.settle());await page.waitForTimeout(50);assert.equal(await page.textContent('#error'),'');assert.equal(await page.inputValue('#raw'),'20');await page.close();
 });
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
