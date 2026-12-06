import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {build} from 'esbuild';
import {chromium,chromiumOptions} from './browser/browserRuntime.mjs';
const root=new URL('../src/',import.meta.url).pathname;
// The v19 keypad (T4Detail.jsx) inside the T4 root, with the T4 stylesheets.
const source=await readFile(process.env.T4_FAST_SOURCE||root+'T4Detail.jsx','utf8');
const css=(await Promise.all(['T4v19.css','T4Screens.css'].map(name=>readFile(root+name,'utf8')))).join('\n');
const harness=`
import {createRoot} from 'react-dom/client';
function FastHarness(){
 const [visible,setVisible]=useState(false),[expression,setExpression]=useState('');
 window.values=window.values||[];window.begin=()=>setVisible(true);
 const popup={field:'weight',expression,rect:{left:300,right:480,top:200,bottom:250},closing:false};
 const anchor={left:300,right:480,top:200,bottom:250};
 return <T4Root locale="ja" screen="detail">{visible&&<T4Keypad popup={{...popup,rect:anchor}} T={text=>text} t={{t4Backspace:'⌫',t4InvalidExpression:'invalid'}} enabled={true}
 onValue={value=>{window.values.push(value);setExpression(value);}}
 onCommit={value=>{window.committed=value??expression;setVisible(false);}} onCancel={()=>setVisible(false)}/>}</T4Root>;
}
createRoot(document.getElementById('root')).render(<FastHarness/>);`;

test('floating keypad first-visible geometry stays fixed and fast physical keys keep the last digit',async t=>{
 const built=await build({stdin:{contents:source+harness,resolveDir:root,loader:'jsx'},bundle:true,write:false,format:'iife',jsx:'automatic',loader:{'.css':'empty'}});
 const script=built.outputFiles[0].text;
 const server=createServer((req,res)=>{res.setHeader('Cache-Control','no-store');res.setHeader('Content-Type',req.url==='/app.js'?'application/javascript':req.url==='/app.css'?'text/css':'text/html');res.end(req.url==='/app.js'?script:req.url==='/app.css'?css:'<!doctype html><link rel="stylesheet" href="/app.css"><div id="root"></div><script src="/app.js"></script>');});
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin=`http://127.0.0.1:${server.address().port}`;let browser;
 try{
  browser=await chromium.launch(chromiumOptions);const page=await browser.newPage({viewport:{width:1200,height:719},hasTouch:true,isMobile:true,reducedMotion:'no-preference'});
  await page.route('**/*',route=>route.request().url().startsWith(origin)?route.continue():route.abort());await page.goto(origin);await page.waitForFunction(()=>typeof window.begin==='function');
  const geometry=await page.evaluate(async()=>{
   window.begin();await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const bounds=()=>{const r=document.querySelector('[data-key="2"]').getBoundingClientRect();return{x:r.x,y:r.y,width:r.width,height:r.height};};
   const first=bounds();await new Promise(resolve=>setTimeout(resolve,220));return{first,last:bounds()};
  });
  await t.test('entry animation does not move a live touch target',()=>{
   for(const coordinate of ['x','y','width','height'])assert.ok(Math.abs(geometry.first[coordinate]-geometry.last[coordinate])<.5,`touch target ${coordinate} moved during its entry animation: ${JSON.stringify(geometry)}`);
  });
  // Native document handlers can receive consecutive physical keys before the
  // next React render; no ACK or delayed key repetition is needed to keep 12.
  await t.test('native physical keys before the next render commit the last complete value',async()=>{
   await page.evaluate(()=>{for(const key of ['1','2','Enter'])document.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true}));});
   await page.locator('[data-floating-keypad]').waitFor({state:'detached'});
   assert.deepEqual(await page.evaluate(()=>window.values),['1','12']);assert.equal(await page.evaluate(()=>window.committed),'12');
  });
 }finally{await browser?.close();await new Promise(resolve=>server.close(resolve));}
});
