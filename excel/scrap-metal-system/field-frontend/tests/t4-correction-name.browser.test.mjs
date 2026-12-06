import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
const root=new URL('../src/',import.meta.url).pathname;
const source=await readFile(root+'FieldLiveCompact.jsx','utf8');
const css=(await Promise.all(['FieldLiveCompact.css','T4v19.css','T4Screens.css'].map(name=>readFile(root+name,'utf8')))).join('\n');
// 大王 2026-10-13（DT3）: 送信済みの行の品目を直すと、雑質 % は新しい品目（鉄くず 5 %）になるのに、品名は送った品目（ピカ銅）のまま
// 「修正を送る」まで残っていた。直している行は直し中の品目名を出す。
const harness=`
import {createRoot} from 'react-dom/client';
function CorrectionHarness(){
 const scope={workId:'w',lineId:'l1',readingId:'r1'};
 const rows=[{scope,key:'r1',ordinal:1,productId:'pika',name:'ピカ銅',recorded:true,original:{gross:'150',deduction:'0',unit:'kg'},net:{value:'150',unit:'kg'}},
  {scope:{workId:'w',lineId:'l2',readingId:'r2'},key:'r2',ordinal:2,productId:'cu',name:'銅A',recorded:true,original:{gross:'60',deduction:'0',unit:'kg'},net:{value:'60',unit:'kg'}}];
 const reading={status:'ready',lineId:'l1',readingId:'r1',canEdit:true,canRecord:true,correcting:true,draft:{itemId:'iron',unitCode:'kg',weight:'150',deductionWeight:'0',tareWeight:'0',dustRate:'5.00'}};
 const items=[{productId:'pika',name:'ピカ銅',unitCode:'kg',category:'銅',categoryId:'2'},{productId:'cu',name:'銅A',unitCode:'kg',category:'銅',categoryId:'2'},{productId:'iron',name:'鉄くず',unitCode:'kg',category:'鉄',categoryId:'1'}];
 return <FieldLiveCompact layout="t4" page="detail" locale="ja" identity={{workId:'w',plate:{number:'3889'}}} notice={{kind:'ready'}} rows={rows} reading={reading}
  catalog={{status:'ready',items,complete:true}} capabilities={{next:true,selectProduct:true,input:true,record:true}}
  actions={{nextReading:async()=>true,selectProduct:async()=>true,navigate(){},sendToOffice(){},cancelCorrection(){}}}/>;
}
createRoot(document.getElementById('root')).render(<CorrectionHarness/>);`;

test('a recorded row being corrected shows the item picked for the correction; the other rows keep theirs',async()=>{
 const built=await build({stdin:{contents:source+harness,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'empty'}});
 const script=built.outputFiles[0].text;
 const server=createServer((req,res)=>{res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type',req.url==='/app.js'?'application/javascript':req.url==='/app.css'?'text/css':'text/html');res.end(req.url==='/app.js'?script:req.url==='/app.css'?css:'<!doctype html><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
 try{
  browser=await chromium.launch(chromiumOptions);const page=await browser.newPage({viewport:{width:1200,height:719}});
  await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());await page.goto(origin);
  await page.locator('[data-correction]').waitFor();
  const names=await page.locator('tbody tr:not([data-empty-row]) td[data-et-name]').allInnerTexts();
  assert.deepEqual(names.map(n=>n.trim()),['鉄くず','銅A']);
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
