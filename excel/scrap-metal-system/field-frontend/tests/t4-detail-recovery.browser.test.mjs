import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
const root=new URL('../src/',import.meta.url).pathname;
// The v19 keypad (T4Detail.jsx).
const source=await readFile(process.env.T4_RECOVERY_SOURCE||root+'T4Detail.jsx','utf8');
const harness=`
import {createRoot} from 'react-dom/client';
function RecoveryHarness(){
 const [enabled,setEnabled]=useState(true),[visible,setVisible]=useState(true),[expression,setExpression]=useState('12.5');
 const original={weight:'12.5',requestId:'original-key',clientSeq:17,epoch:3,fence:'original-fence'};
 window.recovery={...(window.recovery||{}),original:window.recovery?.original||original,enabled,visible};
 window.block=()=>setEnabled(false);
 window.reopen=()=>{setEnabled(true);setVisible(true);};
 const popup={field:'weight',expression,rect:{left:100,right:200,top:100,bottom:150},closing:false};
 return <T4Root locale="ja" screen="detail">{visible&&<T4Keypad popup={popup} T={text=>text} t={{t4Backspace:'⌫',t4InvalidExpression:'invalid'}} enabled={enabled} onValue={value=>{window.recovery.valueCalls=(window.recovery.valueCalls||0)+1;setExpression(value);}} onCommit={()=>{window.recovery.commitCalls=(window.recovery.commitCalls||0)+1;}} onCancel={()=>{window.recovery.closeCalls=(window.recovery.closeCalls||0)+1;setVisible(false);}}/>}</T4Root>;
}
createRoot(document.getElementById('root')).render(<RecoveryHarness/>);`;

test('ready→blocked keypad always releases its overlay without new input or business commit',async()=>{
 const built=await build({stdin:{contents:source+harness,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'empty'}});
 const script=built.outputFiles[0].text;
 const server=createServer((req,res)=>{res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type',req.url==='/app.js'?'application/javascript':'text/html');res.end(req.url==='/app.js'?script:'<!doctype html><div id="root"></div><script src="/app.js"></script>');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin=`http://127.0.0.1:${server.address().port}`;
 let browser;
 try{
  browser=await chromium.launch(chromiumOptions);const page=await browser.newPage({viewport:{width:1200,height:719}});
  await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());
  await page.goto(origin);await page.locator('[data-floating-keypad]').waitFor({state:'visible'});
  const original=await page.evaluate(()=>structuredClone(window.recovery.original));
  const block=async()=>{await page.evaluate(()=>window.block());await page.waitForFunction(()=>window.recovery.enabled===false);};
  const unchanged=async()=>{const state=await page.evaluate(()=>window.recovery);assert.deepEqual(state.original,original);assert.equal(state.valueCalls||0,0);assert.equal(state.commitCalls||0,0);};
  await block();await page.keyboard.press('4');await unchanged();
  await page.keyboard.press('Escape');await page.locator('[data-floating-keypad]').waitFor({state:'detached',timeout:1500});await unchanged();
  await page.evaluate(()=>window.reopen());await page.locator('[data-floating-keypad]').waitFor({state:'visible'});await block();
  await page.locator('#t4-scrim').dispatchEvent('pointerdown',{pointerType:'touch',button:0});await page.locator('[data-floating-keypad]').waitFor({state:'detached',timeout:1500});await unchanged();
  // v18 has no top ×. Escape and an outside touch are its two safe exits.
  assert.equal((await page.evaluate(()=>window.recovery)).closeCalls,2);
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
