import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {pathToFileURL,fileURLToPath} from 'node:url';

const side=process.env.SOURCE_SIDE || (process.env.CANDIDATE==='0'?'baseline':'candidate');
const src=new URL("./",import.meta.url);
const records=await import(new URL('visitRecords.mjs',src));
const {correctVisitReading}=await import(new URL('correctReading.mjs',src));
const require=createRequire(import.meta.url);
const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{build}=require('esbuild');
const result=await build({stdin:{contents:"export {FieldDetailCards} from './FieldDetailCards.jsx'; export {LocaleProvider} from './Locale.jsx';",resolveDir:src.pathname,loader:'jsx'},bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},nodePaths:[fileURLToPath(new URL('../node_modules',import.meta.url))],plugins:[{name:'shared-react',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:pathToFileURL(require.resolve(a.path)).href,external:true}));}}]});
const {FieldDetailCards,LocaleProvider}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].text).toString('base64'));
const render=(visit,props={})=>renderToStaticMarkup(React.createElement(FieldDetailCards,{visit,design:'fifth',openDraft(){},openEdit(){},removeItem(){},discardDraft(){},...props}));
const ids=html=>[...html.matchAll(html.includes('data-display-reading-id=')?/data-display-reading-id="([^"]+)"/g:/data-(?:reading|draft)-id="([^"]+)"/g)].map(x=>x[1]);
const numbers=html=>[...html.matchAll(/aria-label="明細">(\d+)</g)].map(x=>Number(x[1]));
const put=(v,id,name,weight='',deduction='')=>records.putVisitDraftReading(v,id,{name,weight,deduction},'test');
const finish=(v,id,weight)=>records.finishVisitDraftReading(put(v,id,v.fieldDraftReadings.find(x=>x.id===id).name,weight),id,'test');
const start=()=>put(put(put({id:'visit-original',items:[]},'r-first','鉄くず'),'r-second','鉄くず'),'r-third','H鋼');
const expected=['r-first','r-second','r-third'];

test('second and third completion never move the original first row or its number',()=>{
 let v=start();assert.deepEqual(ids(render(v)),expected);assert.deepEqual(numbers(render(v)),[1,2,3]);
 v=finish(v,'r-second','12');assert.deepEqual(ids(render(v)),expected);assert.deepEqual(numbers(render(v)),[1,2,3]);
 v=finish(v,'r-third','8');assert.deepEqual(ids(render(v)),expected);assert.deepEqual(numbers(render(v)),[1,2,3]);
 v=finish(v,'r-first','55');const html=render(v);
 assert.deepEqual(ids(html),expected);assert.deepEqual(numbers(html),[1,2,3]);
 assert.equal((html.match(/data-recorded-name=/g)||[]).length,3);
 assert.equal(v.items.flatMap(x=>x.weights).reduce((a,b)=>a+b,0),75);
});
test('weight-first drafts keep their order when names are supplied in reverse',()=>{
 let v={id:'weight-first',items:[]};for(let i=1;i<=3;i++)v=put(v,`w${i}`,'',String(i));
 for(let i=3;i>=1;i--){v=records.finishVisitDraftReading(put(v,`w${i}`,i===2?'H鋼':'鉄くず',String(i)),`w${i}`,'test');assert.deepEqual(ids(render(v)),['w1','w2','w3']);}
});
test('rename and original-index edits keep identities, display numbers, gross and deduction',()=>{
 let v=start();v=finish(v,'r-second','12');v=finish(v,'r-third','8');v=finish(v,'r-first','55');
 const row=v.items.find(x=>x.name==='鉄くず'),index=row.readingIds.indexOf('r-first');
 assert.equal(index,1);
 v=correctVisitReading(v,{sourceName:row.name,index,expectedItems:JSON.stringify(v.items),name:'銅A',weight:'55',deduction:'2'},'test','fixed');
 assert.deepEqual(ids(render(v)),expected);assert.deepEqual(numbers(render(v)),[1,2,3]);
 const copper=v.items.find(x=>x.name==='銅A');assert.deepEqual(copper.weights,[55]);assert.deepEqual(copper.deductions,[2]);
 assert.deepEqual(records.deductionAmounts(copper,0),{gross:55,deduction:2,net:53});
});
test('JSON restore and handoff preserve the stable per-reading display',()=>{
 let v=finish(start(),'r-second','12');v=JSON.parse(JSON.stringify({...v,status:'内場待ち',hasBeenSubmitted:true}));
 assert.deepEqual(ids(render(v,{readOnly:true})),expected);assert.deepEqual(numbers(render(v)),[1,2,3]);
 assert.ok(!render(v,{readOnly:true}).includes('data-remove-scope='));
});
test('duplicate product readings are visible and deletion remains explicit whole-product scope',()=>{
 let v=start();v=finish(v,'r-second','12');v=finish(v,'r-third','8');v=finish(v,'r-first','55');
 const html=render(v);assert.equal((html.match(/data-recorded-name="鉄くず"/g)||[]).length,2);
 assert.match(html,/aria-label="鉄くず: この品目の全計量を削除 \(2\)"/);
 assert.equal((html.match(/data-remove-scope="product"/g)||[]).length,2);
 assert.ok(!html.includes('b-fifth-group'));
});

if(side!=='baseline') {
 const {projectFieldReadings,withFieldReadingOrder}=await import(new URL('fieldReadingOrder.mjs',src));
 test('projection edit references use the actual current row and original reading index',()=>{
  let v=finish(finish(finish(start(),'r-second','12'),'r-third','8'),'r-first','55');
  for(const entry of projectFieldReadings(v))assert.equal(entry.row.readingIds[entry.index],entry.id);
  assert.deepEqual(projectFieldReadings(v).map(x=>x.index),[1,0,0]);
 });
 test('discard preserves remaining numbers and never reuses the deleted draft number',()=>{
  let v=start();v=records.discardVisitDraftReading(v,'r-second',JSON.stringify(v.fieldDraftReadings),'test');
  v=put(v,'r-fourth','銅A');assert.deepEqual(projectFieldReadings(v).map(x=>[x.id,x.ordinal]),[['r-first',1],['r-third',3],['r-fourth',4]]);
 });
 test('legacy readings retain null identities and unchanged numeric arrays',()=>{
  const v={id:'old',items:[{name:'鉄くず',weights:[1,2],deductions:[.1,0],readingIds:['real',null]}]};
  const original=JSON.stringify(v),projection=projectFieldReadings(v);
  assert.equal(JSON.stringify(v),original);assert.equal(projection[1].id,null);assert.equal(projection[1].row,v.items[0]);
  assert.deepEqual(withFieldReadingOrder(v).fieldReadingOrder,['real']);
  assert.equal((render(v).match(/data-reading-id=/g)||[]).length,1);
 });
 test('first migration of an existing draft list preserves its order before filling second',()=>{
  const raw={id:'old-drafts',items:[],fieldDraftReadings:[{id:'a',name:'鉄くず',weight:'',deduction:''},{id:'b',name:'H鋼',weight:'',deduction:''}]};
  const v=records.finishVisitDraftReading(put(raw,'b','H鋼','3'),'b','test');assert.deepEqual(ids(render(v)),['a','b']);
 });
 test('ambiguous duplicate identities fail explicitly instead of pointing edits at the wrong reading',()=>{
  assert.throws(()=>projectFieldReadings({items:[{name:'鉄くず',weights:[1,2],readingIds:['same','same']}]}),/識別が重複/);
 });
 test('15 and 20 alternating product drafts keep original order after arbitrary completion',()=>{
  for(const n of [15,20]){
   let v={id:`long-${n}`,items:[]};const expected=Array.from({length:n},(_,i)=>`long${i}`);
   for(let i=0;i<n;i++)v=put(v,expected[i],i%2?'H鋼':'鉄くず');
   for(let i=n-1;i>=0;i--){v=finish(v,expected[i],String(i+1));assert.deepEqual(projectFieldReadings(v).map(x=>x.id),expected);}
   assert.equal((render(v).match(/data-recorded-name=/g)||[]).length,n);
   assert.equal(v.items.flatMap(x=>x.weights).reduce((a,b)=>a+b,0),n*(n+1)/2);
  }
 });
}

if(side!=='baseline') {
 const {projectFieldReadings}=await import(new URL('fieldReadingOrder.mjs',src));
 const legacy=()=>({id:'VISIT-001',items:[{name:'アルミサッシ',weights:[12.5,13]},{name:'モーターA',weights:[18]}]});
 test('VISIT-001 old three unidentified readings stay ahead of a new 55kg draft and its completion',()=>{
  let v=put(legacy(),'new55','','55');
  const check=()=>{const entries=projectFieldReadings(v);assert.deepEqual(entries.map(x=>x.ordinal),[1,2,3,4]);assert.deepEqual(entries.map(x=>x.id),[null,null,null,'new55']);assert.deepEqual(entries.slice(0,3).map(x=>x.row.weights[x.index]),[12.5,13,18]);};
  check();v=JSON.parse(JSON.stringify(v));check();
  v=records.finishVisitDraftReading(put(v,'new55','アルミサッシ','55'),'new55','test');check();
  assert.equal(v.items.flatMap(x=>x.weights).reduce((a,b)=>a+b,0),98.5);
 });
 test('legacy baseline survives new draft removal and does not reuse its number',()=>{
  let v=put(legacy(),'new55','','55');v=records.discardVisitDraftReading(v,'new55',JSON.stringify(v.fieldDraftReadings),'test');v=put(v,'new56','','56');
  assert.deepEqual(projectFieldReadings(v).map(x=>[x.id,x.ordinal]),[[null,1],[null,2],[null,3],['new56',5]]);
 });
 test('existing identified and unidentified readings retain their observed order before new drafts',()=>{
  const v=put({id:'mixed-legacy',items:[{name:'鉄くず',weights:[1,2],readingIds:['existing',null]}]},'next','','3');
  assert.deepEqual(projectFieldReadings(v).map(x=>[x.id,x.ordinal]),[['existing',1],[null,2],['next',3]]);
 });
 test('whole-product deletion scope is explicit in all four rendered languages',()=>{
  const labels={ja:'この品目の全計量を削除',zh:'删除本品目的全部称重记录',en:'Delete all readings for this item',vi:'Xóa tất cả lần cân của mặt hàng này'};
  const v=finish(finish(finish(start(),'r-second','12'),'r-third','8'),'r-first','55');
  const previous=globalThis.localStorage;
  try {for(const locale of Object.keys(labels)){
   globalThis.localStorage={getItem:()=>JSON.stringify({field:locale})};
   const html=renderToStaticMarkup(React.createElement(LocaleProvider,{role:'field'},React.createElement(FieldDetailCards,{visit:v,design:'fifth',openDraft(){},openEdit(){},removeItem(){},discardDraft(){}})));
   assert.ok(html.includes(labels[locale]),locale+' lacks the full-scope visible label');
   assert.match(html,new RegExp('aria-label="[^"<>]*'+labels[locale]+'[^"<>]*2'));
   assert.equal((html.match(/data-remove-scope="product"/g)||[]).length,2);
  }}finally {if(previous===undefined)delete globalThis.localStorage;else globalThis.localStorage=previous;}
 });
}

