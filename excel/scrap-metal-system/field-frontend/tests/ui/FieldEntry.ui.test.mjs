import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import React,{act} from 'react';import {build} from 'esbuild';

// 外場の平板の入場（D 草稿 v1・大王 2026-10-20 ⑤〜⑩）を、本物の連接頁（FieldConnectionEntry）で押して通す
const {JSDOM}=createRequire(process.env.FIELD_UI_TEST_PACKAGE||new URL('../../../frontend/package.json',import.meta.url))('jsdom');const dom=new JSDOM('<body></body>',{url:'http://synthetic.invalid'});
for(const k of ['window','document','HTMLElement','HTMLInputElement','Event','MouseEvent','localStorage','navigator'])Object.defineProperty(globalThis,k,{value:dom.window[k],configurable:true});
globalThis.ResizeObserver=class {constructor(cb){this.cb=cb;}observe(){this.cb([{contentRect:{width:1180,height:820}}]);}disconnect(){}};globalThis.IS_REACT_ACT_ENVIRONMENT=true;
const {createRoot}=await import('react-dom/client');const modules=new URL('../../node_modules/',import.meta.url).pathname;
const built=await build({entryPoints:[new URL('../../src/FieldConnectionEntry.jsx',import.meta.url).pathname],bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'runtime',setup(b){b.onResolve({filter:/^(?:react(?:\/jsx-runtime)?|react-dom)$/},a=>({path:'file://'+modules+({react:'react/index.js','react/jsx-runtime':'react/jsx-runtime.js','react-dom':'react-dom/index.js'}[a.path]),external:true}));}}]});
const {FieldConnectionEntry}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));

function fakeSession(status='idle'){
  let s=Object.freeze({status,error:'',revision:0});const ls=new Set();
  return {getSnapshot:()=>s,subscribe(l){ls.add(l);return()=>ls.delete(l);},publish(n){s=Object.freeze({...s,...n});for(const l of [...ls])l();},
    pair:async()=>{throw Error('the entry never pairs through the old path');},leave:async()=>{s=Object.freeze({...s,status:'idle'});for(const l of [...ls])l();return {status:'left'};},invalidate(){}};
}
function fakeEntry(session,{key=false}={}){
  let hasKey=key;const calls={code:[],enroll:[],enter:0};const answers={code:[],enroll:[]};
  return {calls,answers,setKey:v=>{hasKey=v;},hasKey:()=>hasKey,
    async enterWithKey(){calls.enter++;return {kind:'retry'};},
    async code(c){calls.code.push(c);const a=answers.code.shift();return typeof a==='function'?a():a||{kind:'unknown'};},
    async enroll(c,choice,name){calls.enroll.push([c,choice,name]);const a=answers.enroll.shift();return typeof a==='function'?a():a||{kind:'unknown'};},
    async recoverEnded(){return false;}};
}
const workState=Object.freeze({status:'idle',error:'',plate:'0',view:null,workId:null});
const work={getController:()=>({getSnapshot:()=>workState,subscribe:()=>()=>{},create(){},refresh(){}})};
async function mount({session,entry,workConnection}){
  const box=document.createElement('div');document.body.append(box);const root=createRoot(box);
  await act(async()=>{root.render(React.createElement(FieldConnectionEntry,{connection:{mode:'real'},session,entry,workConnection,Demo:()=>null}));});
  const q=sel=>box.querySelector(sel);
  const click=async el=>{assert.ok(el,'exists');await act(async()=>{el.dispatchEvent(new MouseEvent('click',{bubbles:true}));});};
  const type=async(el,value)=>{assert.ok(el,'input exists');await act(async()=>{Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,value);el.dispatchEvent(new Event('input',{bubbles:true}));});};
  const submit=async form=>{assert.ok(form,'form exists');await act(async()=>{form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});};
  const settle=()=>act(async()=>{await new Promise(r=>setTimeout(r,0));});
  return {box,q,click,type,submit,settle,close:async()=>{await act(async()=>root.unmount());box.remove();}};
}
const visible=el=>!!el&&!el.closest('[hidden]');

test('a new device goes ⑤ → ⑥ → ⑦ → ⑧ → ⑨ through the real page, with the 6-digit code sent to the entry, never paired the old way',async()=>{
  const session=fakeSession(),entry=fakeEntry(session);const p=await mount({session,entry,workConnection:work});
  try{
    assert.ok(visible(p.q('[data-field-entry="unregistered"]')));
    assert.ok(!visible(p.q('#field-pairing-code')),'the keypad is not on ⑤');
    await p.click(p.q('[data-entry-to-code]'));
    assert.ok(visible(p.q('#field-pairing-code')));assert.ok(visible(p.q('[data-field-code-where="short"]')));
    entry.answers.code.push({kind:'choose',codeKind:'REGISTER'});
    await p.type(p.q('#field-pairing-code'),'123456');await p.submit(p.q('.c-field-pairing form'));await p.settle();
    assert.deepEqual(entry.calls.code,['123456']);
    assert.ok(visible(p.q('[data-field-entry="choose"]')));assert.ok(!visible(p.q('#field-pairing-code')));
    await p.click(p.q('[data-entry-choose="REGISTER"]'));
    assert.ok(visible(p.q('[data-field-entry="name"]')));
    assert.ok(p.q('[data-entry-name-submit]').disabled,'empty name cannot be sent');
    await p.click(p.q('[data-entry-name-chip="外場 DT3"]'));
    assert.equal(p.q('#field-entry-name').value,'外場 DT3');assert.ok(!p.q('[data-entry-name-submit]').disabled);
    entry.answers.enroll.push(()=>{session.publish({status:'paired'});return {kind:'joined',registered:'外場 DT3'};});
    await p.submit(p.q('.c-field-entry-name'));await p.settle();
    assert.deepEqual(entry.calls.enroll,[['123456','REGISTER','外場 DT3']]);
    assert.ok(visible(p.q('[data-field-entry="registered"]')),'⑨ over the work');
    assert.ok(p.q('[data-connection-menu]'),'the work is already there underneath');
    await p.click(p.q('[data-entry-next]'));
    assert.equal(p.q('[data-field-entry]'),null);
  }finally{await p.close();}
});

test('a refused code comes back to ⑥ with the reason, and 戻る on ⑦ returns to ⑥',async()=>{
  const session=fakeSession(),entry=fakeEntry(session);const p=await mount({session,entry,workConnection:work});
  try{
    await p.click(p.q('[data-entry-to-code]'));
    entry.answers.code.push({kind:'bad'});
    await p.type(p.q('#field-pairing-code'),'111111');await p.submit(p.q('.c-field-pairing form'));await p.settle();
    assert.ok(visible(p.q('#field-pairing-code')));
    assert.match(p.q('.c-field-pairing-error').textContent,/コードが受け付けられませんでした/);
    entry.answers.code.push({kind:'choose',codeKind:'REGISTER'});
    await p.type(p.q('#field-pairing-code'),'222222');await p.submit(p.q('.c-field-pairing form'));await p.settle();
    await p.click(p.q('[data-field-entry="choose"] .c-field-entry-back'));
    assert.ok(visible(p.q('#field-pairing-code')));
  }finally{await p.close();}
});

test('⑩ registering from the menu keeps the work mounted underneath and closes after ⑨',async()=>{
  const session=fakeSession('paired'),entry=fakeEntry(session);const p=await mount({session,entry,workConnection:work});
  try{
    const menu=p.q('[data-connection-menu]');assert.ok(menu);
    const workRoot=p.q('.c-field-connection-has-work');assert.ok(workRoot);
    await p.click(p.q('[data-entry-upgrade]'));
    const overlay=p.q('[data-entry-upgrade-overlay]');assert.ok(visible(overlay));
    assert.ok(overlay.querySelector('#field-pairing-code'),'⑥ on top');
    assert.equal(p.q('[data-connection-menu]'),menu,'the work page (and its menu) was not unmounted');
    entry.answers.code.push({kind:'choose',codeKind:'REGISTER'});
    await p.type(overlay.querySelector('#field-pairing-code'),'333333');await p.submit(overlay.querySelector('form'));await p.settle();
    await p.click(p.q('[data-entry-upgrade-overlay] [data-entry-choose="REGISTER"]'));
    await p.type(p.q('#field-entry-name'),'外場 予備');
    entry.answers.enroll.push(()=>{entry.setKey(true);return {kind:'joined',registered:'外場 予備'};});
    await p.submit(p.q('.c-field-entry-name'));await p.settle();
    assert.ok(visible(p.q('[data-entry-upgrade-overlay] [data-field-entry="registered"]')));
    await p.click(p.q('[data-entry-next]'));
    assert.equal(p.q('[data-entry-upgrade-overlay]'),null);
    assert.equal(p.q('[data-connection-menu]'),menu);
    assert.equal(p.q('[data-entry-upgrade]'),null,'registered now: the menu item is gone');
  }finally{await p.close();}
});

test('⑩ 作業に戻る closes the registration without touching the work',async()=>{
  const session=fakeSession('paired'),entry=fakeEntry(session);const p=await mount({session,entry,workConnection:work});
  try{
    await p.click(p.q('[data-entry-upgrade]'));
    const back=[...p.q('[data-entry-upgrade-overlay]').querySelectorAll('header button')].find(b=>b.textContent==='作業に戻る');
    await p.click(back);
    assert.equal(p.q('[data-entry-upgrade-overlay]'),null);
    assert.equal(entry.calls.code.length,0);
  }finally{await p.close();}
});

test('ending the connection by hand on a registered device shows ⑥ with one button to come back with the key',async()=>{
  const session=fakeSession('paired'),entry=fakeEntry(session,{key:true});const p=await mount({session,entry,workConnection:work});
  try{
    assert.equal(p.q('[data-entry-upgrade]'),null);
    await act(async()=>{session.publish({status:'leaving'});session.publish({status:'idle'});});
    assert.ok(visible(p.q('#field-pairing-code')));
    const again=p.q('[data-entry-reconnect]');assert.ok(visible(again));
    assert.equal(entry.calls.enter,0);
    await p.click(again);await p.settle();
    assert.equal(entry.calls.enter,1);
  }finally{await p.close();}
});

test('mid-work, a list that cannot reach the backend while Wi-Fi is up asks the entry whether the shift closed',async()=>{
  const session=fakeSession('paired'),entry=fakeEntry(session);let checks=0;entry.recoverEnded=async options=>{checks++;assert.deepEqual(options,{});return false;};
  const failed=Object.freeze({status:'error',complete:false,error:'unreachable',items:[]});
  const list={getSnapshot:()=>failed,subscribe:()=>()=>{},async loadFirst(){},async refresh(){return null;}};
  const p=await mount({session,entry,workConnection:{...work,getWorkListController:()=>list}});
  try{await p.settle();assert.equal(checks,1);assert.ok(p.q('[data-connection-menu]'),'still at work: nothing changed');}finally{await p.close();}
});
