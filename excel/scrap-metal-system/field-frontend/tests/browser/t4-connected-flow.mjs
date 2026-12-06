import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {readFileSync,existsSync,mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {chromium,chromiumOptions} from './browserRuntime.mjs';
import {createFakeFieldBackend,FAKE_FIELD_ORIGIN,openCodePad} from './fakeFieldBackend.mjs';

// Actual FIELD composition, qualification and journal; synthetic wire backend.
// Single user taps with state assertions, never a retry-until-clicked helper.
const root=resolve(fileURLToPath(new URL('../..',import.meta.url))),out=resolve(process.env.T4_FLOW_EVIDENCE||join(root,'output/t4-connected'));
mkdirSync(out,{recursive:true});
const dist=mkdtempSync(join(tmpdir(),'field-t4-flow-'));
execFileSync('npx',['vite','build','--outDir',dist,'--emptyOutDir'],{cwd:root,stdio:'pipe',env:{...process.env,VITE_FIELD_API_BASE_URL:FAKE_FIELD_ORIGIN,VITE_FIELD_PERSISTENT_RECOVERY:'1'}});
const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml'};
const server=createServer((req,res)=>{const path=new URL(req.url,'http://local').pathname;let file=join(dist,path);
 if(!file.startsWith(dist)||!existsSync(file)||!extname(file))file=join(dist,'index.html');
 res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream'});res.end(readFileSync(file));});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch(chromiumOptions),results=[];
const check=(label)=>{console.log('PASS',label);results.push(label);};
try{
 for(const viewport of [{width:1200,height:719},{width:720,height:1199}]){
  const context=await browser.newContext({viewport,isMobile:true,hasTouch:true,deviceScaleFactor:1.5}),page=await context.newPage(),backend=createFakeFieldBackend({startCreated:false});page.setDefaultTimeout(8000);
  const errors=[];page.on('pageerror',error=>errors.push(String(error)));
  await backend.install(page);
  try{
   await page.goto(origin);await openCodePad(page);await page.locator('#field-pairing-code').fill('123456');await page.locator('.c-field-pairing-primary').click();
   await page.locator('[data-field-home]').waitFor();await page.locator('[data-home-new]').click();
   await page.locator('[data-arrival-t4]').waitFor();
   for(const key of ['1','2','3','4'])await page.locator(`[data-arrival-panel="number"] [data-number-key="${key}"]`).tap();
   await page.locator('[data-arrival-open]').click();
   await page.locator('[data-visit-id]').waitFor();assert.equal(await page.locator('[data-arrival-t4]').count(),0);
   assert.equal(await page.locator('[data-visit-id].t4-fresh').count(),1);check(`${viewport.width}: creation returns to the home with the new truck flashing`);
   await page.locator('[data-visit-id]').first().tap();await page.locator('[data-t4-detail]').waitFor();
   assert.equal(await page.locator('[data-floating-keypad]').count(),0);check(`${viewport.width}: detail opens without a keypad`);
   await page.locator('[data-add-weight="true"]').tap();await page.locator('[data-floating-keypad]').waitFor();
   for(const key of ['1','2'])await page.locator('[data-floating-keypad] [data-key]').filter({hasText:new RegExp('^'+key+'$')}).tap();
   await page.locator('[data-floating-keypad] [data-key="Enter"]').tap();
   await page.waitForFunction(()=>!document.querySelector('[data-floating-keypad]'));
   await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.rawWeight==='12');
   assert.equal(backend.requests.filter(r=>r.body?.command?.type==='appendReading').length,1);check(`${viewport.width}: weight-first 12 stays in the same original reading`);
   await page.locator('[data-send-office]').tap();await page.locator('[data-et-name][data-attention="true"]').waitFor();
   assert.equal(await page.locator('[data-item-picker]').count(),0);assert.equal(backend.whole.fieldState.fieldPart.status,'weighing');check(`${viewport.width}: missing item is highlighted without navigating or sending`);
   await page.locator('[data-et-name][data-missing="true"]').tap();await page.locator('[data-item-picker] [data-product-id="101"][data-pick="list"]').waitFor();await page.locator('[data-item-picker] [data-product-id="101"][data-pick="list"]').tap();
   await page.waitForFunction(()=>!document.querySelector('[data-item-picker]'));assert.equal(await page.locator('[data-floating-keypad]').count(),0);
   await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.canRecord==='true');check(`${viewport.width}: picking an item returns to detail without opening a keypad`);
   await page.locator('[data-et-deduction]').first().tap();await page.locator('[data-floating-keypad]').waitFor();
   await page.locator('[data-floating-keypad] [data-key="Delete"]').tap();await page.locator('[data-floating-keypad] [data-key="2"]').tap();await page.keyboard.press('Enter');
   await page.waitForFunction(()=>!document.querySelector('[data-floating-keypad]'));
   await page.waitForFunction(()=>document.querySelector('[data-et-net]')?.firstChild?.textContent==='10.0');check(`${viewport.width}: deduction 2 shows exact net 10`);
   await page.waitForFunction(()=>document.querySelector('[data-t4-detail]')?.dataset.pending==='0');
   await page.locator('[data-send-office]').tap();await page.locator('[data-send-confirm]').waitFor();
   assert.equal(backend.whole.fieldState.fieldPart.status,'weighing');assert.equal(backend.whole.readingSources[0].sourceStatus,'AUTHORITATIVE');check(`${viewport.width}: prepare records original draft, but does not send before the explicit confirmation`);
   await page.locator('[data-send-confirm]').tap();await page.locator('[data-detail-sent]').waitFor();
   assert.equal(await page.locator('[data-field-home]').count(),0);assert.equal(backend.whole.fieldState.fieldPart.status,'complete');check(`${viewport.width}: successful send stays on detail`);
   const geometry=await page.evaluate(()=>({width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth,
    footer:(()=>{const r=document.querySelector('.t4-foot').getBoundingClientRect();return{x:r.x,y:r.y,bottom:r.bottom}})()}));
   assert.equal(geometry.overflow,false);assert.ok(geometry.footer.bottom<=geometry.height+1);assert.deepEqual(errors,[]);assert.deepEqual(backend.unhandled,[]);
   await page.screenshot({path:join(out,`${viewport.width}-sent.png`)});writeFileSync(join(out,`${viewport.width}-wire.json`),JSON.stringify({geometry,requests:backend.requests},null,2));
   const requestCount=backend.requests.length;
   await page.locator('[data-add-weight="true"]').tap();
   await page.locator('[data-after-send-item-hint="true"]').getByText('送信後に追加する行は、先に品名を選んでください',{exact:true}).waitFor();
   await page.locator('[data-next-empty="true"] [data-et-name][data-attention="true"]').waitFor();
   // v19 attention border #e08a00 (the cell's border-color transition takes .15s).
   await page.waitForFunction(()=>getComputedStyle(document.querySelector('[data-next-empty="true"] [data-et-name][data-attention="true"]')).borderTopColor==='rgb(224, 138, 0)',null,{timeout:1000});
   assert.equal(await page.locator('[data-floating-keypad], [data-item-picker]').count(),0);assert.equal(backend.requests.length,requestCount);
   check(`${viewport.width}: sent empty weight tap asks for an item without a new request or automatic picker`);
   await page.screenshot({path:join(out,`${viewport.width}-sent-guidance.png`)});
  }catch(error){await page.screenshot({path:join(out,`${viewport.width}-failure.png`)}).catch(()=>{});writeFileSync(join(out,`${viewport.width}-failure.json`),JSON.stringify({error:String(error),body:await page.locator('body').innerText().catch(()=>''),errors,requests:backend.requests},null,2));throw error;}
  finally{await context.close();}
 }
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));writeFileSync(join(out,'results.json'),JSON.stringify(results,null,2));}
