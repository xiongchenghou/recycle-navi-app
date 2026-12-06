import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
const root=new URL('../src/',import.meta.url).pathname;
const source=await readFile(process.env.T4_NEW_ROW_SOURCE||root+'FieldLiveCompact.jsx','utf8');
const css=(await Promise.all(['FieldLiveCompact.css','T4v19.css','T4Screens.css'].map(name=>readFile(root+name,'utf8')))).join('\n');
// 大王 2026-10-13（DT3 で生産と同じ操作）:
//  ① 品名を選んだあと、すぐ次の行の品名を押しても反応せず、数秒後に勝手に一覧が開いた（選んだ直後の表示用の印が明細頁で残った）
//  ② 空いた行を押すと上の行の品名が勝手に入った（次の計量が前の品目を持ち越した）。PC 開単と同じく、行は一覧で選んだ品目で初めてできる。
const harness=`
import {createRoot} from 'react-dom/client';
function NewRowHarness(){
 const [page,setPage]=useState('detail');
 window.calls=window.calls||{next:0,start:[],select:[],navigate:[]};
 const scope={workId:'w',lineId:'l1',readingId:'r1'};
 const rows=[{scope,key:'r1',ordinal:1,productId:'iron',name:'鉄くず',recorded:true,original:{gross:'12',deduction:'0',unit:'kg'},net:{value:'12',unit:'kg'}}];
 const reading={status:'recorded',lineId:'l1',readingId:'r1',canEdit:false,canRecord:false,draft:{itemId:'iron',unitCode:'kg',weight:'12',deductionWeight:'0'}};
 const items=[{productId:'iron',name:'鉄くず',unitCode:'kg',category:'鉄',categoryId:'1'},{productId:'cu',name:'銅A',unitCode:'kg',category:'銅',categoryId:'2'}];
 const navigate=to=>{window.calls.navigate.push(to);setPage(to);};
 return <FieldLiveCompact layout="t4" page={page} locale="ja" identity={{workId:'w',plate:{number:'7701'}}} notice={{kind:'ready'}} rows={rows} reading={reading}
  catalog={{status:'ready',items,complete:true}} capabilities={{next:true,selectProduct:false}}
  actions={{nextReading:async()=>{window.calls.next++;return true;},startWithProduct:async(s,p)=>{window.calls.start.push([s,p.productId]);setPage('detail');return true;},
   selectProduct:async(s,p)=>{window.calls.select.push(p.productId);return true;},navigate,sendToOffice(){}}}/>;
}
createRoot(document.getElementById('root')).render(<NewRowHarness/>);`;

test('an empty row opens the item sheet; the row is made only with the item chosen there, and the next tap opens at once',async t=>{
 const built=await build({stdin:{contents:source+harness,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'empty'}});
 const script=built.outputFiles[0].text;
 const server=createServer((req,res)=>{res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type',req.url==='/app.js'?'application/javascript':req.url==='/app.css'?'text/css':'text/html');res.end(req.url==='/app.js'?script:req.url==='/app.css'?css:'<!doctype html><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
 try{
  browser=await chromium.launch(chromiumOptions);const page=await browser.newPage({viewport:{width:1200,height:719},hasTouch:true,isMobile:true});
  await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());await page.goto(origin);
  const empty=page.locator('[data-next-empty="true"] [data-et-name]'),picker=page.locator('[data-item-picker]');
  await empty.waitFor();
  await t.test('tapping an empty row opens the sheet and creates nothing, carrying nothing',async()=>{
   await empty.tap();await picker.waitFor({timeout:1000});
   const calls=await page.evaluate(()=>window.calls);
   assert.equal(calls.next,0,'no reading carrying the row above');assert.deepEqual(calls.start,[]);assert.deepEqual(calls.navigate,['catalog']);
  });
  await t.test('closing the sheet without a pick leaves no row',async()=>{
   await page.locator('[data-picker-close]').tap();await picker.waitFor({state:'detached',timeout:1000});
   const calls=await page.evaluate(()=>window.calls);assert.equal(calls.next,0);assert.deepEqual(calls.start,[]);assert.deepEqual(calls.select,[]);
  });
  await t.test('the chosen item makes the new row (not the item above), and the very next tap opens the sheet at once',async()=>{
   await empty.tap();await picker.waitFor({timeout:1000});
   await picker.locator('[data-product-id="cu"]').first().tap();
   await page.waitForFunction(()=>window.calls.start.length===1);
   const calls=await page.evaluate(()=>window.calls);
   assert.deepEqual(calls.start,[[{workId:'w'},'cu']]);assert.deepEqual(calls.select,[]);assert.equal(calls.next,0);
   await picker.waitFor({state:'detached',timeout:1000});
   await empty.tap();await picker.waitFor({timeout:800});
  });
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
