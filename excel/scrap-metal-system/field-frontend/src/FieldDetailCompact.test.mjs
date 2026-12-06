import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {pathToFileURL,fileURLToPath} from 'node:url';import {fixture} from './compactDetailFixture.mjs';
const require=createRequire(new URL('../package.json',import.meta.url));const React=require('react'),{renderToStaticMarkup}=require('react-dom/server'),{build}=require('esbuild');
const src=new URL("./",import.meta.url);
const {catalog}=await import(new URL('catalog.mjs',src));const {applyDemoMassEntry,demoMassSnapshot}=await import(new URL('demoMassAllocation.mjs',src));
const built=await build({stdin:{contents:"export {FieldDetailCards} from './FieldDetailCards.jsx';export {LocaleProvider} from './Locale.jsx';",resolveDir:src.pathname,loader:'jsx'},bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},nodePaths:[fileURLToPath(new URL('../node_modules',import.meta.url))],plugins:[{name:'shared-react',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:pathToFileURL(require.resolve(a.path)).href,external:true}));}}]});
const {FieldDetailCards,LocaleProvider}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const render=(visit,locale='ja',props={})=>{const previous=globalThis.localStorage;globalThis.localStorage={getItem:()=>JSON.stringify({field:locale})};try{return renderToStaticMarkup(React.createElement(LocaleProvider,{role:'field'},React.createElement(FieldDetailCards,{visit,design:'fifth',openEdit(){},openDraft(){},discardDraft(){},removeItem(){},openMass(){},...props})));}finally{if(previous===undefined)delete globalThis.localStorage;else globalThis.localStorage=previous;}};
for(const locale of ['ja','zh','en','vi'])test(`15 mixed original rows remain ordered, untruncated and unchanged in ${locale}`,()=>{
 const visit=fixture(catalog),before=JSON.stringify(visit),html=render(visit,locale);
 assert.deepEqual([...html.matchAll(/data-display-reading-id="([^"]+)"/g)].map(x=>x[1]),Array.from({length:15},(_,i)=>`r${i+1}`));
 assert.equal((html.match(/data-missing="item"/g)||[]).length,1);assert.equal((html.match(/data-missing="weight"/g)||[]).length,1);
 assert.equal((html.match(/data-draft-id=/g)||[]).length,2);assert.equal(JSON.stringify(visit),before);assert.ok(html.includes('55'));
});
test('adjusted original reading exposes direct contextual gross and deduction targets in the same reading values',()=>{
 const html=render(fixture(catalog));const row=html.split('data-display-reading-id="r3"')[1].split('</li>')[0];
 assert.match(row,/class="b-fifth-gross" aria-label="鉄ガス切材 1 回 実称を修正"/);
 assert.match(row,/class="b-fifth-deduct" aria-label="鉄ガス切材 1 回 控除を変更"/);
 assert.ok(row.includes('12.0')&&row.includes('0.5')&&row.includes('11.5'));
 assert.ok(!row.includes('b-fifth-reading-actions'));
});
test('whole-product deletion remains one explicit group action rather than two single-reading deletions',()=>{
 const html=render(fixture(catalog));assert.equal((html.match(/aria-label="鉄くず: この品目の全計量を削除 \(2\)"/g)||[]).length,1);
 assert.match(html,/aria-label="鉄くず: この品目の全計量を削除 \(2\)"/);
 const second=html.split('data-display-reading-id="r2"')[1].split('</li>')[0];assert.ok(!second.includes('data-remove-scope'));
});
test('ledger-bound mass keeps original amount and does not gain an unlocked raw or deduction edit',()=>{
 let visit={id:'ledger-visit',items:[{name:'銅A',weights:[10],readingIds:['source']}],fieldReadingSources:[{id:'source',name:'銅A',weight:'10',deduction:''}]};
 visit=applyDemoMassEntry(visit,{sourceReadingId:'source',entryId:'dust',eventId:'dust-event',kind:'garbage',amountRaw:'0.5',targetReadingId:null,targetName:null,expectedSnapshot:demoMassSnapshot(visit)});
 const before=JSON.stringify(visit),html=render(visit);assert.equal(JSON.stringify(visit),before);assert.ok(html.includes('10.0')&&html.includes('0.5')&&html.includes('9.5'));
 assert.ok(!html.includes('class="b-fifth-gross" aria-label'));assert.ok(!html.includes('class="b-fifth-deduct" aria-label'));assert.ok(html.includes('b-fifth-more'));
});
test('readonly keeps all original rows and amounts without completion or destructive actions',()=>{
 const html=render(fixture(catalog),'en',{readOnly:true});assert.equal((html.match(/data-display-reading-id=/g)||[]).length,15);assert.ok(!html.includes('data-remove-scope'));assert.ok(!html.includes('data-missing='));assert.ok(html.includes('55'));
});

test('normal 15 different catalog products expose 15 physical rows and retain every original amount',()=>{const visit=fixture(catalog,'normal'),before=JSON.stringify(visit),html=render(visit);assert.equal(new Set(visit.items.map(x=>x.name)).size,15);assert.equal((html.match(/data-recorded-name=/g)||[]).length,15);assert.ok(!html.includes('data-draft-id'));assert.equal(JSON.stringify(visit),before);});
