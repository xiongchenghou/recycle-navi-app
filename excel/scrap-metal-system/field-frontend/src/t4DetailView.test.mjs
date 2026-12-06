import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
const runtime=new URL('../node_modules/',import.meta.url).pathname;
const source=process.env.T4_BASE_SOURCE||new URL('./FieldLiveCompact.jsx',import.meta.url).pathname;
const built=await build({stdin:{contents:await readFile(source,'utf8'),resolveDir:new URL('./',import.meta.url).pathname,sourcefile:'FieldLiveCompact.jsx',loader:'jsx'},bundle:true,write:false,format:'esm',jsx:'automatic',loader:{'.css':'empty'},plugins:[{name:'react-runtime',setup(b){b.onResolve({filter:/^react(?:\/jsx-runtime)?$/},a=>({path:'file://'+runtime+(a.path==='react'?'react/index.js':'react/jsx-runtime.js'),external:true}));}}]});
const {FieldLiveCompact}=await import('data:text/javascript;base64,'+Buffer.from(built.outputFiles[0].text).toString('base64'));
const scope={workId:'work-A',lineId:'line-A',readingId:'read-A'};
const reading={status:'ready',lineId:scope.lineId,readingId:scope.readingId,canEdit:true,canRecord:false,draft:{itemId:'',unitCode:'kg',weight:'12.5',deductionWeight:'2.5'}};
const props={layout:'t4',page:'detail',locale:'en',identity:{workId:'work-A',plate:{number:'1234'}},notice:{kind:'ready',tone:'neutral'},reading,rows:[],catalog:{status:'ready',items:[],complete:true},capabilities:{input:true,deduction:true,record:true,sendOffice:true},actions:{home(){},sendToOffice(){},beginWeightOnly(){},navigate(){}}};
const html=p=>renderToStaticMarkup(React.createElement(FieldLiveCompact,{...props,...p}));
test('T4 details starts with seven rows and no automatic numeric or item popup',()=>{
 const h=html({});assert.ok(h.includes('data-t4-detail="true"'));
 assert.equal((h.match(/data-empty-row="true"/g)||[]).length,7);
 assert.equal((h.match(/data-next-empty="true"/g)||[]).length,1);
 assert.ok(!h.includes('data-floating-keypad="true"'));assert.ok(!h.includes('c-keypad'));assert.ok(!h.includes('aria-modal="true"'));
});
test('T4 shows separate gross and deduction with exact net while editing deduction',()=>{
 const row={scope,key:'a',ordinal:1,productId:'p',name:'Iron',recorded:false,raw:{...reading.draft,itemId:'p'}};
 const h=html({reading:{...reading,draft:row.raw},rows:[row],inputTarget:'deductionWeight',rowCapabilities:{a:{select:true}}});
 assert.match(h,/<td data-et-weight="true"[^>]*>12\.5<span class="t4-u">kg<\/span><\/td>/);
 assert.match(h,/<td data-et-deduction="true"[^>]*>2\.5<span class="t4-u">kg<\/span><\/td>/);
 assert.match(h,/data-et-net="true"[^>]*>10\.0<span class="t4-u">kg<\/span>/);
});
test('missing product keeps send available for guidance without opening catalog; recorded known source stays readonly',()=>{
 const row={scope,key:'a',ordinal:1,productId:null,name:null,recorded:false,raw:reading.draft};
 const h=html({rows:[row],rowCapabilities:{a:{select:true}}});
 assert.match(h,/<td data-et-name="true"[^>]*data-missing="true"/);
 assert.ok(!/data-send-office="true"[^>]*disabled/.test(h),'send tap must show missing-field guidance');
 assert.ok(!h.includes('aria-modal="true"'));
 const recorded={...row,productId:'p',name:'Iron',recorded:true,original:{gross:'12.5',deduction:'2.5',unit:'kg'},net:{value:'10.0',unit:'kg'}};
 const readonly=html({rows:[recorded],reading:{...reading,status:'recorded',canEdit:false},capabilities:{input:false,deduction:false,sendOffice:false}});
 assert.match(readonly,/<td data-et-weight="true"[^>]*aria-disabled="true"/);
 assert.match(readonly,/data-et-net="true"[^>]*>10\.0<span class="t4-u">kg<\/span>/);
});
test('completed local draft can prepare send through the original controller before the explicit send dialog',()=>{
 const row={scope,key:'a',ordinal:1,productId:'p',name:'Iron',recorded:false,raw:{...reading.draft,itemId:'p'}};
 const h=html({rows:[row],reading:{...reading,draft:row.raw},capabilities:{input:true,deduction:true,record:true,sendOffice:false,prepareSend:true},actions:{...props.actions,prepareSend(){}}});
 assert.ok(!/data-send-office="true"[^>]*disabled/.test(h),'unrecorded complete draft has a prepare gate rather than a send gate');
 assert.ok(!h.includes('data-send-dialog='),'no send dialog without a human tap');
});
test('T4 net total (bottom right, v19) includes the current unrecorded kg net instead of waiting for record',()=>{
 const row={scope,key:'a',ordinal:1,productId:'p',name:'Iron',recorded:false,raw:{...reading.draft,itemId:'p',weight:'12',deductionWeight:'2'}};
 const h=html({rows:[row],reading:{...reading,draft:row.raw}});
 const total=h.match(/<div class="t4-ftot">[\s\S]*?<\/div>/)?.[0];
 assert.match(total,/<span id="t4-total" data-live-totals="table">10\.0<\/span><i>kg<\/i>/);
 assert.ok(h.indexOf('class="t4-ftot"')<h.indexOf('data-send-office="true"'),'the total sits left of 送信');
});
test('sent empty-row weight remains tappable for guidance even without weight-first capability',()=>{
 const h=html({sent:true,capabilities:{beginWeightOnly:false},actions:{...props.actions,beginWeightOnly:undefined}});
 assert.ok(!/data-add-weight="true"[^>]*disabled/.test(h),'the sent guard must present guidance instead of a disabled weight cell');
});
test('🔴 通信が切れたら外場は手を止め、その車は内場へ（大王 10-19）: 全部灰色・送信も・文言は 4 言語',()=>{
 const row={scope,key:'a',ordinal:1,productId:'p',name:'Iron',recorded:true,original:{gross:'12.5',deduction:'2.5',unit:'kg'},net:{value:'10.0',unit:'kg'},raw:{...reading.draft,itemId:'p'}};
 const live={rows:[row],rowCapabilities:{a:{correct:true,remove:true,select:true}},capabilities:{input:true,deduction:true,record:true,sendOffice:true,fullMeasurement:true,tare:true,dustRate:true},
  actions:{...props.actions,openPlate(){},removeReading(){}},hasSendable:true};
 const on=html({...live,locale:'ja'}),off=html({...live,locale:'ja',offline:true});
 // 対照: つながっていれば押せる
 assert.ok(!/<td data-et-weight="true"[^>]*aria-disabled="true"/.test(on));
 assert.ok(!/data-send-office="true"[^>]*disabled/.test(on));
 assert.ok(on.includes('data-row-remove'));
 assert.ok(on.includes('data-can-input="true"'));
 assert.ok(off.includes('data-can-input="false"'),'書く口（rawInput）は FieldLiveCompact の関所で止まる');
 // 切れたら書く所は全部灰色
 assert.match(off,/<td data-et-weight="true"[^>]*aria-disabled="true"/);
 assert.match(off,/<td data-et-name="true"[^>]*aria-disabled="true"[^>]*aria-label="[^"]*Iron/);
 assert.match(off,/<td data-et-name="true"[^>]*aria-disabled="true"[^>]*aria-label="品目をえらぶ"/);
 assert.match(off,/<td data-et-weight="true"[^>]*data-add-weight="true"[^>]*aria-disabled="true"|<td data-et-weight="true"[^>]*aria-disabled="true"[^>]*data-add-weight/);
 assert.match(off,/data-send-office="true"[^>]*disabled=""/);
 assert.match(off,/data-add-row=""[^>]*disabled=""/);
 assert.match(off,/data-plate-amend|id="t4-platechip"[^>]*disabled=""/);
 assert.match(off,/id="t4-platechip"[^>]*disabled=""/);
 assert.ok(!off.includes('data-row-remove'),'行の × も出さない');
 assert.ok(off.includes('通信が切れています。この車は内場で伝票を作ります（口頭で伝えてください）'));
 assert.ok(!off.includes('自動で送ります'));
 for(const [locale,text] of [['zh','网络断了。这辆车由内场开单（请口头告诉内场）'],['en','Connection lost. The office will make this slip (tell them in person)'],['vi','Mất kết nối. Văn phòng sẽ lập phiếu cho xe này (hãy báo trực tiếp)']])
  assert.ok(html({...live,locale,offline:true}).includes(text),locale);
});
test('🔴 離線: 打ちかけの今の行（未記録）も灰色 —— 鍵盤を開かせない',()=>{
 const row={scope,key:'a',ordinal:1,productId:'p',name:'Iron',recorded:false,raw:{...reading.draft,itemId:'p'}};
 const p={rows:[row],reading:{...reading,draft:row.raw},rowCapabilities:{a:{select:true}}};
 const cur=/<td data-et-weight="true"[^>]*aria-label="Gross kg · Reading 1"/;
 assert.ok(!/aria-disabled/.test(html(p).match(cur)[0]),'対照: つながっていれば今の行は押せる');
 assert.ok(/aria-disabled="true"/.test(html({...p,offline:true}).match(cur)[0]));
});
