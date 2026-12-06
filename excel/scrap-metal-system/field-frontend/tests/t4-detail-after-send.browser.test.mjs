import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
const root=new URL('../src/',import.meta.url).pathname;
const source=await readFile(process.env.T4_SENT_SOURCE||root+'FieldLiveCompact.jsx','utf8');
// The T4 detail (T4Detail.jsx) carries its own stylesheets; esbuild drops CSS imports here, so they are served beside.
const css=(await Promise.all(['FieldLiveCompact.css','T4v19.css','T4Screens.css'].map(name=>readFile(root+name,'utf8')))).join('\n');
const harness=`
import {createRoot} from 'react-dom/client';
function SentHarness(){
 const [config,setConfig]=useState({locale:'ja',sent:true});
 window.configure=config=>{window.calls={begin:0,next:0,start:0,navigate:0};setConfig(config);};
 window.calls=window.calls||{begin:0,next:0,start:0,navigate:0};
 const scope={workId:'sent-work',lineId:'old-line',readingId:'old-reading'};
 const row={scope,key:'old',ordinal:1,productId:'p',name:'Iron',recorded:true,original:{gross:'12',deduction:'2',unit:'kg'},net:{value:'10',unit:'kg'}};
 const reading={status:'recorded',lineId:'old-line',readingId:'old-reading',canEdit:false,canRecord:false,draft:{itemId:'p',unitCode:'kg',weight:'12',deductionWeight:'2'}};
 return <FieldLiveCompact key={config.locale+config.sent} layout="t4" page="detail" locale={config.locale} sent={config.sent}
 identity={{workId:scope.workId,plate:{number:'1234'}}} notice={{kind:'ready'}} rows={[row]} reading={reading}
 catalog={{status:'ready',items:[],complete:true}} capabilities={{next:true,beginWeightOnly:!config.sent}}
 actions={{beginWeightOnly:async()=>{window.calls.begin++;return true;},nextReading:async()=>{window.calls.next++;return true;},startWithProduct:async()=>{window.calls.start++;return true;},navigate:()=>{window.calls.navigate++;},sendToOffice(){}}}/>;
}
createRoot(document.getElementById('root')).render(<SentHarness/>);`;
const messages={ja:'送信後に追加する行は、先に品名を選んでください',zh:'送出后追加的行，请先选择品目。',en:'For a row added after sending, select the item first.',vi:'Với dòng thêm sau khi gửi, hãy chọn mặt hàng trước.'};

test('sent new row asks for the item in four languages without creating or navigating',async t=>{
 const built=await build({stdin:{contents:source+harness,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'empty'}});
 const script=built.outputFiles[0].text;
 const server=createServer((req,res)=>{res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type',req.url==='/app.js'?'application/javascript':req.url==='/app.css'?'text/css':'text/html');res.end(req.url==='/app.js'?script:req.url==='/app.css'?css:'<!doctype html><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const origin=`http://127.0.0.1:${server.address().port}`;let browser;
 try{
  browser=await chromium.launch(chromiumOptions);const page=await browser.newPage({viewport:{width:1200,height:719},hasTouch:true,isMobile:true,reducedMotion:'no-preference'});
  await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());await page.goto(origin);await page.waitForFunction(()=>typeof window.configure==='function');
  for(const [locale,message] of Object.entries(messages))await t.test(locale,async()=>{
   await page.evaluate(locale=>window.configure({locale,sent:true}),locale);await page.locator(`[data-t4][lang="${locale==='zh'?'zh-CN':locale}"] [data-t4-detail]`).waitFor();
   await page.locator('[data-add-weight="true"]').tap();
   await page.getByText(message,{exact:true}).waitFor({timeout:1000});
   assert.equal(await page.locator('[data-next-empty="true"] [data-et-name]').getAttribute('data-attention'),'true');
   assert.notEqual(await page.locator('[data-next-empty="true"] [data-et-name]').evaluate(el=>getComputedStyle(el).animationName),'none');
   assert.equal(await page.locator('[data-floating-keypad], [data-item-picker]').count(),0);
   assert.deepEqual(await page.evaluate(()=>window.calls),{begin:0,next:0,start:0,navigate:0});
   // The explicit item tap opens the item sheet; the new reading is made only with the item chosen there (2026-10-13).
   await page.locator('[data-next-empty="true"] [data-et-name]').tap();
   await page.waitForFunction(()=>window.calls.navigate===1);
   assert.deepEqual(await page.evaluate(()=>window.calls),{begin:0,next:0,start:0,navigate:1});
  });
  await t.test('before sending, the same tap still starts weight-first',async()=>{
   await page.evaluate(()=>window.configure({locale:'en',sent:false}));await page.locator('[data-add-weight="true"]').tap();
   await page.locator('[data-floating-keypad]').waitFor();assert.equal(await page.evaluate(()=>window.calls.begin),1);assert.equal(await page.locator('[data-after-send-item-hint]').count(),0);
  });
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
