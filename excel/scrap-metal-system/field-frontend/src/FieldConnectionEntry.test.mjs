import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { build } from 'esbuild';
import {readFileSync} from 'node:fs';
const runtime=new URL('../node_modules/',import.meta.url).pathname;
const result=await build({entryPoints:[new URL('./FieldConnectionEntry.jsx',import.meta.url).pathname],bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'existing-react',setup(b){b.onResolve({filter:/^\.\/FieldPairing\.jsx$/},()=>({path:new URL('./FieldPairing.jsx',import.meta.url).pathname}));b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},args=>({path:'file://'+runtime+(args.path==='react'?'react/index.js':'react/jsx-runtime.js'),external:true}));}}]});
const {FieldConnectionEntry}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const labels={ja:['本機の模擬デモ','いまは作業を始められません。','準備中です。'],zh:['本机模拟演示','现在还不能开始作业。','准备中。'],en:['Local simulated demo','Work can’t be started right now.','Getting ready.'],vi:['Bản mô phỏng trên máy','Hiện chưa thể bắt đầu công việc.','Đang chuẩn bị.']};
const Demo=()=>React.createElement('p',null,'DEMO-WORK-ONLY');
const html=(props)=>renderToStaticMarkup(React.createElement(FieldConnectionEntry,{Demo,...props}));
test('unconfigured entry preserves demo with explicit four-language distinction',()=>{
 for(const [locale,text] of Object.entries(labels)){
  const rendered=html({connection:{mode:'demo'},initialLocale:locale});
  assert.ok(rendered.includes(text[0]));assert.ok(rendered.includes('DEMO-WORK-ONLY'));
  assert.ok(!rendered.includes('field-pairing-code'));
 }
});
test('real pairing reuses v2 form with no standing banner, never renders demo or sends requests during render',()=>{
 let calls=0;
 const snapshot=Object.freeze({status:'idle',error:'',revision:7});
 const session={pair(){calls++;},leave(){calls++;},subscribe(){return ()=>{};},getSnapshot(){return snapshot;},credential:'DO-NOT-RENDER'};
 for(const [locale,text] of Object.entries(labels)){
  const rendered=html({connection:{mode:'real'},session,initialLocale:locale});
  assert.ok(!rendered.includes(text[1]),`${locale}: no standing "not connected yet" banner on the idle pairing page`);assert.ok(rendered.includes('field-pairing-code'));
  assert.ok(!rendered.includes('DEMO-WORK-ONLY'));assert.ok(!rendered.includes('DO-NOT-RENDER'));
 }
 assert.equal(calls,0);
});
test('configured but unavailable binding fails closed with no connect form or demo',()=>{
 for(const connection of [{mode:'unavailable'},{mode:'real'}, {mode:'real',ports:{}}]){
  const rendered=html({connection,initialLocale:'en'});
  assert.ok(rendered.includes(labels.en[2]));assert.ok(!rendered.includes('DEMO-WORK-ONLY'));
  assert.ok(!rendered.includes('field-pairing-code'));
 }
});

test('a verified paired public snapshot announces work still unavailable without exposing session details',()=>{
 const snapshot=Object.freeze({status:'paired',error:'',revision:0});
 const session={pair(){throw Error('not during render');},leave(){throw Error('not during render');},subscribe(){return ()=>{};},getSnapshot(){return snapshot;}};
 const rendered=html({connection:{mode:'real'},session,initialLocale:'en'});
 assert.ok(rendered.includes('Connected. Work can’t be started right now.'));
 assert.ok(!rendered.includes('DEMO-WORK-ONLY'));
});

const recoveryCopy={ja:['前の接続が切れました','もう一度接続を終了'],zh:['之前的连接已经断开','再次结束连接'],en:['The earlier connection has ended','End the connection again'],vi:['Kết nối trước đã bị ngắt','Kết thúc kết nối lần nữa']};
test('known qualification failure and unknown leave show explicit exit recovery in four languages without confirmed pairing',()=>{
 for(const [locale,text] of Object.entries(recoveryCopy))for(const error of ['FIELD_QUALIFICATION_FAILED','FIELD_LEAVE_FAILED']){
  const snapshot=Object.freeze({status:'error',error,revision:0});
  const session={pair(){throw Error('no auto pair');},leave(){throw Error('no auto exit');},subscribe(){return ()=>{};},getSnapshot(){return snapshot;}};
  const rendered=html({connection:{mode:'real'},session,initialLocale:locale});
  assert.ok(rendered.includes(error==='FIELD_QUALIFICATION_FAILED'?text[0]:text[1]));
  assert.ok(rendered.includes('data-session-recovery="true"'));
  assert.ok(!rendered.includes('Pairing confirmed.'));
  assert.ok(rendered.includes('class="c-field-pairing" hidden=""'));
 }
});
test('leaving snapshot disables explicit exit and does not announce confirmed pairing',()=>{
 const snapshot=Object.freeze({status:'leaving',error:'',revision:0});
 const session={pair(){},leave(){},subscribe(){return ()=>{};},getSnapshot(){return snapshot;}};
 const rendered=html({connection:{mode:'real'},session,initialLocale:'en'});
 assert.ok(rendered.includes('Ending the connection…'));
 assert.ok(rendered.includes('disabled=""'));
 assert.ok(!rendered.includes('Pairing confirmed.'));
});

test('demo marker does not offer an independent business-language selector',()=>{
 const rendered=html({connection:{mode:'demo'},initialLocale:'en'});
 assert.ok(rendered.includes('Local simulated demo'));
 assert.ok(!rendered.includes('<select'));
});

test('leaving or qualification failure cannot mount retained work capability',()=>{
 for(const state of [{status:'leaving',error:'',revision:0},{status:'error',error:'FIELD_QUALIFICATION_FAILED',revision:0}]){
  const session={pair(){},leave(){},subscribe(){return ()=>{};},getSnapshot(){return state;}};
  const rendered=html({connection:{mode:'real'},session,workConnection:{getController(){throw Error('must not read inactive work');}},initialLocale:'en'});
  assert.ok(!rendered.includes('field-work-plate'));
 }
});

test('inactive or failed qualification never retrieves a retained catalog capability',()=>{
 for(const state of [{status:'leaving',error:'',revision:0},{status:'error',error:'FIELD_QUALIFICATION_FAILED',revision:0}]){
  const session={pair(){},leave(){},subscribe:()=>()=>{},getSnapshot:()=>state};
  const rendered=html({connection:{mode:'real'},session,workConnection:{getController(){throw Error('inactive work');},getCatalogController(){throw Error('inactive catalog');}},initialLocale:'en'});
  assert.ok(!rendered.includes('c-field-catalog-panel'));
 }
});

function readingEntryFixture(status='ready',pendingCount=0) {
 const sessionState=Object.freeze({status:'paired',error:'',revision:0});let calls=0;
 const session={pair(){calls++;},leave(){calls++;},subscribe:()=>()=>{},getSnapshot:()=>sessionState};
 const workState=Object.freeze({status:'ready',error:'',plate:'0',workId:'work-A',view:{workId:'work-A',
  kernel:{result:{state:{lifecycle:'open',lines:{}},summary:{callNumber:1,lifecycle:'open',plate:{number:'0',region:null,class:null,kana:null}}}},
  fieldState:{fieldPart:{status:'weighing'}},readingSources:[]}});
 const controller={getSnapshot:()=>workState,subscribe:()=>()=>{},create(){calls++;},refresh(){calls++;},newWork(){calls++;}};
 const readingState=Object.freeze({status,error:'',draft:{itemId:'9007199254740993',unitCode:'kg',weight:'1000.',deductionWeight:''},lineId:'line-A',readingId:'reading-A',pendingCount,canRecord:status==='ready',canEdit:status==='ready'||status==='unknown'});
 const reading={getSnapshot:()=>readingState,subscribe:()=>()=>{},hasPending:()=>pendingCount>0,setInput(){calls++;},queryPending(){calls++;},refresh(){calls++;},completeReading(){calls++;}};
 const catalogState=Object.freeze({status:'ready',items:[{productId:'1',name:'アルミ',unitCode:'kg',category:null,categoryId:null,defaultWeightDeductionRaw:null}],complete:true,error:''});
 const catalog={getSnapshot:()=>catalogState,subscribe:()=>()=>{},loadFirst(){calls++;},loadMore(){calls++;}};
 return {props:{connection:{mode:'real'},session,initialLocale:'en',workConnection:{getController:()=>controller,getCatalogController:()=>catalog,
  getReadingController:()=>reading,subscribeReadings:()=>()=>{},startReading(){calls++;},selectReadingProduct(){calls++;}}},calls:()=>calls};
}
test('a paired page opens on the car home; the list is read by effects only, never while rendering',()=>{
 const h=readingEntryFixture('unknown',1),listState=Object.freeze({status:'idle',items:[],complete:false,error:null});
 const list={getSnapshot:()=>listState,subscribe:()=>()=>{},loadFirst(){throw Error('no render read');},loadMore(){throw Error('no render read');}};
 h.props.workConnection.getWorkListController=()=>list;
 const rendered=html(h.props);assert.ok(rendered.includes('data-field-home="true"'));assert.ok(rendered.includes('data-home-t4'));
 assert.ok(!rendered.includes('c-field-work-list-panel'));assert.ok(!rendered.includes('Read work list'));assert.ok(!rendered.includes('Select work'));assert.equal(h.calls(),0);
});
test('the home is told to refuse opening another work only while a request is in flight or its outcome unknown (an idle unrecorded draft waits on its bubble)',()=>{
 const id='00000000-0000-4000-8000-000000000001';
 for(const [rawStatus,parentStatus,disabled] of [['unknown','ready',true],['ready','ready',false],['recorded','loading',true],['recorded','create-unknown',true],['recorded','ready',false]]){
  const h=readingEntryFixture(rawStatus,rawStatus==='unknown'?1:0),parent=h.props.workConnection.getController(),old=parent.getSnapshot();
  parent.getSnapshot=()=>({...old,status:parentStatus});parent.openWork=()=>assert.fail('no render open');
  const listState=Object.freeze({status:'ready',complete:true,error:null,items:[{workId:id,callDate:'2026-10-03',callNumber:1,plate:{number:'0',region:null,class:null,kana:null},vehicleHint:null,lifecycle:'open',epoch:2,seq:20}]});
  h.props.workConnection.getWorkListController=()=>({getSnapshot:()=>listState,subscribe:()=>()=>{}});
  const rendered=html(h.props);
  // create-unknown is forced onto the old create screen (its query / abandon controls live there), not the home.
  if(parentStatus==='create-unknown'){assert.ok(!rendered.includes('data-field-home'));continue;}
  assert.ok(rendered.includes('data-field-home="true"'));assert.equal(rendered.includes('data-open-disabled="true"'),disabled);
  assert.equal(h.calls(),0);
 }
});
test('configured multi-draft entry offers another reading while retaining the current unfinished draft',()=>{
 const h=readingEntryFixture(),child=h.props.workConnection.getReadingController(),rows=Object.freeze([{controller:child,state:child.getSnapshot(),number:1}]);
 h.props.workConnection.getReadingDrafts=()=>rows;h.props.workConnection.startAdditionalReading=()=>assert.fail('no render write');h.props.workConnection.selectReading=()=>assert.fail('no render selection');
 const rendered=html(h.props);assert.ok(rendered.includes('data-t4-detail="true"'));
 assert.match(rendered,/data-reading-id="reading-A"/);assert.match(rendered,/>1000\.<span class="t4-u">/);
 assert.ok(!rendered.includes('live-new'),'the entry table has no new-visit button');assert.equal(h.calls(),0);
});
test('any retained pending or unfinished draft disables navigation and new-work guards even when current is recorded',()=>{
 for(const busy of [true,false]){
  const h=readingEntryFixture('recorded'),current=h.props.workConnection.getReadingController(),other={getSnapshot:()=>({status:'unknown',lineId:'line-B',readingId:'reading-B',draft:{itemId:'',weight:'12.',unitCode:'',deductionWeight:'2'}}),hasPending:()=>busy};
  const rows=Object.freeze([{controller:other,state:other.getSnapshot(),number:1},{controller:current,state:current.getSnapshot(),number:2}]);
  h.props.workConnection.getReadingDrafts=()=>rows;h.props.workConnection.startAdditionalReading=()=>assert.fail('no render append');h.props.workConnection.selectReading=()=>assert.fail('no render selection');
  const rendered=html(h.props);assert.ok(!rendered.includes('live-new'));
  assert.match(rendered,/data-reading-id="reading-B"/);assert.match(rendered,/>12\.<span class="t4-u">/);
  const otherButton=rendered.match(/<td\b[^>]*aria-label="Reading 1[^>]*>/)?.[0];
  assert.ok(otherButton);assert.equal(/\saria-disabled="true"/.test(otherButton),busy);
 }
});

const retryRestoreCopy={ja:'結果を確認',zh:'确认结果',en:'Check result',vi:'Kiểm tra kết quả'};
test('a durable page that could not confirm its qualification offers a retry (the lock may simply not be released yet); a non-durable page does not',()=>{
 const snapshot=Object.freeze({status:'error',error:'FIELD_QUALIFICATION_FAILED',revision:0});
 const session={pair(){throw Error('no auto pair');},leave(){throw Error('no auto exit');},restore(){throw Error('not during render');},subscribe(){return ()=>{};},getSnapshot(){return snapshot;}};
 for(const [locale,label] of Object.entries(retryRestoreCopy)){
  const durable=html({connection:{mode:'real'},session,workConnection:{isDurable:()=>true,getController:()=>null},initialLocale:locale});
  assert.ok(durable.includes(label),locale);assert.ok(durable.includes('data-retry-restore="true"'));
  const plain=html({connection:{mode:'real'},session,workConnection:{isDurable:()=>false,getController:()=>null},initialLocale:locale});
  assert.ok(!plain.includes('data-retry-restore'));
 }
});

const unknownPairingCopy={ja:'送ったコードが届いたか',zh:'发出的连接码是否送达',en:'whether the code you sent arrived',vi:'Chưa xác nhận mã đã gửi'};
test('an unknown pairing is shown with a one-tap-then-confirm abandon in four languages and hides the pairing form',()=>{
 const snapshot=Object.freeze({status:'error',error:'FIELD_PAIRING_UNKNOWN',revision:0});
 const session={pair(){throw Error('no auto pair');},leave(){throw Error('no auto exit');},abandonPairing(){throw Error('not during render');},subscribe(){return ()=>{};},getSnapshot(){return snapshot;}};
 for(const [locale,label] of Object.entries(unknownPairingCopy)){
  const rendered=html({connection:{mode:'real'},session,initialLocale:locale});
  assert.ok(rendered.includes(label),locale);
  assert.ok(rendered.includes('data-pairing-unknown="true"'));assert.ok(!rendered.includes('name="confirmedBy"'),'no name to type');
  assert.ok(rendered.includes('data-abandon-arm="true"'));assert.ok(!rendered.includes('data-abandon-pairing="true"'),'the confirm only appears after the first tap');
  assert.ok(rendered.includes('class="c-field-pairing" hidden=""'));
  assert.ok(!rendered.includes('data-retry-restore'));
 }
});

test('a paired work shows no standing explanation; language and ending the connection live in a menu',()=>{
 const snapshot=Object.freeze({status:'paired',error:'',revision:0});
 const session={pair(){},leave(){},subscribe(){return ()=>{};},getSnapshot(){return snapshot;}};
 const workState=Object.freeze({status:'idle',error:'',plate:'0',view:null,workId:null});
 const controller={getSnapshot:()=>workState,subscribe:()=>()=>{},create(){},refresh(){}};
 const rendered=html({connection:{mode:'real'},session,workConnection:{getController:()=>controller},initialLocale:'ja'});
 assert.ok(!rendered.includes('品目・小秤の原入力を送信します'),'the standing banner is gone');
 assert.ok(!rendered.includes('class="c-field-connection-note"'));
 assert.ok(rendered.includes('data-connection-menu="true"'));assert.ok(rendered.includes('この接続を終了'));
 assert.ok(!rendered.includes('この資格から退出'),'the old name of the same action is gone');
 assert.ok(!rendered.includes('c-field-connection-session-card'),'the big session card is not on the page any more');
});
