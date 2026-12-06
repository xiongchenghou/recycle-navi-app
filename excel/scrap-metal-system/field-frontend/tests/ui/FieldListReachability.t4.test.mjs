import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import React,{act} from 'react';import {build} from 'esbuild';
// #995 follow-up (A's two surviving mutations): the effects SSR cannot run. Real React in jsdom, synthetic controllers.
// ① the answer is kept per list controller: a new controller (a new shift's client) waits for its own answer again;
// ② the new-car page writes only when the list is writable (answered and reachable), not merely "not offline" — and a list that
//    has not answered yet is waiting, not a cut: no 「内場で伝票を」 notice, nothing typed is dropped (#998 Codex P2).
const {JSDOM}=createRequire(process.env.FIELD_UI_TEST_PACKAGE||new URL('../../../frontend/package.json',import.meta.url))('jsdom');const dom=new JSDOM('<body></body>',{url:'http://synthetic.invalid'});
for(const k of ['window','document','HTMLElement','Event','MouseEvent','localStorage','navigator'])Object.defineProperty(globalThis,k,{value:dom.window[k],configurable:true});
globalThis.ResizeObserver=class {constructor(cb){this.cb=cb;}observe(){this.cb([{contentRect:{width:1200,height:719}}]);}disconnect(){}};globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client');const modules=new URL('../../node_modules/',import.meta.url).pathname;
const bundle=async entry=>{const built=await build({entryPoints:[new URL(entry,import.meta.url).pathname],bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'runtime',setup(b){b.onResolve({filter:/^(?:react(?:\/jsx-runtime)?|react-dom)$/},a=>({path:'file://'+modules+({react:'react/index.js','react/jsx-runtime':'react/jsx-runtime.js','react-dom':'react-dom/index.js'}[a.path]),external:true}));}}]});
 return import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));};
const {useListReachability}=await bundle('../../src/listReachability.mjs');
const {FieldConnectionEntry}=await bundle('../../src/FieldConnectionEntry.jsx');

// A list controller whose re-read never answers (a held request): only a published ready list can answer for it.
function listController(status){
 let state=Object.freeze({status,items:[],complete:status==='ready',error:null});const listeners=new Set();
 return {getSnapshot:()=>state,subscribe:l=>{listeners.add(l);return()=>listeners.delete(l);},
  publish(next){state=Object.freeze({items:[],complete:true,error:null,...next});for(const l of [...listeners])l();},
  refresh:()=>new Promise(()=>{}),loadFirst:()=>new Promise(()=>{}),loadMore:()=>new Promise(()=>{}),getCardStatusController:()=>null};
}
async function mount(element){const box=document.createElement('div');document.body.append(box);const root=createRoot(box);
 await act(async()=>{root.render(element);});
 return {box,render:async next=>act(async()=>{root.render(next);}),close:async()=>{await act(async()=>root.unmount());box.remove();}};}

test('① a new list controller (a new shift) waits for its own first answer; the old one\'s answer does not carry over',async()=>{
 let seen=null;const Probe=({controller})=>{seen=useListReachability(controller,{active:false});return null;};
 const first=listController('ready'),second=listController('loading');
 const m=await mount(React.createElement(Probe,{controller:first}));
 try{
  assert.deepEqual({answered:seen.answered,writable:seen.writable,offline:seen.offline},{answered:true,writable:true,offline:false},'a ready list has answered');
  await m.render(React.createElement(Probe,{controller:second}));
  assert.deepEqual({answered:seen.answered,writable:seen.writable,offline:seen.offline},{answered:false,writable:false,offline:false},
   'the new controller has not answered yet: no new car, but that is not a cut');
  await act(async()=>second.publish({status:'ready'}));
  assert.deepEqual({answered:seen.answered,writable:seen.writable},{answered:true,writable:true},'its own first list answers');
  await m.render(React.createElement(Probe,{controller:null}));
  assert.equal(seen.writable,false,'no list, no new car');
 }finally{await m.close();}
});

test('② the new-car page follows writable: while the list (here a new shift\'s) has not answered, the keys and 来場を作る stay grey, without the offline notice and without dropping the plate',async()=>{
 const paired=Object.freeze({status:'paired',error:'',revision:0}),session={pair(){},leave(){},subscribe:()=>()=>{},getSnapshot:()=>paired};
 let work=Object.freeze({status:'idle',error:'',workId:null,view:null,plate:'',plateParts:{region:'',kind:'',kana:''}});const workListeners=new Set();
 const setWork=next=>{work=Object.freeze({...work,...next});for(const l of [...workListeners])l();};
 const controller={getSnapshot:()=>work,subscribe:l=>{workListeners.add(l);return()=>workListeners.delete(l);},
  setPlate:plate=>setWork({plate}),setPlateParts:plateParts=>setWork({plateParts}),create(){throw Error('no create in this test');},newWork(){},refresh(){}};
 let list=listController('ready');
 const workConnection={getController:()=>controller,getWorkListController:()=>list,subscribeReadings:()=>()=>{}};
 const m=await mount(React.createElement(FieldConnectionEntry,{connection:{mode:'real'},session,workConnection,initialLocale:'ja'}));
 const q=selector=>m.box.querySelector(selector);
 const tap=async el=>{assert.ok(el,'button exists');await act(async()=>el.dispatchEvent(new MouseEvent('click',{bubbles:true})));};
 try{
  assert.ok(q('[data-field-home]'));assert.equal(q('[data-home-new]').disabled,false,'the first list answered');
  await tap(q('[data-home-new]'));
  assert.ok(q('[data-arrival-t4]'),'the new-car page is open');
  assert.equal(q('[data-arrival-panel="number"] [data-number-key="7"]').disabled,false,'answered and reachable: the keys work');
  await act(async()=>controller.setPlate('56'));assert.equal(q('#arrival-number').value,'56');
  // A new shift's client brings a new list controller that has not answered yet (fieldWorkConnection resets workList on a new client).
  list=listController('loading');setWork({});await act(async()=>{});
  assert.ok(q('[data-arrival-t4]'));
  assert.equal(q('[data-arrival-panel="number"] [data-number-key="7"]').disabled,true,'no new car before the new list answers');
  assert.equal(q('[data-arrival-open]').disabled,true);
  assert.equal(q('[data-arrival-offline]'),null,'not yet answered is not shown as a cut (staff must not hand the car to the office)');
  assert.equal(q('#arrival-number').value,'56','nothing typed is dropped while waiting');
  assert.equal(q('[data-return-arrivals]').disabled,false,'the way back stays open');
  await act(async()=>list.publish({status:'ready'}));
  assert.equal(q('[data-arrival-panel="number"] [data-number-key="7"]').disabled,false,'its first answer opens the keys again');
  assert.equal(q('[data-arrival-open]').disabled,false,'and 来場を作る for the plate kept');
 }finally{await m.close();}
});
