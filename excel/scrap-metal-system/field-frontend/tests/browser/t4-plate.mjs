// Rendered Chromium plate checks with an isolated synthetic controller. No real
// endpoint / storage / device is accessed. Real DT3 acceptance is separate.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { existsSync, readdirSync, mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
const require = createRequire(import.meta.url), root = fileURLToPath(new URL('../..', import.meta.url));
let pw = process.env.PLAYWRIGHT_MODULE;
if (!pw) try { pw = require.resolve('playwright'); } catch {
  const cache = join(homedir(), '.npm/_npx');
  pw = (existsSync(cache) ? readdirSync(cache) : []).map(d => join(cache, d, 'node_modules/playwright')).find(p => existsSync(join(p, 'package.json')));
}
if (!pw) throw Error('Playwright unavailable. Set PLAYWRIGHT_MODULE.');
const { chromium } = require(pw);
const cache = join(homedir(), 'Library/Caches/ms-playwright');
const executable = process.env.CHROMIUM || (existsSync(cache) ? readdirSync(cache) : []).filter(d => d.startsWith('chromium-')).sort().reverse().map(d => {
  const dir = join(cache, d, 'chrome-mac-arm64'), app = existsSync(dir) && readdirSync(dir).find(f => f.endsWith('.app'));
  return app ? join(dir, app, 'Contents/MacOS', app.replace(/\.app$/, '')) : null;
}).find(p => p && existsSync(p));
const entry = `import React from 'react';import {createRoot} from 'react-dom/client';
import './src/tokens.css';import './src/ui.css';import './src/ViewportLayout.css';import './src/TouchScreens.css';import './src/Locale.css';import './src/FieldConnectionEntry.css';import './src/FieldLiveCompact.css';
import {FieldArrivalEntry} from './src/FieldArrivalEntry.jsx';
let state={status:'idle',plate:'',plateParts:{region:'',kind:'',kana:''},workId:null},listeners=new Set();
const publish=patch=>{state={...state,...patch};listeners.forEach(fn=>fn());};
window.plateTest={get:()=>state,set:publish,events:[]};
const controller={getSnapshot:()=>state,subscribe:fn=>{listeners.add(fn);return()=>listeners.delete(fn);},setPlate:value=>publish({plate:value}),setPlateParts:value=>publish({plateParts:value}),create:()=>{plateTest.events.push({type:'create',plate:structuredClone(state)});publish({status:'creating'});return Promise.resolve();}};
createRoot(document.getElementById('root')).render(<div className='c-field-connection-live'><FieldArrivalEntry controller={controller} locale={new URL(location.href).searchParams.get('locale')||'ja'} onBack={()=>plateTest.events.push({type:'back'})}/></div>);`;
const built = await build({ stdin: { contents: entry, resolveDir: root, sourcefile: 't4-plate-fixture.jsx', loader: 'jsx' }, bundle: true, jsx: 'automatic', format: 'esm', outfile: join(root, 'fixture.js'), write: false, define: { 'process.env.NODE_ENV': '"production"' } });
const js = built.outputFiles.find(f => f.path.endsWith('.js')).text, css = built.outputFiles.find(f => f.path.endsWith('.css')).text;
const html = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/fixture.css"><div id="root"></div><script type="module" src="/fixture.js"></script>';
const assets = { '/': ['text/html', html], '/fixture.js': ['text/javascript', js], '/fixture.css': ['text/css', css] };
const server = createServer((request, response) => {
  const asset = assets[new URL(request.url, 'http://local').pathname];
  if (!asset) { response.writeHead(404).end(); return; }
  response.writeHead(200, { 'Content-Type': asset[0], 'Cache-Control': 'no-store' }).end(asset[1]);
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`, browser = await chromium.launch({ headless: true, executablePath: executable }), results = [];
try {
  for (const viewport of [{ width: 1200, height: 719 }, { width: 720, height: 1199 }]) for (const locale of ['ja', 'zh', 'en', 'vi']) {
    const context = await browser.newContext({ viewport, hasTouch: true, serviceWorkers: 'block' });
    try {
      const page = await context.newPage(), errors = [];
      page.setDefaultTimeout(4000); page.on('pageerror', e => errors.push(e.message));
      await context.route('**/*', route => {
        const p = new URL(route.request().url()); if (p.origin !== origin) return route.abort();
        return route.continue();
      });
      await page.goto(origin + '/?locale=' + locale); await page.locator('[data-arrival-panel="kana"] button').last().waitFor();
      const geometry = async () => page.evaluate(() => {
        const rect = el => { const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom, scrollW: el.scrollWidth, clientW: el.clientWidth, scrollH: el.scrollHeight, clientH: el.clientHeight }; };
        return { whole: rect(document.documentElement), panels: [...document.querySelectorAll('[data-arrival-panel]')].map(rect), controls: [...document.querySelectorAll('[data-arrival-entry] button,[data-arrival-entry] input')].filter(el => el.getClientRects().length).map(rect), keyMisses: [...document.querySelectorAll('[data-arrival-entry] #t4-kp button,[data-arrival-entry] #t4-kpad button,[data-arrival-entry] .t4-cgrid2 .t4-c,[data-arrival-entry] .t4-kana')].filter(el => !el.disabled).map(el => {const r=el.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return el.contains(hit)?null:{key:el.textContent,rect:rect(el),hit:hit?.outerHTML.slice(0,180)};}).filter(Boolean), keyHit: [...document.querySelectorAll('[data-arrival-entry] .c-key')].filter(el => !el.disabled).every(el => { const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return el.contains(hit); }) };
      });
      // allRegions: the draft lists every region (121) in the region panel itself, which then scrolls (only that panel).
      const check = (g, allRegions = false) => {
        assert.equal(g.panels.length, 4); assert.ok(g.whole.scrollW <= viewport.width, 'no horizontal document overflow');
        g.panels.forEach((r, i) => { assert.ok(r.x >= 0 && r.right <= viewport.width && r.y >= 0 && r.bottom <= viewport.height, 'panel on screen: ' + JSON.stringify(r)); assert.ok(r.scrollW <= r.clientW + 1 && (allRegions && i === 1 || r.scrollH <= r.clientH + 1), 'panel never scrolls: ' + JSON.stringify(r)); });
        if (!allRegions) for (const r of g.controls) assert.ok(r.x >= 0 && r.right <= viewport.width + .1 && r.y >= 0 && r.bottom <= viewport.height + .1, 'all controls within viewport: ' + JSON.stringify(r));
        assert.ok(g.keyHit, 'key centers hit their own button: '+JSON.stringify(g.keyMisses));
        if (viewport.width === 720) { assert.ok(Math.abs(g.panels[0].y - g.panels[1].y) < 1); assert.ok(g.panels[2].y > g.panels[0].bottom); }
        else assert.ok(g.panels.every(r => Math.abs(r.y - g.panels[0].y) < 1));
      };
      const before = await geometry(); check(before);
      await page.locator('[data-all-regions]').tap(); check(await geometry(), true);
      const allRegions = new Set(await page.locator('[data-arrival-region-list] [data-plate-choice="region"]').allTextContents());
      assert.equal(allRegions.size, 121, 'all regions come from the complete PC source, listed in the region panel (no paging)');
      await page.locator('[data-all-regions]').tap(); check(await geometry());
      const search = page.locator('#t4-rsearch');
      await search.fill('fujisan'); assert.deepEqual(await page.locator('[data-arrival-region-list] [data-plate-choice="region"]').allTextContents(), ['富士山']);
      await page.locator('[data-plate-choice="region"]').tap();
      await search.fill('not-a-region'); assert.equal(await page.locator('.t4-none').count(), 1); check(await geometry());
      await page.locator('.t4-none button').tap();
      // 英字 is a key on the small keypad: not before a first digit, letters for the 2nd / 3rd character, 123 returns.
      const english = page.locator('[data-class-key="E"]'); assert.ok(await english.isDisabled()); assert.equal(await page.locator('[data-class-key="A"]').count(), 0);
      await page.locator('[data-class-key="3"]').tap(); await english.tap(); await page.locator('[data-class-key="A"]').tap();
      await page.locator('[data-class-key="N"]').tap(); await page.locator('[data-class-key="7"]').tap();
      assert.equal(await page.evaluate(() => plateTest.get().plateParts.kind), '3A7');
      assert.ok(await page.locator('[data-class-key="7"]').isDisabled()); assert.ok(await english.isDisabled()); assert.ok(!(await page.locator('[data-class-key="B"]').isDisabled()), 'only ⌫ stays');
      await page.locator('[data-plate-choice="kana"]').filter({ hasText: /^を$/ }).tap();
      for (const key of ['1', '2', '3', '4', '5']) await page.locator(`[data-number-key="${key}"]`).tap();
      assert.equal(await page.locator('#arrival-number').inputValue(), '1234', 'number limit keeps preceding valid value');
      await page.locator('[data-back-home]').tap(); assert.equal(await page.locator('[data-arrival-discard-confirm]').count(), 1);
      await page.locator('[data-arrival-discard-cancel]').tap(); assert.equal(await page.locator('#arrival-number').inputValue(), '1234');
      await page.locator('[data-back-home]').tap(); await page.locator('[data-arrival-discard-confirm]').tap();
      assert.deepEqual(await page.evaluate(() => plateTest.get().plateParts), { region: '', kind: '', kana: '' });
      assert.equal(await page.locator('#arrival-number').inputValue(), ''); assert.deepEqual(await page.evaluate(() => plateTest.events), [{ type: 'back' }]);
      await page.locator('[data-number-key="Z"]').tap(); assert.equal(await page.locator('#arrival-number').inputValue(), '0');
      await page.locator('[data-arrival-open]').tap(); assert.equal(await page.evaluate(() => plateTest.events.filter(e => e.type === 'create').length), 1);
      assert.ok(await page.locator('[data-arrival-open]').isDisabled());
      await page.evaluate(() => plateTest.set({ status: 'create-unknown' })); assert.ok(await page.locator('[data-back-home]').isDisabled());
      assert.deepEqual(errors, []);
      if (process.env.T4_PLATE_EVIDENCE) { mkdirSync(process.env.T4_PLATE_EVIDENCE, { recursive: true }); await page.evaluate(() => plateTest.set({ status: 'idle', plate: '1234', plateParts: { region: '富士山', kind: '3A7', kana: 'を' } })); await page.screenshot({ path: join(process.env.T4_PLATE_EVIDENCE, `plate-${viewport.width}x${viewport.height}-${locale}.png`) }); }
      console.log('PASS T4 plate ' + viewport.width + 'x' + viewport.height + ' ' + locale); results.push({ viewport, locale, status: 'PASS', geometry: before });
    } finally { await context.close(); }
  }
} finally { await browser.close(); await new Promise(resolve => server.close(resolve)); }
if (process.env.T4_PLATE_EVIDENCE) writeFileSync(join(process.env.T4_PLATE_EVIDENCE, 'browser-results.json'), JSON.stringify(results, null, 2));
