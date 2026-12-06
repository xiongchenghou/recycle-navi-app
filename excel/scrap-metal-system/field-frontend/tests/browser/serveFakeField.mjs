import {createServer} from 'node:http';
import {execFileSync} from 'node:child_process';
import {readFileSync,existsSync,mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {resolve,join,extname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {FAKE_FIELD_ORIGIN,openCodePad} from './fakeFieldBackend.mjs';

// The real FIELD build (persistent recovery on) pointed at the synthetic wire of fakeFieldBackend.mjs
// (installed per page with backend.install(page)). FIELD_DIST reuses an existing build of the same kind.
export const fieldRoot=resolve(fileURLToPath(new URL('../..',import.meta.url)));
export async function serveFakeField({dist=process.env.FIELD_DIST}={}){
 const out=dist||mkdtempSync(join(tmpdir(),'field-v19-'));
 if(!dist)execFileSync('npx',['vite','build','--outDir',out,'--emptyOutDir'],{cwd:fieldRoot,stdio:'pipe',
  env:{...process.env,VITE_FIELD_API_BASE_URL:FAKE_FIELD_ORIGIN,VITE_FIELD_PERSISTENT_RECOVERY:'1'}});
 const mime={'.js':'text/javascript','.css':'text/css','.html':'text/html','.svg':'image/svg+xml'};
 const server=createServer((req,res)=>{let file=join(out,new URL(req.url,'http://local').pathname);
  if(!file.startsWith(out)||!existsSync(file)||!extname(file))file=join(out,'index.html');
  res.writeHead(200,{'Content-Type':mime[extname(file)]||'application/octet-stream'});res.end(readFileSync(file));});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 return {origin:`http://127.0.0.1:${server.address().port}`,dist:out,close:()=>new Promise(r=>server.close(r))};
}
// Pair a fresh page with the fake backend's code and wait for the connected home.
export async function pairAndHome(page){
 await openCodePad(page);await page.locator('#field-pairing-code').fill('123456');await page.locator('.c-field-pairing-primary').click();
 await page.locator('[data-field-home]').waitFor();
}
