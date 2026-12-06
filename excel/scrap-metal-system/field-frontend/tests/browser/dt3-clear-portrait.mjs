// One DT3 portrait CLEAR round: 10 physical single taps, real published files, synthetic API only.
// Run four times (unique LABELs); change DIGITS for one round. No device orientation changes.
// Required: DT3_DEVICE, LIVE_DIR, PLAYWRIGHT_MODULE. Optional: OUT_DIR, DIGITS, LABEL.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeFieldBackend } from './fakeFieldBackend.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const device = process.env.DT3_DEVICE;
const dist = process.env.LIVE_DIR && resolve(process.env.LIVE_DIR);
const label = process.env.LABEL || process.argv[2] || 'live-BiAiQCDU-portrait';
const digits = process.env.DIGITS || '7894561230';
const output = resolve(process.env.OUT_DIR || join(root, 'docs/acceptance/evidence/FIELD-COLLAB-T3-20261011'));
const expectedEntry = 'index-BiAiQCDU.js';
const expectedSha256 = '6ea0e2190df244426a36d7d06a7199ae097f3fdc91eea114930e3370945ffc8f';
const adb = (...args) => execFileSync('/opt/homebrew/bin/adb', ['-s', device, ...args], { timeout: 15000 });
const pause = ms => new Promise(done => setTimeout(done, ms));
const fake = createFakeFieldBackend({ startCreated: true });
const out = { label, device, started: new Date().toISOString(), digits, trials: [], abortedNonLocal: [],
  syntheticHandlerErrors: [], cleanupErrors: [], touchEvents: [] };
let server, browser, page, forwardPort, reversePort, ownOrigin, interrupted = false;
const stop = () => { interrupted = true; };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

function requireActive() { if (interrupted) throw new Error('Interrupted; closing only this test resources'); }
function screenshot() {
  const png = adb('exec-out', 'screencap', '-p');
  assert.equal(png.subarray(1, 4).toString(), 'PNG', 'DT3 screencap must return PNG');
  return { png, width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
}
async function metrics() {
  return page.evaluate(() => ({ innerWidth, innerHeight, screenWidth: screen.width, screenHeight: screen.height,
    dpr: devicePixelRatio, visualViewport: visualViewport && { width: visualViewport.width,
      height: visualViewport.height, scale: visualViewport.scale, offsetLeft: visualViewport.offsetLeft,
      offsetTop: visualViewport.offsetTop } }));
}
function nativeCandidates(xml) {
  return [...xml.matchAll(/<node\b([^>]*)>/g)].flatMap(match => {
    const attrs = Object.fromEntries([...match[1].matchAll(/([\w:-]+)="([^"]*)"/g)].map(a => [a[1], a[2]]));
    const bound = attrs.bounds?.match(/^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/);
    if (!bound || (attrs.class !== 'android.webkit.WebView'
      && attrs['resource-id'] !== 'com.android.chrome:id/compositor_view_holder')) return [];
    const [, left, top, right, bottom] = bound.map(Number);
    return [{ class: attrs.class, resourceId: attrs['resource-id'], left, top, right, bottom,
      width: right - left, height: bottom - top }];
  });
}
async function calibrate(retry=0) {
  const shot = screenshot(), view = await metrics();
  assert.ok(shot.height > shot.width && view.innerHeight > view.innerWidth,
    `T3 requires actual portrait; screenshot ${shot.width}x${shot.height}, viewport ${view.innerWidth}x${view.innerHeight}`);
  assert.ok(!view.visualViewport || (Math.abs(view.visualViewport.scale - 1) < .01
    && Math.abs(view.visualViewport.offsetLeft) < 1 && Math.abs(view.visualViewport.offsetTop) < 1),
  'Pinched or displaced viewport cannot be mapped to physical taps');
  // adb shell has no controlling tty on this DT3; /dev/tty reports no XML.
  // Use a unique owned dump and remove it even when capture fails.
  const dumpPath=`/sdcard/codex-field-clear-${Date.now()}-${process.pid}.xml`;
  let xml;try{adb('shell','uiautomator','dump',dumpPath);xml=adb('exec-out','cat',dumpPath).toString();}
  catch(error){
    (out.nativeDumpErrors ||= []).push({status:error.status,signal:error.signal,
      code:error.code,stderr:error.stderr?.toString(),stdout:error.stdout?.toString()});
    throw error;
  }
  finally{adb('shell','rm','-f',dumpPath);}
  out.nativeNodeCount=[...xml.matchAll(/<node\b/g)].length;
  const candidates = nativeCandidates(xml), scale = shot.width / view.screenWidth;
  // Only an actual UIAutomator content rectangle matching the viewport is usable. Do not infer
  // a top offset from screenshotHeight-innerHeight: that also includes Android's bottom navigation.
  const matching = candidates.filter(b => Math.abs(b.width - view.innerWidth * scale) <= 4
    && Math.abs(b.height - view.innerHeight * scale) <= 4
    && b.left >= 0 && b.top >= 0 && b.right <= shot.width && b.bottom <= shot.height);
  matching.sort((a, b) => Number(b.class === 'android.webkit.WebView') - Number(a.class === 'android.webkit.WebView'));
  out.calibration = { screenPixels: { width: shot.width, height: shot.height }, view, candidates,
    content: matching[0] || null, scale };
  if(!matching[0]&&retry===0){
    // DT3 Chrome may open its native translation bubble over this new local tab,
    // hiding the WebView from UIAutomator. Escape dismisses that setup overlay;
    // no guessed tap and no browser language/settings change are used.
    out.calibrationBeforeEscape=out.calibration;
    adb('shell','input','keyevent','KEYCODE_ESCAPE');out.nativeEscapeForCalibration=true;
    await pause(250);return calibrate(1);
  }
  assert.ok(matching[0], 'No UIAutomator content bounds match the Chrome viewport; refuse guessed tap offset. See calibration candidates.');
  const content = matching[0];
  out.calibration.topInsetPixels = content.top;
  out.calibration.bottomInsetPixels = shot.height - content.bottom;
  writeFileSync(join(output, `${label}-before.png`), shot.png);
  return { content, view, screenWidth: shot.width, screenHeight: shot.height };
}
async function physicalTap(locator, calibration) {
  requireActive();
  await locator.waitFor({ state: 'visible' });
  const target = await locator.evaluate(element => {
    const b = element.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2;
    const top = document.elementFromPoint(x, y);
    return { x, y, width: b.width, height: b.height, topmost: top === element || element.contains(top),
      hit: top && { tag: top.tagName, className: String(top.className || ''), text: top.textContent?.slice(0, 40) },
      innerWidth, innerHeight };
  });
  assert.ok(target.topmost, `Touch target is covered: ${JSON.stringify(target.hit)}`);
  assert.equal(target.innerWidth, calibration.view.innerWidth, 'Viewport width changed since native calibration');
  assert.equal(target.innerHeight, calibration.view.innerHeight, 'Viewport height changed since native calibration');
  assert.ok(target.x >= 0 && target.x < target.innerWidth && target.y >= 0 && target.y < target.innerHeight,
    'Touch center is outside the visible viewport');
  const b = calibration.content;
  const X = Math.round(b.left + target.x * b.width / target.innerWidth);
  const Y = Math.round(b.top + target.y * b.height / target.innerHeight);
  const shot = screenshot();
  assert.equal(shot.width, calibration.screenWidth, 'Physical orientation changed since native calibration');
  assert.equal(shot.height, calibration.screenHeight, 'Physical orientation changed since native calibration');
  adb('shell', 'input', 'tap', String(X), String(Y));
  return { X, Y, cssX: target.x, cssY: target.y, width: target.width, height: target.height, topmost: true };
}
async function rawWeight() {
  return page.evaluate(() => document.querySelector('[data-entry-table]')?.dataset.rawWeight ?? null);
}
async function untilRaw(value, timeout) {
  const deadline = Date.now() + timeout;
  do { requireActive(); if (await rawWeight() === value) return true; await pause(50); } while (Date.now() < deadline);
  return false;
}

try {
  assert.ok(device && dist && process.env.PLAYWRIGHT_MODULE, 'Set DT3_DEVICE, LIVE_DIR and PLAYWRIGHT_MODULE');
  assert.match(label, /^[A-Za-z0-9_.-]+$/, 'LABEL must be a simple filename');
  assert.equal([...digits].sort().join(''), '0123456789', 'Each round must have exactly one of each digit 0-9');
  mkdirSync(output, { recursive: true });
  const html = readFileSync(join(dist, 'field/index.html'), 'utf8');
  const entry = html.match(/src="\/field\/assets\/(index-[^"]+\.js)"/)?.[1];
  out.entry = entry;
  assert.equal(entry, expectedEntry, 'T3 must use the fixed published entry, not a new build');
  out.entrySha256 = createHash('sha256').update(readFileSync(join(dist, 'field/assets', entry))).digest('hex');
  assert.equal(out.entrySha256, expectedSha256, 'Published JS bytes differ from the fixed handoff asset');
  const { chromium } = createRequire(import.meta.url)(process.env.PLAYWRIGHT_MODULE);
  const mime = { '.js': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.png': 'image/png',
    '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json' };
  server = createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, 'http://local').pathname);
    if (pathname === '/prepare') {
      res.writeHead(200, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
      res.end('<title>Codex owned DT3 synthetic CLEAR test</title><p>Preparing local synthetic test</p>'); return;
    }
    const file = resolve(dist, '.' + pathname);
    const chosen = file.startsWith(dist + '/') && existsSync(file) && extname(file) ? file : join(dist, 'field/index.html');
    res.writeHead(200, { 'Content-Type': mime[extname(chosen)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    res.end(readFileSync(chosen));
  });
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  const port = server.address().port;
  ownOrigin = `http://127.0.0.1:${port}`;
  const prep = `${ownOrigin}/prepare`;
  out.ownedPrepareUrl = prep;
  out.ownedTestUrl = `${ownOrigin}/field/`;
  const reverseMappings = adb('reverse', '--list').toString().trim().split('\n');
  assert.ok(!reverseMappings.some(line => line.split(/\s+/).includes(`tcp:${port}`)), 'Random port already has an ADB reverse mapping; do not overwrite it');
  adb('reverse', `tcp:${port}`, `tcp:${port}`); reversePort = port;
  adb('shell', 'input', 'keyevent', 'KEYCODE_WAKEUP');
  adb('shell', 'am', 'start', '-W', '-a', 'android.intent.action.VIEW', '-d', prep,
    '--ez', 'create_new_tab', 'true', '--es', 'com.android.browser.application_id', `codex.field.clear.${port}`, 'com.android.chrome');
  forwardPort = adb('forward', 'tcp:0', 'localabstract:chrome_devtools_remote').toString().trim();
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${forwardPort}`);
  const pageDeadline = Date.now() + 10000;
  while (!page && Date.now() < pageDeadline) {
    requireActive(); page = browser.contexts().flatMap(c => c.pages()).find(p => p.url() === prep);
    if (!page) await pause(100);
  }
  assert.ok(page, 'Owned preparation tab was not found; do not select an unknown Chrome page');
  page.setDefaultTimeout(10000);
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === ownOrigin) return route.continue();
    out.abortedNonLocal.push({ method: route.request().method(), origin: url.origin, path: url.pathname });
    return route.abort();
  });
  await fake.install({ route: (_pattern, handler) => page.route('https://api.recycle-navi.co.jp/**', async route => {
    try { await handler(route); } catch (error) {
      out.syntheticHandlerErrors.push(String(error)); await route.abort().catch(() => {});
    }
  }) });
  await page.goto(out.ownedTestUrl);
  await page.bringToFront();
  await page.fill('input', fake.pairingCode);
  await page.click('button[type=submit]');
  await page.click('[data-visit-id] button.c-card');
  await page.waitForSelector('[data-entry-table]');
  await page.locator('[data-empty-row] .c-et-name').first().click();
  await page.click('.c-catalog-tile[data-product-id="101"]');
  await page.waitForFunction(() => document.querySelector('[data-entry-table]')?.dataset.canInput === 'true');
  assert.equal(await rawWeight(), '', 'Each round starts with a fresh blank synthetic reading');
  // Dismiss only this owned tab's native translation bubble before accessibility calibration.
  // An overlay can prevent UIAutomator from observing an idle WebView, before any trial taps.
  adb('shell','input','keyevent','KEYCODE_ESCAPE');out.nativeEscapeBeforeCalibration=true;
  await pause(250);
  const calibration = await calibrate();
  await page.evaluate(() => {
    window.__dt3ClearTouches = [];
    for (const type of ['pointerdown', 'pointerup', 'touchstart', 'touchend', 'click'])
      document.addEventListener(type, event => {
        const key = event.target.closest?.('.c-key');
        if (key) window.__dt3ClearTouches.push({ type, key: key.textContent.trim(), time: performance.now(),
          x: event.clientX ?? event.changedTouches?.[0]?.clientX, y: event.clientY ?? event.changedTouches?.[0]?.clientY });
      }, true);
  });
  const clear = page.locator('.c-et-right .c-key[data-clear]');
  for (const [i, digit] of [...digits].entries()) {
    requireActive();
    const digitTap = await physicalTap(page.locator('.c-et-right .c-key').filter({ hasText: new RegExp(`^${digit}$`) }), calibration);
    const digitOk = await untilRaw(digit, 4000);
    const clearTap = await physicalTap(clear, calibration);
    const rawBecameEmpty = await untilRaw('', 2500);
    const clearOk = digitOk && rawBecameEmpty;
    out.trials.push({ i: i + 1, digit, digitOk, clearOk, rawBecameEmpty, digitTap, clearTap, rawAfter: await rawWeight() });
    console.log(`${label} #${i + 1}: digit ${digit} ${digitOk ? 'OK' : 'MISS'}; single-tap CLEAR ${clearOk ? 'OK' : 'MISS'}`);
    // Do not silently retry or count an already-empty reading as a successful CLEAR.
    assert.ok(digitOk && clearOk, 'Physical single-tap trial failed; stop this round without retry');
  }
  out.touchEvents = await page.evaluate(() => window.__dt3ClearTouches);
  assert.equal(out.trials.length, 10);
  assert.equal(fake.unhandled.length, 0, 'Synthetic backend received an unsupported route');
  assert.equal(out.syntheticHandlerErrors.length, 0, 'Synthetic backend failed to handle a request');
  out.passed = true;
} catch (error) {
  out.error = String(error.stack || error);
  process.exitCode = 1;
  console.error(out.error);
} finally {
  out.clearMisses = out.trials.filter(t => !t.clearOk).length;
  out.digitMisses = out.trials.filter(t => !t.digitOk).length;
  out.syntheticRequestCount = fake.requests.length;
  out.syntheticRequestsByPath = Object.fromEntries([...new Set(fake.requests.map(r => r.path))]
    .map(path => [path, fake.requests.filter(r => r.path === path).length]));
  out.syntheticUnhandled = [...fake.unhandled];
  const cleanup = async (name, action) => { try { await action(); } catch (error) { out.cleanupErrors.push({ name, error: String(error) }); process.exitCode = 1; } };
  // Nested finally ensures even an output-write failure cannot skip resource cleanup.
  try {
    if (page && ownOrigin && new URL(page.url()).origin === ownOrigin) {
      await cleanup('owned-touch-log', async () => { out.touchEvents = await page.evaluate(() => window.__dt3ClearTouches || []); });
      await cleanup('owned-after-screenshot', async () => { await page.bringToFront(); writeFileSync(join(output, `${label}-after.png`), screenshot().png); });
    }
  } finally {
    if (page) await cleanup('owned-page', () => page.close());
    // connectOverCDP attaches to existing Chrome; close here disconnects its CDP transport.
    // Never close the shared browser context or issue Browser.close / force-stop via raw CDP / ADB.
    if (browser) await cleanup('cdp-disconnect', () => browser.close());
    if (forwardPort) await cleanup('owned-forward', () => adb('forward', '--remove', `tcp:${forwardPort}`));
    if (reversePort) await cleanup('owned-reverse', () => adb('reverse', '--remove', `tcp:${reversePort}`));
    if (server?.listening) await cleanup('owned-http-server', () => new Promise((done, reject) => server.close(error => error ? reject(error) : done())));
    out.finished = new Date().toISOString();
    if (out.error || out.trials.length !== 10 || out.clearMisses || out.digitMisses || out.cleanupErrors.length) process.exitCode = 1;
    out.passed = out.passed === true && process.exitCode !== 1;
    try { mkdirSync(output, { recursive: true }); writeFileSync(join(output, `${label}.json`), JSON.stringify(out, null, 2)); }
    catch (error) { process.exitCode = 1; console.error(`Result write failed after cleanup: ${error}`); }
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
    console.log(`${label}: ${out.passed ? 'PASS' : 'FAIL'}, trials=${out.trials.length}/10, clearMisses=${out.clearMisses}, digitMisses=${out.digitMisses}, syntheticRequests=${out.syntheticRequestCount}`);
  }
}
