import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {readFileSync,existsSync,mkdtempSync,mkdirSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {chromium,chromiumOptions} from './browserRuntime.mjs';
import {createFakeFieldBackend,FAKE_FIELD_ORIGIN,openCodePad} from './fakeFieldBackend.mjs';

// Actual FIELD composition/controllers/journal with the existing synthetic wire backend.
// A lost create ACK is queried by its original key, never sent again.
const root=resolve(fileURLToPath(new URL('../..',import.meta.url)));
const out=resolve(process.env.T4_CREATE_EVIDENCE||join(root,'output/t4-create-recovery'));
mkdirSync(out,{recursive:true});
const dist=process.env.T4_CREATE_DIST||mkdtempSync(join(tmpdir(),'field-t4-create-'));
if(!process.env.T4_CREATE_DIST)execFileSync('npx',['vite','build','--outDir',dist,'--emptyOutDir'],{
 cwd:root,stdio:'pipe',env:{...process.env,VITE_FIELD_API_BASE_URL:FAKE_FIELD_ORIGIN,VITE_FIELD_PERSISTENT_RECOVERY:'1'}});
const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml'};
const server=createServer((req,res)=>{let file=join(dist,new URL(req.url,'http://local').pathname);
 if(!file.startsWith(dist)||!existsSync(file)||!extname(file))file=join(dist,'index.html');
 res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream'});res.end(readFileSync(file));});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch(chromiumOptions),results=[];
const check=label=>{console.log('PASS',label);results.push(label);};
try{
 for(const {viewport,reload} of [{viewport:{width:1200,height:719},reload:false},{viewport:{width:720,height:1199},reload:true}]){
  const label=`${viewport.width}${reload?'-reload':''}`,context=await browser.newContext({viewport,isMobile:true,hasTouch:true,deviceScaleFactor:1.5});
  const page=await context.newPage(),backend=createFakeFieldBackend({startCreated:false,loseFirstCreate:true}),errors=[];
  page.setDefaultTimeout(6000);page.on('pageerror',error=>errors.push(String(error)));await backend.install(page);
  try{
   await page.goto(origin);await openCodePad(page);await page.locator('#field-pairing-code').fill('123456');await page.locator('.c-field-pairing-primary').tap();
   await page.locator('[data-field-home]').waitFor();await page.locator('[data-home-new]').first().tap();
   await page.locator('[data-arrival-t4]').waitFor();
   for(const key of ['1','2','3','4'])await page.locator('[data-arrival-panel="number"] [data-number-key="'+key+'"]').tap();
   await page.locator('[data-arrival-open]').tap();await page.locator('[data-work-pending="create-unknown"]').waitFor();
   assert.equal(backend.requests.filter(r=>r.path==='shared-work/create').length,1);
   assert.equal(backend.requests.filter(r=>r.path==='shared-work/query').length,0);
   check(`${label}: lost ACK remains unknown without an automatic resend or query`);
   if(reload){await page.reload();await page.locator('[data-work-pending="create-unknown"]').waitFor();}
   await page.locator('[data-query="queryCreate"]').tap();
   await page.locator('[data-field-home]').waitFor();
   const card=page.locator(`[data-visit-id="${backend.whole.workId}"]`);
   await card.waitFor();assert.equal(await card.evaluate(el=>el.classList.contains('t4-fresh')),true);
   assert.equal(await page.locator('[data-t4-detail], [data-arrival-t4]').count(),0);
   const creates=backend.requests.filter(r=>r.path==='shared-work/create'),queries=backend.requests.filter(r=>r.path==='shared-work/query');
   assert.equal(creates.length,1);assert.equal(queries.length,1);assert.equal(queries[0].body.requestId,creates[0].body.requestId);
   assert.equal(queries[0].body.requestKind,'createWork');
   check(`${label}: original-key accepted query returns home and flashes only the created truck`);
   await page.screenshot({path:join(out,`${label}-recovered-home.png`)});
   // Reopening this existing work must retain detail navigation, without rearming arrival flash.
   await card.tap();await page.locator('[data-t4-detail]').waitFor();
   assert.equal(await page.locator('[data-field-home]').count(),0);
   await page.locator('[data-return-arrivals]').tap();await page.locator('[data-field-home]').waitFor();
   await page.waitForFunction(()=>!document.querySelector('[data-visit-id].t4-fresh'));
   await card.tap();await page.locator('[data-t4-detail]').waitFor();
   await page.locator('[data-return-arrivals]').tap();await page.locator('[data-field-home]').waitFor();
   assert.equal(await page.locator('[data-visit-id].t4-fresh').count(),0);
   assert.equal(backend.requests.filter(r=>r.path==='shared-work/create').length,1);
   assert.equal(backend.requests.filter(r=>r.path==='shared-work/query').length,1);
   assert.deepEqual(errors,[]);assert.deepEqual(backend.unhandled,[]);
   check(`${label}: existing-work opens stay on detail and do not recreate or flash again`);
   writeFileSync(join(out,`${label}-wire.json`),JSON.stringify({requests:backend.requests,errors},null,2));
  }catch(error){await page.screenshot({path:join(out,`${label}-failure.png`)}).catch(()=>{});
   writeFileSync(join(out,`${label}-failure.json`),JSON.stringify({error:String(error),body:await page.locator('body').innerText().catch(()=>''),errors,requests:backend.requests},null,2));throw error;}
  finally{await context.close();}
 }
}finally{await browser.close();await new Promise(resolve=>server.close(resolve));writeFileSync(join(out,'results.json'),JSON.stringify({dist,results},null,2));}
