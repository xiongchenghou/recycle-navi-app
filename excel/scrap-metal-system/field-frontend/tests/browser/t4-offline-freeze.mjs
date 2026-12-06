import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {readFileSync,existsSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {chromium,chromiumOptions} from './browserRuntime.mjs';
import {createFakeFieldBackend,FAKE_FIELD_ORIGIN,openCodePad} from './fakeFieldBackend.mjs';

// 外場通信不良＝内場が全単を受け持つ（大王 10-19）: the real FIELD build, a synthetic wire backend, the browser really goes offline.
// What was typed but not handed over is dropped the moment the connection goes (a grey key must not keep a value that would be sent
// later), nothing is written while offline, and back online the page takes taps again. Covers the effects SSR cannot run
// (#986 Codex P1 on FieldArrivalEntry, A's note on T4Detail typeNow / the offline effect).
const root=resolve(fileURLToPath(new URL('../..',import.meta.url)));
const dist=mkdtempSync(join(tmpdir(),'field-t4-offline-'));
execFileSync('npx',['vite','build','--outDir',dist,'--emptyOutDir'],{cwd:root,stdio:'pipe',env:{...process.env,VITE_FIELD_API_BASE_URL:FAKE_FIELD_ORIGIN,VITE_FIELD_PERSISTENT_RECOVERY:'1'}});
const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml'};
const server=createServer((req,res)=>{const path=new URL(req.url,'http://local').pathname;let file=join(dist,path);
 if(!file.startsWith(dist)||!existsSync(file)||!extname(file))file=join(dist,'index.html');
 res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream'});res.end(readFileSync(file));});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const origin=`http://127.0.0.1:${server.address().port}`,browser=await chromium.launch(chromiumOptions);
const check=label=>console.log('PASS',label);
const shownNumber=page=>page.locator('#arrival-number').inputValue();
try{
 const context=await browser.newContext({viewport:{width:1200,height:719},isMobile:true,hasTouch:true,deviceScaleFactor:1.5}),page=await context.newPage(),backend=createFakeFieldBackend({startCreated:false});page.setDefaultTimeout(8000);
 const errors=[];page.on('pageerror',error=>errors.push(String(error)));
 await backend.install(page);
 // The first list read is held (#994 Codex P1): until the backend has answered once, 新しい来場 stays shut — but that is not a cut,
 // so no notice. A later route wins in Playwright; fallback() hands the held read on to the fake backend.
 let releaseList;const listGate=new Promise(resolve=>{releaseList=resolve;});
 const holdList=async route=>{await listGate;await route.fallback();};
 await page.route('**/shared-work/list',holdList);
 await page.goto(origin);await openCodePad(page);await page.locator('#field-pairing-code').fill('123456');await page.locator('.c-field-pairing-primary').click();
 await page.locator('[data-field-home]').waitFor();
 await page.waitForTimeout(2500);
 assert.equal(await page.locator('[data-home-new]').isDisabled(),true,'no new car before the backend has answered');
 assert.equal(await page.locator('[data-home-offline]').count(),0,'a first read still loading is not shown as a cut');
 await page.locator('[data-home-new]').click({force:true});await page.waitForTimeout(300);
 assert.equal(await page.locator('[data-arrival-t4]').count(),0,'a forced tap does not open the new-car page');
 assert.equal(backend.requests.filter(r=>r.path==='shared-work/create').length,0);
 check('home: before the first list answer 新しい来場 is shut, without the offline notice');
 releaseList();
 await page.waitForFunction(()=>document.querySelector('[data-home-new]')?.disabled===false);
 await page.unroute('**/shared-work/list',holdList);
 assert.equal(await page.locator('[data-home-offline]').count(),0);
 check('home: the first list answer opens 新しい来場');

 // New car: a half-typed plate is dropped when the connection goes, and does not come back.
 await page.locator('[data-home-new]').click();await page.locator('[data-arrival-t4]').waitFor();
 for(const key of ['5','6'])await page.locator(`[data-arrival-panel="number"] [data-number-key="${key}"]`).tap();
 assert.equal(await shownNumber(page),'56');
 await context.setOffline(true);
 await page.locator('[data-arrival-offline]').waitFor();
 await page.waitForFunction(()=>document.querySelector('#arrival-number')?.value==='');
 assert.equal(await page.locator('[data-arrival-panel="number"] [data-number-key="7"]').isDisabled(),true);
 assert.equal(await page.locator('[data-arrival-open]').isDisabled(),true);
 assert.equal(await page.locator('[data-return-arrivals]').isDisabled(),false);
 check('arrival: going offline drops the half-typed plate, freezes the keys and 来場を作る, keeps the way back');
 await context.setOffline(false);
 await page.waitForFunction(()=>!document.querySelector('[data-arrival-offline]'));
 assert.equal(await shownNumber(page),'','the dropped draft does not come back');
 for(const key of ['1','2','3','4'])await page.locator(`[data-arrival-panel="number"] [data-number-key="${key}"]`).tap();
 assert.equal(await shownNumber(page),'1234');
 assert.equal(backend.requests.filter(r=>r.path==='shared-work/create').length,0,'nothing was created while the page was offline');
 await page.locator('[data-arrival-open]').click();
 await page.locator('[data-visit-id]').waitFor();
 assert.equal(backend.requests.filter(r=>r.path==='shared-work/create').length,1);
 check('arrival: back online the keys work again and the car is made once');

 // Detail: a weight typed into the keypad but not handed over is dropped; digits are not taken while offline.
 await page.locator('[data-visit-id]').first().tap();await page.locator('[data-t4-detail]').waitFor();
 await page.locator('[data-add-weight="true"]').tap();await page.locator('[data-floating-keypad]').waitFor();
 await page.locator('[data-floating-keypad] [data-key]').filter({hasText:/^4$/}).tap();
 // A key already handed to the controller (data-raw-weight) is journaled and settled later by its own key; what is dropped is the
 // keypad's local buffer (data-buf) and anything typed after the cut.
 const handed=await page.locator('[data-t4-detail]').getAttribute('data-raw-weight');
 const appends=()=>backend.requests.filter(r=>r.body?.command?.type==='appendReading').length,before=appends();
 await context.setOffline(true);
 await page.locator('[data-offline-notice]').waitFor();
 await page.waitForFunction(()=>!document.querySelector('[data-floating-keypad]'));
 await page.keyboard.press('7');await page.keyboard.press('Enter');await page.waitForTimeout(400);
 assert.equal(await page.locator('[data-floating-keypad]').count(),0,'typing on the keyboard does not reopen the keypad');
 assert.equal(await page.locator('[data-t4-detail]').getAttribute('data-buf'),null,'the local buffer is dropped');
 assert.equal(await page.locator('[data-t4-detail]').getAttribute('data-raw-weight'),handed,'no digit typed after the cut is taken');
 assert.equal(await page.locator('[data-add-row]').isDisabled(),true);
 check(`detail: going offline closes the keypad, drops its buffer and takes no digits (handed over: ${handed||'none'})`);
 await context.setOffline(false);
 await page.waitForFunction(()=>!document.querySelector('[data-offline-notice]'));
 await page.waitForTimeout(600);
 assert.equal(appends()-before<=1,true,`no reading carried the dropped digits (${appends()-before} new append)`);
 assert.equal(backend.requests.some(r=>JSON.stringify(r.body||{}).includes('"47"')||r.body?.command?.weight===47||r.body?.command?.weight==='47'),false,'47 was never sent');
 await page.locator('[data-add-weight="true"]').tap();await page.locator('[data-floating-keypad]').waitFor();
 check('detail: back online the keypad opens again');
 await page.keyboard.press('Escape');await page.waitForFunction(()=>!document.querySelector('[data-floating-keypad]'));

 // Plate correction while Wi-Fi is up but the backend does not answer (the work read fails → work.readFailed): the correction page
 // is a write too, so it hands back to the detail, which shows the cut (A #992 note: the readFailed branch had no test).
 await page.locator('[data-plate-amend="true"]').tap();await page.locator('[data-plate-mode="amend"]').waitFor();
 backend.setOffline(true);
 await page.waitForFunction(()=>!document.querySelector('[data-plate-mode="amend"]'),null,{timeout:20000});
 assert.equal(await page.evaluate(()=>navigator.onLine),true,'Wi-Fi is still up');
 await page.locator('[data-offline-notice]').waitFor();
 assert.equal(await page.locator('[data-plate-amend="true"]').count(),0,'and the plate cannot be reopened for correction');
 assert.equal(backend.amendCalls.length,0,'no plate correction was sent');
 check('amend: an unreachable backend (Wi-Fi up) closes the plate correction and shows the cut');
 backend.setOffline(false);
 await page.waitForFunction(()=>!document.querySelector('[data-offline-notice]'),null,{timeout:20000});
 await page.locator('[data-plate-amend="true"]').waitFor();
 check('amend: once the backend answers again the plate can be corrected');
 // New car while Wi-Fi is up but the backend does not answer (#993 Codex P1): the new-car page re-reads the list too, so 来場を作る
 // stops instead of making a car the office may also be making; and a browser that comes back online before the backend does
 // keeps the page cut until a read answers.
 await page.locator('[data-back-home]').tap();await page.locator('[data-field-home]').waitFor();
 await page.locator('[data-home-new]').click();await page.locator('[data-arrival-t4]').waitFor();
 const creates=()=>backend.requests.filter(r=>r.path==='shared-work/create').length,createsBefore=creates();
 for(const key of ['9','8'])await page.locator(`[data-arrival-panel="number"] [data-number-key="${key}"]`).tap();
 backend.setOffline(true);
 await page.locator('[data-arrival-offline]').waitFor({timeout:6000});
 assert.equal(await page.evaluate(()=>navigator.onLine),true,'Wi-Fi is still up');
 assert.equal(await shownNumber(page),'','the half-typed plate is dropped');
 assert.equal(await page.locator('[data-arrival-panel="number"] [data-number-key="7"]').isDisabled(),true);
 assert.equal(await page.locator('[data-arrival-open]').isDisabled(),true);
 assert.equal(await page.locator('[data-return-arrivals]').isDisabled(),false);
 check('arrival: an unreachable backend (Wi-Fi up) freezes the new-car page');
 await context.setOffline(true);await page.waitForTimeout(300);
 await context.setOffline(false);await page.waitForTimeout(2500);
 assert.equal(await page.locator('[data-arrival-offline]').count(),1,'back online while the backend is still silent keeps the cut');
 assert.equal(await page.locator('[data-arrival-open]').isDisabled(),true);
 check('arrival: the browser coming back online before the backend does not unlock 来場を作る');
 // The home shares the same answer: going back does not start it afresh as reachable.
 await page.locator('[data-return-arrivals]').tap();await page.locator('[data-field-home]').waitFor();
 assert.equal(await page.locator('[data-home-new]').isDisabled(),true,'the home is cut at once, without waiting for its own re-read');
 assert.equal(await page.locator('[data-home-offline]').count(),1);
 check('arrival → home: the cut carries over');
 backend.setOffline(false);
 await page.waitForFunction(()=>!document.querySelector('[data-home-offline]'),null,{timeout:6000});
 await page.locator('[data-home-new]').click();await page.locator('[data-arrival-t4]').waitFor();
 assert.equal(await page.locator('[data-arrival-offline]').count(),0);
 for(const key of ['4','3','2','1'])await page.locator(`[data-arrival-panel="number"] [data-number-key="${key}"]`).tap();
 assert.equal(creates(),createsBefore,'nothing was created while the backend was silent');
 await page.locator('[data-arrival-open]').click();
 await page.locator('[data-visit-id]').first().waitFor();
 assert.equal(creates(),createsBefore+1);
 check('arrival: once the backend answers the car is made once');
 assert.deepEqual(errors,[]);
}finally{await browser.close();server.close();}
console.log('all expectations passed');
