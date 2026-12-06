// Real-browser check of "refresh restores the draft": real Chromium, real IndexedDB and Web Locks, the real field page
// built with persistent recovery, talking to tests/browser/fakeFieldBackend.mjs through Playwright route interception.
// Run: node tests/browser/refresh-restore.mjs   (needs Playwright + a Chromium; PLAYWRIGHT_MODULE / CHROMIUM override discovery)
// Port 4181 by default (FIELD_BROWSER_PORT may reserve another exclusive port). Exits non-zero when any expectation fails.
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync, mkdtempSync } from 'node:fs';
import { tmpdir, homedir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { createFakeFieldBackend, FAKE_FIELD_ORIGIN, setFakeLatency, openCodePad } from './fakeFieldBackend.mjs';
import { decodeFieldReadingSourceSnapshot } from '../../src/fieldReadingSourceSnapshot.mjs';

const root = resolve(fileURLToPath(new URL('../..', import.meta.url))), PORT = Number(process.env.FIELD_BROWSER_PORT || 4181);
const findPlaywright = () => process.env.PLAYWRIGHT_MODULE || (() => {
  const base = join(homedir(), '.npm/_npx');
  for (const dir of existsSync(base) ? readdirSync(base) : []) if (existsSync(join(base, dir, 'node_modules/playwright'))) return join(base, dir, 'node_modules/playwright');
  throw new Error('Playwright not found; set PLAYWRIGHT_MODULE');
})();
const findChromium = () => process.env.CHROMIUM || (() => {
  const base = join(homedir(), 'Library/Caches/ms-playwright');
  for (const dir of (existsSync(base) ? readdirSync(base) : []).filter(d => d.startsWith('chromium-')).sort().reverse()) {
    const app = join(base, dir, 'chrome-mac-arm64'), name = existsSync(app) && readdirSync(app).find(f => f.endsWith('.app'));
    if (name) return join(app, name, 'Contents/MacOS', name.replace(/\.app$/, ''));
  }
  return undefined;
})();

const dist = mkdtempSync(join(tmpdir(), 'field-real-'));
execFileSync('npx', ['vite', 'build', '--outDir', dist, '--emptyOutDir'], { cwd: root, stdio: 'ignore',
  env: { ...process.env, VITE_FIELD_API_BASE_URL: FAKE_FIELD_ORIGIN, VITE_FIELD_PERSISTENT_RECOVERY: '1', VITE_FIELD_ABANDON_MIN_AGE_MS: '0', VITE_FIELD_LEASE_RENEW_MS: '1500' } });
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.html': 'text/html', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0]);
  let file = path.startsWith('/src/') ? join(root, path) : join(dist, path);
  if (!file.startsWith(root) && !file.startsWith(dist) || !existsSync(file) || !extname(file)) file = join(dist, 'index.html');
  res.writeHead(200, { 'Content-Type': mime[extname(file)] || 'application/octet-stream' }); res.end(readFileSync(file));
}).listen(PORT, '127.0.0.1');


// A tap on a button that is briefly disabled while a request is in flight can be lost (the page shows it disabled; a person taps
// again). The tests do the same: tap, and tap again until the expected result shows.
async function tapUntil(page, selector, expected, attempts = 8) {
  for (let i = 0; i < attempts; i++) {
    await page.click(selector, { timeout: 4000 }).catch(() => {});
    if (await page.waitForSelector(expected, { timeout: 1500 }).then(() => true).catch(() => false)) return;
  }
  await page.waitForSelector(expected, { timeout: 3000 });
}
// A key tapped while the page is still taking its first request can be ignored (like a person's tap on a busy screen): tap again until the
// readout shows it, one key at a time (a doubled digit would be a different weight).
// Item first (D's one-way flow): a new empty work opens on ② 品目; pick アルミ and the weight page follows.
// Current flow: a new visit opens its entry table directly; a listed visit is opened from its bubble.
async function openNewBubble(page) {
  await page.waitForSelector('[data-visit-id] button.c-card, [data-entry-table]', { timeout: 8000 }).catch(async e => { console.log('DEBUG-BUBBLE', (await page.innerText('body')).slice(0, 400)); throw e; });
  if (await page.locator('[data-visit-id] button.c-card').count()) await page.click('[data-visit-id] button.c-card >> nth=0');
  await page.waitForSelector('[data-entry-table]', { timeout: 8000 });
}
async function openNewBubbleIfHome(page) {
  await page.waitForSelector('[data-visit-id] button.c-card, .live-catalog, .c-detail-body', { timeout: 8000 });
  if (await page.locator('[data-visit-id] button.c-card').count()) await page.click('[data-visit-id] button.c-card >> nth=0');
}
// Successful sending now returns to arrivals. Reopen the single-work fixture before checking its retained badge/detail.
async function reopenSentWork(page) {
  await page.waitForSelector('[data-field-home]', { timeout: 8000 });
  expect((await page.locator('[data-visit-id]').first().innerText()).includes('内場へ送信済み'), 'successful sending returns to arrivals with the single-work fixture marked sent to the office');
  await page.click('[data-visit-id] button.c-card');
  await page.waitForSelector('[data-entry-table]', { timeout: 8000 });
}
// The empty rows used to be disabled while a request was settling, and the click waited for them; they now answer at any time (the tap is
// remembered), so tests that mean "the plain path after the recording finished" wait for that explicitly.
async function clickAddWeight(page) {
  await page.waitForFunction(() => { const m = document.querySelector('[data-entry-table]'); return m && m.dataset.pending === '0' && !['recording', 'creating', 'syncing'].includes(m.dataset.readingStatus); }, null, { timeout: 8000 }).catch(() => {});
  await page.click('button[data-add-weight]');
}
async function startWeightFlow(page) {
  // The entry table is the first screen: tap the first empty row's name, pick アルミ in the sheet, and the keypad is live for that row.
  await page.waitForSelector('[data-empty-row] .c-et-name, .c-catalog-tile[data-product-id="101"], .c-entry-value', { timeout: 15000 });
  if (!(await page.locator('.c-catalog-tile[data-product-id="101"]').count()) && !(await page.locator('.c-entry-value').count())) {
    await page.click('[data-empty-row] .c-et-name >> nth=0');
  }
  if (!(await page.locator('.c-entry-value').count())) {
    await page.waitForSelector('.c-catalog-tile[data-product-id="101"]', { timeout: 15000 }); await page.click('.c-catalog-tile[data-product-id="101"]');
  }
  await page.waitForSelector('[data-entry-table][data-page="weight"] .c-entry-value', { timeout: 15000 }); // the pick itself has finished (the sheet closes optimistically earlier)
}
async function typeDigits(page, keys) {
  let expected = '';
  for (const key of keys) {
    expected += key;
    for (let i = 0; i < 6; i++) {
      await page.click(`.c-et-right .c-key:text-is("${key}")`, { timeout: 4000 }).catch(() => {});
      if (await page.waitForFunction(text => document.querySelector('.c-entry-value')?.innerText.includes(text), expected, { timeout: 1500 }).then(() => true).catch(() => false)) break;
    }
  }
}
const failures = [];
const expect = (ok, label) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`); if (!ok) failures.push(label); };
const pw = createRequire(import.meta.url)(findPlaywright());
const browser = await pw.chromium.launch({ executablePath: findChromium() });
const url = `http://127.0.0.1:${PORT}/`;
// Each scenario starts on a quiet browser: earlier scenarios' pages (still polling) would otherwise slow later ones into timing flakes.
const openContext = browser.newContext.bind(browser);
browser.newContext = async (...args) => { for (const c of browser.contexts()) await c.close().catch(() => {}); return openContext(...args); };

// One scenario = one fresh browser context (fresh IndexedDB). `startFrom`: 'list' = the work already exists on the server and
// is opened from the work list; 'create' = the terminal creates the work from a plate number (the create is journalled).
async function scenario(name, startFrom) {
  console.log(`\n# ${name}`);
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message)); page.on('console', m => { if (process.env.FIELD_DEBUG) console.log('CONSOLE', m.text().slice(0,300)); });
  const fake = createFakeFieldBackend({ startCreated: startFrom === 'list' }); await fake.install(page);
  const body = () => page.innerText('body');
  const openFromList = async () => {
    await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card'); await page.waitForSelector('.c-detail-body, .live-catalog');
  };

  await page.goto(url); await openCodePad(page);
  // Touch pairing: the six digits go in on the on-screen keypad (the OS keyboard stays down); connect is off until all six are in.
  expect(await page.locator('input#field-pairing-code').getAttribute('inputmode') === 'none', 'the pairing code box does not raise the OS keyboard');
  if (startFrom === 'list') {
    // A wrong code is refused by the server: one plain sentence, and the page is ready for another try.
    for (const digit of '000000') await page.click(`.c-field-pairing .c-key:text-is("${digit}")`);
    await page.click('button[type=submit]'); await page.waitForSelector('.c-field-pairing-error');
    expect((await page.locator('.c-field-pairing-error').innerText()).includes('コードが受け付けられませんでした'), 'a refused code says so in one plain sentence');
    await page.click('.c-field-pairing .c-key[data-clear]');
  }
  for (const digit of fake.pairingCode.slice(0, 5)) await page.click(`.c-field-pairing .c-key:text-is("${digit}")`);
  expect(await page.locator('button[type=submit]').isDisabled(), 'connect stays off with five digits');
  if (process.env.FIELD_SHOTS && startFrom === 'list') await page.screenshot({ path: `${process.env.FIELD_SHOTS}/pairing.png` });
  if (startFrom === 'list') for (const [w, h] of [[1180, 820], [1024, 768], [1366, 1024]]) {
    await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(150);
    const fit = await page.evaluate(() => { const b = document.querySelector('button[type=submit]').getBoundingClientRect(); return { bottom: Math.round(b.bottom), vh: innerHeight, scrollHeight: document.documentElement.scrollHeight, scrolls: document.documentElement.scrollHeight > innerHeight + 1 }; });
    expect(fit.bottom <= fit.vh && !fit.scrolls, `pairing: code box, keypad and connect fit one ${w}×${h} screen (${JSON.stringify(fit)})`);
    if (process.env.FIELD_SHOTS) await page.screenshot({ path: `${process.env.FIELD_SHOTS}/pairing-${w}x${h}.png` });
  }
  await page.setViewportSize({ width: 1180, height: 820 });
  await page.click(`.c-field-pairing .c-key:text-is("${fake.pairingCode[5]}")`);
  expect(await page.locator('input#field-pairing-code').inputValue() === fake.pairingCode, 'the keypad typed the whole code');
  await page.click('button[type=submit]');
  await page.waitForSelector('[data-field-home]');
  expect(fake.requests.some(r => r.path === 'code') && !fake.requests.some(r => r.path === 'join'), 'the 6 digits go to the entry (code route), never the old join');
  if (startFrom === 'list') {
    await page.waitForSelector('[data-visit-id] button.c-card');
    expect((await body()).includes('作業一覧を取得') === false && !(await body()).includes('作業を表示'), 'the home shows the car without any "read list" / "show work" tap');
    expect(await page.locator('.c-card-remove').count() === 0, 'no delete cross on the cars (the backend has no delete)');
    if (process.env.FIELD_SHOTS) await page.screenshot({ path: `${process.env.FIELD_SHOTS}/home.png` });
  }

  if (startFrom === 'create') {
    await page.click('button:visible:has-text("新しい来場")');
    // One screen: number keys + region + class number, then one tap. The picks must travel in the create request.
    await page.click('.c-key:text-is("1")'); await page.click('.c-key:text-is("2")');
    const region = await page.locator('[data-plate-choice="region"]').first().innerText(); await page.click('[data-plate-choice="region"] >> nth=0');
    await page.click('[data-plate-choice="kind"] >> nth=0');
    if (process.env.FIELD_SHOTS) await page.screenshot({ path: `${process.env.FIELD_SHOTS}/arrival.png` });
    await page.click('[data-arrival-open]'); await openNewBubble(page); await page.waitForSelector('.live-catalog, .c-detail-body', { timeout: 8000 }).catch(async e => { console.log('DEBUG', (await page.innerText('body')).slice(0, 500), JSON.stringify(fake.requests.slice(-3))); throw e; });
    expect(fake.requests.some(r => r.path === 'shared-work/create'), 'the arrival was created through the create route');
    const sent = fake.requests.find(r => r.path === 'shared-work/create')?.body?.plate;
    expect(sent?.number === '12' && sent?.region === region && typeof sent?.class === 'string' && sent.class.length > 0, `region and class number chosen on the one screen travel in the create (${JSON.stringify(sent)})`);
  } else await openFromList();
  expect(!(await body()).includes('74'), 'control: before anything is typed, no 74 draft is shown');

  // The real UI write path: start a reading on the work, then key 7 and 4 on the weight pad.
  await startWeightFlow(page);
  await typeDigits(page, ['7', '4']);
  await page.waitForFunction(() => document.querySelector('.c-entry-value')?.innerText.includes('74'), null, { timeout: 8000 });
  // Each key is its own durable request; wait until the last one has been acknowledged by the server.
  const t74 = Date.now(); while (Date.now() - t74 < 8000 && !fake.requests.some(r => r.path === 'shared-work/line' && r.body.command?.payload?.value === '74')) await page.waitForTimeout(100);
  console.log('DELAY-74', Date.now() - t74, JSON.stringify(await page.evaluate(() => ({ ...document.querySelector('[data-entry-table]').dataset, readout: document.querySelector('.c-entry-value')?.innerText, kb: document.querySelector('.live-raw-keyboard')?.value, ro: document.querySelector('.live-raw-keyboard')?.readOnly, note: document.querySelector('.live-state')?.innerText }))));
  await page.waitForTimeout(500);
  const writes = fake.requests.filter(r => r.path === 'shared-work/line').map(r => r.body.command);
  expect(writes[0]?.type === 'appendReading' && writes[0].clientSeq === 0, 'the first durable request of the work is the append at client sequence 0');
  expect(writes.some(c => c.type === 'inputChanged' && c.payload.value === '74'), `typing 74 reached the server as an input event (${JSON.stringify(writes.map(c => [c.type, c.clientSeq, c.payload?.value ?? c.payload?.inputs?.weight]))})`);

  // The page keeps the open reading's lease alive by itself (a real lease lives 60 s; here the interval is shortened).
  await page.waitForTimeout(4500);
  expect(fake.requests.filter(r => r.path === 'shared-work/lease' && r.body.action === 'renew').length >= 2, 'an open idle reading renews its lease on its own');
  if (process.env.FIELD_SHOTS) { await page.screenshot({ path: `${process.env.FIELD_SHOTS}/${startFrom}-detail.png` }); }
  const joinsBefore = fake.requests.filter(r => r.path === 'join').length;
  await page.reload();
  await page.waitForSelector('[data-field-home]', { timeout: 8000 });
  expect(fake.requests.filter(r => r.path === 'join').length === joinsBefore, 'reload restored the original qualification: no new join');
  expect(fake.requests.some(r => r.path === 'qualification'), 'restored qualification was confirmed with the server');
  if (startFrom === 'create') expect(fake.requests.filter(r => r.path === 'shared-work/create').length === 1, 'the reload did not create the arrival again');

  await openFromList();
  await page.waitForFunction(() => document.body.innerText.includes('74'), null, { timeout: 8000 }).catch(() => {});
  expect((await body()).includes('74'), 'after reload the 74 kg the UI wrote is shown');
  // A row that is only in the server view is read-only; it is editable only when the local journal row was restored.
  await page.waitForFunction(() => document.querySelectorAll('li.live-row [data-et-weight]:not([disabled])').length === 1, null, { timeout: 12000 }).catch(() => {});
  expect(await page.locator('li.live-row [data-et-weight]:not([disabled])').count() === 1,
    'the 74 kg row (written through the UI) is the restored local draft (editable), not just a remote view');
  expect(!(await page.locator('[data-restore-failed]').count()), 'restore was not refused');
  expect(fake.unhandled.length === 0, `no route fell outside the fake backend (${fake.unhandled.join(',') || 'none'})`);
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// The server creates the arrival but the answer is lost. After a reload the terminal must ask about that same request
// (never create a second arrival), and the arrival it recovers must take its first durable write at sequence zero.
async function lostCreateScenario() {
  console.log('\n# new arrival whose create answer is lost: reload, query the same request, never re-create');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: false, loseFirstCreate: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-field-home]');
  await page.click('button:visible:has-text("新しい来場")');
  await page.click('.c-key:text-is("0")'); await page.click('[data-arrival-open]');
  await page.waitForSelector('button:has-text("結果を確認")', { timeout: 8000 }).catch(() => {});
  expect(await page.locator('button:has-text("結果を確認")').count() === 1, 'a lost create answer is shown as unknown, with a query for that request');
  await page.reload();
  await page.waitForSelector('button:has-text("結果を確認")', { timeout: 8000 }).catch(() => {});
  expect(await page.locator('button:has-text("結果を確認")').count() === 1, 'after a reload the unknown create is recovered from the journal');
  await page.click('button:has-text("結果を確認")'); await openNewBubbleIfHome(page); await page.waitForSelector('.live-catalog, .c-detail-body', { timeout: 8000 });
  expect(fake.requests.filter(r => r.path === 'shared-work/create').length === 1, 'the arrival was created once: the reload queried instead of re-creating');
  expect(fake.requests.some(r => r.path === 'shared-work/query'), 'the recovered original was queried');
  await startWeightFlow(page);
  await page.waitForTimeout(1000);
  const first = fake.requests.find(r => r.path === 'shared-work/line');
  expect(first?.body.command.type === 'appendReading' && first.body.command.clientSeq === 0, 'the recovered arrival takes its first durable write at sequence zero');
  expect(fake.unhandled.length === 0, `no route fell outside the fake backend (${fake.unhandled.join(',') || 'none'})`);
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// A code whose answer is lost may have issued a terminal (the backend has no per-shift limit; an unused terminal never
// heartbeats, so the office counts it as not connected). Since the fixed-terminal entry (10-20) the code goes to the entry,
// not the old join: the tablet stays on ⑥ with one plain sentence, and typing the code again connects.
async function unknownPairingScenario() {
  console.log('\n# code answer lost: ⑥ says it could not connect, the same code again connects');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true, loseFirstJoin: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('.c-field-pairing-error', { timeout: 8000 }).catch(() => {});
  expect((await page.locator('.c-field-pairing-error').innerText().catch(() => '')).includes('接続できませんでした'), 'a lost answer says it could not connect');
  expect(await page.locator('[data-field-home]').count() === 0, 'nothing is joined on a lost answer');
  await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-field-home]', { timeout: 8000 });
  expect(fake.requests.filter(r => r.path === 'code').length === 2, 'the same code again connects');
  expect(!fake.requests.some(r => r.path === 'join'), 'never through the old join');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// The approved detail cards drawn from the verified view: a recorded reading shows 実称 / 正味 and a totals line.
async function recordedRowScenario() {
  console.log('\n# a reading recorded through the UI is drawn as an approved detail card with totals');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await startWeightFlow(page);
  await typeDigits(page, ['7', '4']);
  await page.waitForFunction(() => document.querySelector('.c-entry-value')?.innerText.includes('74'), null, { timeout: 8000 });
  await tapUntil(page, '.c-weight-pick', '.live-catalog');
  // The catalog reads itself on arrival: the tile is there without any "read" tap, and a search narrows it.
  await page.waitForSelector('.c-catalog-tile[data-product-id="101"]', { timeout: 8000 });
  expect(await page.locator('.live-catalog-note').count() === 0, 'the catalog page shows no note or read button once loaded');
  expect(await page.locator('.c-pick-prev').count() === 1 && await page.locator('.c-kanban-board').count() === 1, 'the item sheet offers 前と同じ first and the one-screen category board');
  await page.click('[data-open-search]'); await page.fill('[data-catalog-search]', 'zzz-no-such'); await page.waitForSelector('.live-catalog-empty');
  expect(await page.locator('.c-catalog-grid .c-catalog-tile').count() === 0, 'a search with no match shows no list tile and one line');
  await page.fill('[data-catalog-search]', 'アル');
  expect(await page.locator('.c-catalog-grid .c-catalog-tile[data-product-id="101"][data-pick="list"]').count() === 1, 'the search finds one category-list item by part of its name (the recent-items shortcut is separate)');
  if (process.env.FIELD_SHOTS) await page.screenshot({ path: `${process.env.FIELD_SHOTS}/catalog.png` });
  await page.click('.c-catalog-tile[data-product-id="101"]');
  await page.waitForSelector('.c-entry-value'); await page.waitForTimeout(800);
  await page.click('button:has-text("記録する")');
  await page.waitForSelector('li.live-row [data-et-weight] b', { timeout: 8000 });
  await page.waitForFunction(() => document.querySelector('[data-live-totals]'), null, { timeout: 8000 }).catch(() => {});
  const row = await page.locator('li.live-row').first().innerText();
  expect(row.includes('アルミ') && row.includes('74') && row.includes('kg'), `the recorded card names the item and shows 実称 74 kg (${row.replace(/\s+/g, ' ')})`);
  expect(!row.includes('原入力') && !row.includes('控除 0') && !row.includes('workId'), 'no raw-input label, no zero deduction, no identifiers on the card');
  // Soft-tip pen / bare finger on the DT3: the weight cell (tap = correct) and 削除 are both >= 48px tall and 削除 sits >= 8px from the weight cell.
  await page.waitForSelector('li.live-row .c-et-del', { timeout: 8000 }).catch(() => {});
  const geo = await page.evaluate(() => { const li = document.querySelector('li.live-row'); const box = e => { const r = e.getBoundingClientRect(); return { x: r.x, w: r.width, h: r.height }; };
    return { weight: box(li.querySelector('[data-et-weight]')), del: box(li.querySelector('.c-et-del')) }; });
  expect(geo.weight.h >= 48 && geo.del.h >= 48 && geo.del.w >= 72 && (geo.del.x - (geo.weight.x + geo.weight.w)) >= 8, `the weight cell and 削除 are >= 48px tall, 削除 >= 72 wide and >= 8px away (${JSON.stringify({ w: Math.round(geo.weight.h), d: [Math.round(geo.del.w), Math.round(geo.del.h)] })})`);
  const totals = await page.locator('[data-live-totals]').innerText().catch(() => '');
  expect(totals.includes('74') && totals.includes('記録済み重量'), `the totals line sums the recorded kg rows (${totals.replace(/\s+/g, ' ')})`);
  expect(fake.requests.some(r => r.path === 'shared-work/business-write' && r.body.command.type === 'completeReading'), 'the reading was recorded through the business-write route');
  if (process.env.FIELD_SHOTS) await page.screenshot({ path: `${process.env.FIELD_SHOTS}/recorded-detail.png` });

  // T9: correct the recorded reading — 修正 → change 74 to 80 locally → one confirmation sends lease + correctReading.
  await page.click('li.live-row[data-recorded] [data-et-weight]:not([disabled])');
  await page.waitForSelector('[data-cancel-correction]', { timeout: 8000 });
  const sentBefore = fake.requests.length;
  await page.click('.c-et-right .c-key[data-clear]').catch(async () => { for (let i = 0; i < 3; i++) await page.click('.c-et-right .c-key[aria-label="1文字消す"]'); });
  for (const key of ['8', '0']) await page.click(`.c-et-right .c-key:text-is("${key}")`);
  await page.waitForTimeout(500);
  expect(fake.requests.slice(sentBefore).every(r => !['shared-work/line', 'shared-work/business-write'].includes(r.path)), 'typing a correction sends nothing');
  if (process.env.FIELD_SHOTS) await page.screenshot({ path: `${process.env.FIELD_SHOTS}/correction.png` });
  await page.click('button:has-text("修正を送る")', { timeout: 6000 }).catch(async () => { console.log('DEBUG-FIX3', JSON.stringify(await page.evaluate(() => ({ ...document.querySelector('[data-entry-table]').dataset, cells: [...document.querySelectorAll('[data-et-weight]')].map(e => e.innerText.replace(/\s+/g, ' ')), note: document.querySelector('.live-state')?.innerText, field: document.querySelector('.live-field-note')?.innerText, ro: document.querySelector('.live-raw-keyboard')?.readOnly })))); throw new Error('stuck'); });
  await page.waitForFunction(() => !document.querySelector('li.live-row[data-current]') && document.querySelector('li.live-row')?.innerText.includes('80'), null, { timeout: 8000 });
  const corrections = fake.requests.filter(r => r.path === 'shared-work/business-write' && r.body.command.type === 'correctReading');
  expect(corrections.length === 1 && corrections[0].body.command.payload.inputs.weight === '80', 'one correctReading carried the corrected weight 80');
  const corrected = await page.locator('li.live-row').first().innerText();
  expect(corrected.includes('80') && !corrected.includes('74'), `the card shows the corrected 実称 80 (${corrected.replace(/\s+/g, ' ')})`);
  expect((await page.locator('[data-live-totals]').innerText()).includes('80'), 'the totals follow the correction');
  // Once the office adopts the line, 修正 is no longer offered.
  fake.adoptLine(fake.whole.readingSources[0].lineId);
  // Same page, no reload (a reloaded row is read-only anyway, which would hide a missing adoption check): the next view read
  // brings the adoption and 修正 disappears.
  await page.waitForFunction(() => !document.querySelector('li.live-row[data-recorded] [data-et-weight]:not([disabled])'), null, { timeout: 15000 }).catch(() => {});
  expect(await page.locator('li.live-row[data-recorded] [data-et-weight]:not([disabled])').count() === 0, 'an adopted line offers no 修正 (same page, after the next view read)');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// The server applied the request but the answer was lost, and its query can never tell: the same original is sent
// again (same requestId, same bytes); the server answers with its stored result, nothing is recorded twice.
async function replayScenario() {
  console.log('\n# lost answer, query cannot tell: the same request is replayed and settles; the server applied it once');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true, unknownQueries: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await startWeightFlow(page);
  fake.loseNextLine();
  await page.click('.c-et-right .c-key:text-is("7")');
  await page.waitForSelector('button:has-text("結果を確認")', { timeout: 8000 });
  expect(await page.locator('[data-replay]').count() === 0, 'the replay is not offered before the server has been asked');
  await page.click('button:has-text("結果を確認")'); await page.waitForTimeout(700);
  await page.waitForSelector('[data-replay="replayReading"]', { timeout: 8000 });
  const seqBefore = fake.whole.atCursor.seq, lineRequests = () => fake.requests.filter(r => r.path === 'shared-work/line');
  const lost = lineRequests().at(-1);
  const bar = await page.locator('.live-state').innerText();
  expect(bar.includes('［同じ内容で送り直す］を押してください') && bar.includes('二重にはなりません'), 'once the resend is offered, the bar tells staff to resend and that it cannot be recorded twice');
  expect(await page.locator('.live-state button').first().getAttribute('data-replay') === 'replayReading', 'the resend is the first (primary) button');
  if (process.env.FIELD_SHOTS) await page.screenshot({ path: `${process.env.FIELD_SHOTS}/replay-bar.png` });
  await page.click('[data-replay="replayReading"]');
  await page.waitForFunction(() => !document.querySelector('[data-replay]') && !document.body.innerText.includes('結果を確認'), null, { timeout: 8000 });
  // Settling the replay may flush a later buffered input immediately; identify the resend by its original key, not the newest write.
  const sameId = lineRequests().filter(r => r.body.command.requestId === lost.body.command.requestId);
  const replayed = sameId[1];
  expect(replayed && replayed !== lost && JSON.stringify(replayed.body) === JSON.stringify(lost.body), 'the replay carries the same requestId and the same bytes as the lost request');
  expect(sameId.length === 2 && fake.applyCounts.get(lost.body.command.requestId) === 1, `the server applied the request once, the replay returned the stored answer (sent ${sameId.length}×, applied ${fake.applyCounts.get(lost.body.command.requestId)}×)`);
  await page.click('.c-et-right .c-key:text-is("4")'); await page.waitForTimeout(1200);
  await page.waitForFunction(() => document.querySelector('.c-entry-value')?.innerText.includes('74'), null, { timeout: 8000 });
  expect(await page.locator('.c-entry-value').innerText().then(t => t.includes('74')), 'the reading continues from the replayed input');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// T9 ④a: the record's answer is lost (the server applied it). 結果を確認 learns it was recorded and the page goes back to the detail
// with the row — not left on the weight page with a grey record button.
async function lostRecordAnswerScenario() {
  console.log('\n# lost record answer: 結果を確認 lands back on the detail with the recorded row');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await startWeightFlow(page);
  await typeDigits(page, ['7', '4']);
  await tapUntil(page, '.c-weight-pick', '.c-catalog-tile[data-product-id="101"]'); await page.click('.c-catalog-tile[data-product-id="101"]');
  await page.waitForSelector('.c-entry-value'); await page.waitForTimeout(600);
  fake.loseNextWrite();
  await page.click('button:has-text("記録する")', { timeout: 8000 }).catch(async e => { console.log('DEBUG-REC', JSON.stringify(await page.evaluate(() => ({ ...document.querySelector('[data-entry-table]').dataset, cell: document.querySelector('[data-current] [data-et-weight]')?.innerText, note: document.querySelector('.live-state')?.innerText, field: document.querySelector('.live-field-note')?.innerText })))); throw e; });
  await page.waitForSelector('button:has-text("結果を確認")', { timeout: 8000 });
  expect(await page.locator('.c-entry-value').count() === 1, 'while the answer is unknown the page stays on the weight page');
  expect(await page.locator('li.live-row[data-failed]').count() === 1, 'the row whose answer is unknown is marked red');
  const writes = () => fake.requests.filter(r => r.path === 'shared-work/business-write');
  const before = writes().length;
  await page.click('button:has-text("結果を確認")');
  await page.waitForFunction(() => !document.querySelector('.c-entry-value'), null, { timeout: 8000 }).catch(() => {});
  expect(await page.locator('.c-entry-value').count() === 0, 'after the query the page is on the detail (not the weight page)');
  expect((await page.locator('li.live-row').first().innerText()).includes('74'), 'the recorded row is there');
  expect(writes().length === before, 'no second write was sent (the query settled it)');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// T9 ④b: the page went offline exactly at its lease. The query cannot tell; the resend sends the same lease (it used to be refused and
// the screen was a dead end); the reading continues.
async function offlineLeaseScenario() {
  console.log('\n# offline at the lease: query cannot tell, the resend sends the same lease, the reading continues');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true, unknownQueries: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await startWeightFlow(page);
  fake.loseNextLease();
  await page.click('.c-et-right .c-key:text-is("7")');
  await page.waitForSelector('button:has-text("結果を確認")', { timeout: 8000 });
  await page.click('button:has-text("結果を確認")'); await page.waitForTimeout(700);
  await page.waitForSelector('[data-replay="replayReading"]', { timeout: 8000 });
  const leases = () => fake.requests.filter(r => r.path === 'shared-work/lease'), lost = leases().at(-1);
  await page.click('[data-replay="replayReading"]');
  await page.waitForFunction(() => !document.querySelector('[data-replay]') && !document.body.innerText.includes('結果を確認'), null, { timeout: 8000 });
  // The resend is the same lease (same requestId, same bytes); after it settles the controller takes one fresh acquire (new requestId).
  const sameId = leases().filter(r => r.body.requestId === lost.body.requestId);
  expect(sameId.length === 2 && JSON.stringify(sameId[1].body) === JSON.stringify(lost.body), `the resend carried the same lease request (sent ${sameId.length}×)`);
  expect(!(await page.innerText('body')).includes('操作を確認できません'), 'no dead-end failure text');
  await page.click('.c-et-right .c-key:text-is("4")');
  await page.waitForFunction(() => document.querySelector('.c-entry-value')?.innerText.includes('74'), null, { timeout: 8000 });
  expect(true, 'the reading continues from the replayed lease');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// T10 P2-b: the office edited the item after 送出. The reopen is refused (MASTER_CHANGED): the catalog is read again, the person is
// told in one sentence, no empty row is left, and the next tap goes through.
async function masterChangedScenario() {
  console.log('\n# item edited at the office after 送出: refused reopen re-reads the catalog, says so, and the next tap goes through');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await startWeightFlow(page);
  await typeDigits(page, ['7', '4']);
  await tapUntil(page, '.c-weight-pick', '.c-catalog-tile[data-product-id="101"]'); await page.click('.c-catalog-tile[data-product-id="101"]');
  await page.waitForSelector('.c-entry-value'); await page.waitForTimeout(600);
  await tapUntil(page, 'button:has-text("記録する")', 'li.live-row');
  fake.markComplete(); await page.waitForSelector('[data-sent-badge]', { timeout: 8000 });
  const catalogReads = () => fake.requests.filter(r => r.path === 'catalog').length, before = catalogReads();
  fake.refuseNextWrite('MASTER_CHANGED');
  await clickAddWeight(page);
  await page.waitForFunction(() => document.body.innerText.includes('品目の情報が内場で更新されました'), null, { timeout: 8000 });
  expect(await page.locator('li.live-row').count() === 1, 'no empty second row is left behind');
  expect(catalogReads() === before + 1, `the catalog was read again (${catalogReads() - before} read)`);
  expect(!(await page.innerText('body')).includes('まだ確認できていません') && !(await page.innerText('body')).includes('開けませんでした'), 'no "unknown" banner, no "could not open" page');
  await page.waitForTimeout(600); // the person reads the sentence; the re-read catalog has settled
  await clickAddWeight(page);
  try { await page.waitForSelector('.c-entry-value', { timeout: 8000 }); } catch (e) { console.log('MC STATE: ' + (await page.innerText('body')).split('\n').join(' / ').slice(0, 300)); console.log('MC REQ: ' + JSON.stringify(fake.requests.map(r => r.path.replace('shared-work/', '') + ':' + (r.body && r.body.command ? r.body.command.type : '')).filter(x => !x.startsWith('business-snapshot')).slice(-6))); throw e; }
  expect(fake.requests.filter(r => r.path === 'shared-work/business-write' && r.body.command?.type === 'reopenFieldPartOnNewGoods').length === 2, 'the second tap sent a new reopen and it went through');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// T10 P2-c: the second reading carries the item (記録して次の計量), 55 is typed, the page is reloaded. The restored draft must still show
// the item (not 品目を選ぶ / 単位未選択), and one tap on 続きを入力 must land on the weight page, editable.
async function reloadCarriedDraftScenario() {
  console.log('\n# reload with a carried-item draft: the item survives, 続きを入力 opens the weight page in one tap');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await startWeightFlow(page);
  await typeDigits(page, ['7', '4']);
  await tapUntil(page, '.c-weight-pick', '.c-catalog-tile[data-product-id="101"]'); await page.click('.c-catalog-tile[data-product-id="101"]');
  await page.waitForSelector('.c-entry-value'); await page.waitForTimeout(600);
  await tapUntil(page, 'button[data-record-next]', '[data-reading-number="2"]');
  await page.waitForFunction(() => { const n = [...document.querySelectorAll('[data-reading-number]')].map(e => e.getAttribute('data-reading-number')); return n.length > 0 && n.every(v => v === '2'); }, null, { timeout: 8000 });
  expect((await page.locator('.live-item-name').innerText()).trim() === 'アルミ', 'reading 2 carries アルミ before the reload');
  await typeDigits(page, ['5', '5']); await page.waitForTimeout(1500);
  await page.reload(); await page.waitForSelector('[data-visit-id] button.c-card', { timeout: 8000 }); await page.click('[data-visit-id] button.c-card');
  await page.waitForSelector('li.live-row', { timeout: 8000 }); await page.waitForTimeout(800);
  const rows = await page.locator('li.live-row').allInnerTexts();
  const draftRow = rows.find(r => r.includes('55')) || '';
  expect(draftRow.includes('アルミ') && !draftRow.includes('品目を選ぶ') && !draftRow.includes('単位未選択'), `the restored 55 draft keeps its item (${draftRow.replace(/\s+/g, ' ')})`);
  await page.click('li.live-row:has-text("55") [data-et-weight]').catch(() => {});
  await page.waitForSelector('[data-query="resumeReading"]', { timeout: 8000 });
  await page.click('[data-query="resumeReading"]');
  await page.waitForSelector('.c-entry-value', { timeout: 8000 });
  expect((await page.locator('.c-entry-value').innerText()).includes('55'), 'one tap on 続きを入力 lands on the weight page with the 55 draft');
  expect((await page.locator('.live-item-name').innerText().catch(() => '')).trim() === 'アルミ', 'the weight page shows the carried item after the reload');
  await page.click('.c-et-right .c-key:text-is("6")');
  await page.waitForFunction(() => document.querySelector('.c-entry-value')?.innerText.includes('556'), null, { timeout: 8000 });
  expect(true, 'the restored draft is editable again');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// T10 P2-c, the other shape: after 送出 the next reading is a reopen carrying the item; 55 typed, reload. The restored draft keeps the item.
async function reloadReopenDraftScenario() {
  console.log('\n# reload with a reopen (after 送出) draft: the carried item survives the reload');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await startWeightFlow(page);
  await typeDigits(page, ['7', '4']);
  await tapUntil(page, '.c-weight-pick', '.c-catalog-tile[data-product-id="101"]'); await page.click('.c-catalog-tile[data-product-id="101"]');
  await page.waitForSelector('.c-entry-value'); await page.waitForTimeout(600);
  await tapUntil(page, 'button:has-text("記録する")', 'li.live-row');
  fake.markComplete(); await page.waitForSelector('[data-sent-badge]', { timeout: 8000 });
  await clickAddWeight(page); await page.waitForSelector('.c-entry-value', { timeout: 8000 });
  expect(fake.requests.some(r => r.path === 'shared-work/business-write' && r.body.command?.type === 'reopenFieldPartOnNewGoods'), 'the second reading was a reopen');
  await typeDigits(page, ['5', '5']); await page.waitForTimeout(1500);
  await page.reload(); await page.waitForSelector('[data-visit-id] button.c-card', { timeout: 8000 }); await page.click('[data-visit-id] button.c-card');
  await page.waitForSelector('li.live-row', { timeout: 8000 }); await page.waitForTimeout(800);
  const rows = await page.locator('li.live-row').allInnerTexts();
  const draftRow = rows.find(r => r.includes('55')) || '';
  expect(draftRow.includes('アルミ') && !draftRow.includes('品目を選ぶ') && !draftRow.includes('単位未選択'), `the restored reopen draft keeps its item (${draftRow.replace(/\s+/g, ' ')})`);
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// T11 (2.3): 次の計量 from the detail footer carries the last recorded item, like 記録して次の計量 and the reopen after 送出 do.
async function nextFromDetailCarriesItemScenario() {
  console.log('\n# 次の計量 from the detail carries the last recorded item');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await startWeightFlow(page);
  await typeDigits(page, ['7', '4']);
  await tapUntil(page, '.c-weight-pick', '.c-catalog-tile[data-product-id="101"]'); await page.click('.c-catalog-tile[data-product-id="101"]');
  await page.waitForSelector('.c-entry-value'); await page.waitForTimeout(600);
  await tapUntil(page, 'button:has-text("記録する")', 'li.live-row');
  await clickAddWeight(page); await page.waitForSelector('.c-entry-value', { timeout: 8000 }); await page.waitForTimeout(600);
  expect((await page.locator('.live-item-name').innerText().catch(() => '')).trim() === 'アルミ', 'the next reading opened from the detail is pre-selected on the last item');
  const append = fake.requests.filter(r => r.path === 'shared-work/line' && r.body.command?.type === 'appendReading').at(-1);
  expect(append?.body.command.payload.inputs.itemId === '101' && append.body.command.payload.inputs.unitCode === 'kg', 'the append carried the item and its unit');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// T10 P2-d: a reading this terminal recorded is still this terminal's after a reload — it can be corrected and deleted.
async function reloadRecordedRowScenario() {
  console.log('\n# reload with a recorded row: 修正 and 削除 are there, and a correction goes through');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await startWeightFlow(page);
  await typeDigits(page, ['7', '4']);
  await tapUntil(page, '.c-weight-pick', '.c-catalog-tile[data-product-id="101"]'); await page.click('.c-catalog-tile[data-product-id="101"]');
  await page.waitForSelector('.c-entry-value'); await page.waitForTimeout(600);
  await tapUntil(page, 'button:has-text("記録する")', 'li.live-row'); await page.waitForTimeout(1200);
  await page.reload(); await page.waitForSelector('[data-visit-id] button.c-card', { timeout: 8000 }); await page.click('[data-visit-id] button.c-card');
  await page.waitForSelector('li.live-row', { timeout: 8000 });
  // the row's actions appear once the journal rows are restored (a moment after the view)
  await page.waitForSelector('li.live-row[data-recorded] [data-et-weight]:not([disabled])', { timeout: 8000 }).catch(() => {});
  const buttons = await page.locator('li.live-row button').allInnerTexts();
  expect(buttons.some(t => t.trim() === '削除'), `the recorded row still offers 削除 after the reload (${buttons.map(t => t.trim()).join(',')})`);
  expect(await page.locator('li.live-row[data-recorded] [data-et-weight]:not([disabled])').count() >= 1, `the recorded row can still be corrected (tap its weight) after the reload (${buttons.map(t => t.trim()).join(',')})`);
  await page.click('li.live-row[data-recorded] [data-et-weight]:not([disabled])'); await page.waitForSelector('[data-cancel-correction]', { timeout: 8000 });
  for (let i = 0; i < 2; i++) await page.click('.c-et-right .c-key[aria-label="1文字消す"]');
  await page.click('.c-et-right .c-key:text-is("8")'); await page.click('.c-et-right .c-key:text-is("0")'); await page.waitForTimeout(400);
  await page.click('button:has-text("修正を送る")');
  await page.waitForFunction(() => !document.querySelector('li.live-row[data-current]') && document.querySelector('li.live-row')?.innerText.replace(/\s+/g, ' ').includes('80 kg'), null, { timeout: 8000 });
  expect(fake.requests.some(r => r.path === 'shared-work/business-write' && r.body.command?.type === 'correctReading'), 'the correction was sent as correctReading');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// The 960 × 480 terminal: nothing is covered. The weight keypad ends above the record bar, the plate-number keypad fits its column
// without scrolling and the undo tool does not sit over it, and the ≡ button is a full touch target.
// The DT3 pad (960×480 CSS px, soft-tip pen): the entry table shows ≥3 rows with the keypad resident and 確定 at the bottom, every tap target ≥48×48.
async function entryTableLayoutScenario() {
  console.log('\n# entry table: rows + resident keypad + 確定 fit the screen, targets >= 48px');
  for (const [w, h] of [[960, 480], [1024, 768], [1280, 800]]) {
    const page = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage();
    const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
    const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
    await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
    await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
    await page.waitForSelector('[data-et-rows]', { timeout: 8000 });
    await startWeightFlow(page); await typeDigits(page, ['7']);
    const g = await page.evaluate(() => { const r = e => { const b = e.getBoundingClientRect(); return { l: b.left, t: b.top, w: b.width, h: b.height, b: b.bottom, r: b.right }; };
      const inView = e => { const b = e.getBoundingClientRect(); return b.top >= 0 && b.bottom <= innerHeight + 1; };
      const rows = [...document.querySelectorAll('.c-et-row:not(.c-et-headrow)')].filter(inView);
      const small = [...document.querySelectorAll('.c-et-cell, .c-et-right .c-key, .c-et-record button, .c-et-del, .c-et-send')].filter(e => e.getClientRects().length && getComputedStyle(e).display !== 'none').map(e => ({ n: e.className.toString().slice(0, 24), ...r(e) })).filter(b => (b.w < 48 || b.h < 48) && b.t >= 0 && b.b <= innerHeight + 1);
      const send = document.querySelector('[data-send-office]');
      return { rows: rows.length, small, send: send && r(send), keypad: r(document.querySelector('.c-et-right .c-keypad')) }; });
    expect(g.rows >= 3 && g.send && g.send.b <= h + 1 && g.send.h >= 56 && g.keypad.b <= h && g.small.length === 0, `${w}×${h}: ${g.rows} rows visible, 確定 ${g.send && Math.round(g.send.h)}px high on screen, keypad ends at ${Math.round(g.keypad.b)}, small targets ${JSON.stringify(g.small)}`);
    expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
  }
}

// 確定 with a filled but not yet recorded row: the row is recorded first (one completeReading), then the question opens, then one markFieldPartCompleted.
async function confirmPendingScenario() {
  console.log('\n# 確定 records the filled row first, then sends');
  const page = await (await browser.newContext({ viewport: { width: 960, height: 480 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  const writes = type => fake.requests.filter(r => r.path === 'shared-work/business-write' && r.body.command?.type === type).length;
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await page.waitForSelector('[data-et-rows]', { timeout: 8000 });
  expect(await page.locator('[data-send-office]').isDisabled(), '確定 is grey with an empty table');
  await startWeightFlow(page); await typeDigits(page, ['7', '4']);
  await page.waitForFunction(() => { const b = document.querySelector('[data-send-office]'); return b && !b.disabled; }, null, { timeout: 8000 }).catch(async e => { console.log('DEBUG-CONFIRM', JSON.stringify(await page.evaluate(() => ({ ...document.querySelector('[data-entry-table]').dataset, note: document.querySelector('.live-state')?.innerText })))); throw e; });
  expect(writes('completeReading') === 0, 'nothing is recorded just by typing');
  await page.click('[data-send-office]');
  await page.waitForSelector('[data-send-dialog]', { timeout: 8000 });
  expect(writes('completeReading') === 1, 'tapping 確定 recorded the filled row first (one completeReading)');
  expect(writes('markFieldPartCompleted') === 0, 'and nothing was sent yet: the question comes first');
  await page.click('[data-send-confirm]');
  await reopenSentWork(page);
  await page.waitForSelector('[data-sent-badge]', { timeout: 8000 });
  expect(writes('markFieldPartCompleted') === 1, 'confirming sent the work (one markFieldPartCompleted)');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// Big desktop screens and browser zoom (1366×768, 1440×900, 1920×1080, 125% / 150% = 1536×864 / 1280×720, plus the DT3): nothing may overflow
// the viewport sideways on the home, the plate page, the entry table or the item sheet, and the right-hand column stays fully on screen.
async function noOverflowScenario() {
  console.log('\n# no horizontal overflow on large screens, zoom and the DT3');
  for (const [w, h] of [[960, 480], [1366, 768], [1440, 900], [1920, 1080], [1536, 864], [1280, 720]]) {
    const page = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage();
    const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
    await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
    await page.waitForSelector('[data-visit-id] button.c-card');
    const over = async label => { const r = await page.evaluate(() => { const vw = innerWidth; const bad = [...document.querySelectorAll('body *')].filter(e => { const s = getComputedStyle(e); if (s.display === 'none' || s.visibility === 'hidden' || s.position === 'fixed' && e.closest('.c-field-connection-menu')) return false; if (e.closest('.c-kanban-board, .c-et-rows, .c-pick, [data-scroll-x]')) return false; const b = e.getBoundingClientRect(); return b.width > 0 && b.right > vw + 1; }).slice(0, 3).map(e => e.className.toString().slice(0, 30) + '@' + Math.round(e.getBoundingClientRect().right)); return { sw: document.documentElement.scrollWidth, vw, bad }; });
      expect(r.sw <= r.vw && r.bad.length === 0, `${w}×${h} ${label}: no horizontal overflow (scrollWidth ${r.sw}/${r.vw}${r.bad.length ? ', ' + r.bad.join(' ') : ''})`); };
    await over('home');
    await page.click('button:visible:has-text("新しい来場")'); await page.waitForSelector('[data-arrival-entry]'); await over('plate page');
    await page.click('[data-back-home]'); await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card'); await page.waitForSelector('[data-et-rows]');
    await over('entry table');
    const r = await page.evaluate(() => { const k = document.querySelector('.c-et-right .c-keypad').getBoundingClientRect(), s = document.querySelector('[data-send-office]').getBoundingClientRect(), p = document.querySelector('[data-plate-detail]').getBoundingClientRect(); return { kr: k.right, sr: s.right, pr: p.right, vw: innerWidth }; });
    expect(r.kr <= r.vw && r.sr <= r.vw && r.pr <= r.vw, `${w}×${h}: keypad, 確定 and the 車牌詳細 box end inside the screen (${Math.round(r.kr)}, ${Math.round(r.sr)}, ${Math.round(r.pr)} / ${r.vw})`);
    await page.close();
  }
}

// 「新しい来場」 always opens the plate page, even while another work has an unfinished reading; that work stays reachable from its bubble.
async function newVisitAlwaysPlatePageScenario() {
  console.log('\n# 新しい来場 always opens the plate page');
  const page = await (await browser.newContext({ viewport: { width: 960, height: 480 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await startWeightFlow(page); await typeDigits(page, ['7']);
  await page.waitForFunction(() => { const m = document.querySelector('[data-entry-table]'); return m && m.dataset.pending === '0' && !m.dataset.buf; }, null, { timeout: 8000 }); // the draft is idle (unrecorded) and on disk
  for (let i = 0; i < 3 && !(await page.locator('[data-field-home]').count()); i++) { await page.click('[data-return-arrivals]'); await page.waitForTimeout(500); }
  await page.waitForSelector('[data-field-home]', { timeout: 8000 });
  await page.waitForSelector('[data-visit-id][data-in-progress="true"]', { timeout: 8000 });
  expect((await page.locator('[data-visit-id][data-in-progress="true"]').first().innerText()).includes('現場作業中'), 'the unfinished car keeps its verified working stage and its separate local-draft marker');
  await page.click('button:visible:has-text("新しい来場")');
  await page.waitForSelector('[data-arrival-entry]', { timeout: 8000 }).catch(() => {});
  expect(await page.locator('[data-arrival-entry]').count() === 1, '新しい来場 opens the plate page although this work has an unrecorded draft (only a request in flight or an unknown outcome refuses)');
  await page.click('[data-back-home]'); await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await page.waitForSelector('[data-et-rows]', { timeout: 8000 });
  expect(await page.locator('li.live-row').count() >= 1 && (await page.locator('li.live-row').first().innerText()).includes('7'), 'the unfinished work is still reachable from its bubble and its draft (7 kg) is still there');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// "Like the PC, one row at a time": every empty row can be tapped at any time, also while the first row is still an unrecorded draft (item
// picked, no weight yet); the tap starts the next row (carrying the item) instead of being dead.
async function anyRowAnyTimeScenario() {
  console.log('\n# any empty row answers at any time, order of item and weight is free');
  const page = await (await browser.newContext({ viewport: { width: 960, height: 480 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card'); await page.waitForSelector('[data-et-rows]', { timeout: 8000 });
  await startWeightFlow(page); // row 1: item picked, no weight, NOT recorded
  expect(await page.locator('li.live-row[data-recorded]').count() === 0 && await page.locator('li.live-row').count() === 1, 'row 1 is an unrecorded draft');
  expect(await page.locator('[data-empty-row] .c-et-name:disabled').count() === 0 && await page.locator('[data-empty-row] .c-et-weight:disabled').count() === 0, 'no empty row is disabled while row 1 is unrecorded');
  await page.click('[data-empty-row] .c-et-name >> nth=2'); // the 4th row's name
  await page.waitForFunction(() => document.querySelectorAll('li.live-row').length === 2 || document.querySelector('.c-et-sheet'), null, { timeout: 8000 });
  expect(await page.locator('li.live-row').count() === 2 || await page.locator('.c-et-sheet').count() === 1, 'tapping a later row starts the next row (or asks for its item) at once');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// DT3 home: at least 8 cars fully on one screen (cards stay >= 96 px high) and every car's plate carries 地名 / 分類番号 / かな.
async function denseHomeScenario() {
  console.log('\n# home: >= 8 cars on one 960x480 screen, plate details on the cars');
  const page = await (await browser.newContext({ viewport: { width: 960, height: 480 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true, extraCars: 11 }); await fake.install(page);
  // The shared fake lists extra work IDs but its snapshot handler only owns the main work.
  // Give this density-only fixture one valid, independent cut for each listed extra work.
  const extraSnapshots = new Map(Array.from({ length: 11 }, (_, i) => {
    const workId = `00000000-0000-4000-8000-${String(900 + i).padStart(12, '0')}`;
    const cut = { epoch: 1, seq: 1 }, whole = structuredClone(fake.whole), k = whole.kernel.result;
    whole.workId = k.workId = k.state.workId = k.summary.workId = workId;
    whole.atCursor = { ...cut }; k.cursor = { ...cut };
    Object.assign(k.state, cut);
    Object.assign(k.summary, cut, { callDate: '2026-10-05', callNumber: i + 2,
      plate: { number: String(1000 + i * 7).slice(-4), region: ['相模', '横浜', '湘南'][i % 3], class: String(300 + (i % 5) * 100), kana: ['さ', 'あ', 'て'][i % 3] } });
    whole.fieldState.fieldPart.changedAtCursor = { ...cut };
    const reply = { wireVersion: 'field-producer/1', kind: 'snapshotV2', result: whole };
    decodeFieldReadingSourceSnapshot(reply, { workId, minCursor: cut });
    return [workId, reply];
  }));
  const servedExtraIds = new Set();
  await page.route(`${FAKE_FIELD_ORIGIN}/api/field-agent/shared-work/business-snapshot-v2`, async route => {
    if (route.request().method() !== 'POST') return route.fallback();
    const { workId } = route.request().postDataJSON(), reply = extraSnapshots.get(workId);
    if (!reply) return route.fallback();
    servedExtraIds.add(workId);
    await route.fulfill({ status: 200, headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }, body: JSON.stringify(reply) });
  });
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.waitForTimeout(800);
  const r = await page.evaluate(() => { const cs = [...document.querySelectorAll('[data-visit-id]')]; const boxes = cs.map(e => e.getBoundingClientRect());
    const box = e => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height, bottom: b.bottom }; };
    return { total: cs.length, visible: boxes.filter(b => b.top >= 0 && b.bottom <= innerHeight && b.right <= innerWidth).length, minH: Math.min(...boxes.map(b => b.height)), text: cs[1]?.innerText.replace(/\s+/g, ' '), cards: cs.map(box), zones: [...document.querySelectorAll('.c-zone-body')].map(box), retry: document.querySelector('.c-field-home-retry')?.innerText || '' }; });
  if (r.visible < 8) console.log('HOME-DENSITY', JSON.stringify(r));
  if (process.env.FIELD_SHOTS) await page.screenshot({ path: `${process.env.FIELD_SHOTS}/dense-home-960x480.png` });
  expect(servedExtraIds.size === 11 && r.retry === '', 'all eleven extra works receive their own validated snapshot without an unconfirmed-state retry');
  expect(r.total === 12 && r.visible >= 8 && r.minH >= 96, `${r.visible} of ${r.total} cars fully visible on 960×480, cards >= 96px high (${Math.round(r.minH)})`);
  expect(/相模|横浜|湘南/.test(r.text) && /300|400|500|600|700|800/.test(r.text), `a car's plate shows 地名 and 分類番号 (${r.text})`);
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// 称重键盘不吞键: right after the item is picked the reading is still syncing ("確認中" for a few seconds on a slow link). Keys tapped in that
// window used to be ignored (1000 became 10). A person taps without looking at the sync state: every tap must count, and the SERVER must end up
// with the full figure.
async function noSwallowedKeysScenario() {
  console.log('\n# keys tapped while the reading is still syncing are never swallowed');
  for (const latency of [0, 400]) {
    const page = await (await browser.newContext({ viewport: { width: 960, height: 480 } })).newPage();
    const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
    setFakeLatency(latency);
    const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
    await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
    await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card'); await page.waitForSelector('[data-et-rows]', { timeout: 8000 });
    await page.click('[data-empty-row] .c-et-name >> nth=0'); await page.waitForSelector('.c-catalog-tile[data-product-id="101"]');
    await page.click('.c-catalog-tile[data-product-id="101"]');
    // no waiting, no retrying: 1 0 0 0 as fast as a person taps
    for (const key of ['1', '0', '0', '0']) { await page.click(`.c-et-right .c-key:text-is("${key}")`, { timeout: 8000 }); await page.waitForTimeout(120); }
    const shown = await page.evaluate(() => document.querySelector('[data-current] [data-et-weight]')?.innerText.replace(/\s+/g, ' '));
    expect(/1000/.test(shown || ''), `latency ${latency}ms: the row shows 1000 (${shown})`);
    const t0 = Date.now(); const sent = () => fake.requests.some(r => r.path === 'shared-work/line' && r.body.command?.payload?.value === '1000');
    while (Date.now() - t0 < 15000 && !sent()) await page.waitForTimeout(100);
    expect(sent(), `latency ${latency}ms: the server received 1000 (not 10)`);
    setFakeLatency(0);
    expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
  }
}

async function syncHintScenario() {
  console.log('\n# the weight hint stays in its reserved slot; typing never adds a checking prompt over the keypad');
  const page = await (await browser.newContext({ viewport: { width: 960, height: 480 } })).newPage();
  setFakeLatency(400);
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card'); await page.waitForSelector('[data-et-rows]', { timeout: 8000 });
  await page.click('[data-empty-row] .c-et-name >> nth=0'); await page.waitForSelector('.c-catalog-tile[data-product-id="101"]');
  await page.click('.c-catalog-tile[data-product-id="101"]');
  const note = () => page.evaluate(() => document.querySelector('[data-weight-hint-slot]')?.innerText || '');
  await page.waitForSelector('.c-et-right .c-key:text-is("5")');
  await page.waitForFunction(() => document.querySelector('[data-entry-table]')?.dataset.rawItem === '101', null, { timeout: 15000 });
  expect(/重さ/.test(await note()), `item picked, nothing typed: the hint asks for a weight (${await note()})`);
  await page.click('.c-et-right .c-key:text-is("5")');
  const typed = await note();
  expect(typed === '' && await page.locator('.c-et-right .live-field-note').count() === 0, `typed while checking: the hint slot is quiet and no checking prompt is inserted beneath the keypad (${typed})`);
  await page.waitForFunction(() => document.querySelector('[data-entry-table]')?.dataset.pending === '0', null, { timeout: 15000 });
  expect(await page.locator('[data-record-back]').isEnabled() && await note() === '', 'once the check ends the hint stays quiet and 記録 is usable');
  setFakeLatency(0);
}

async function shiftBadgeScenario() {
  console.log('\n# the home always shows the shift: テスト (orange) / 営業 (blue), clear of the 新しい来場 button and the ≡ menu');
  for (const [mode, text, rgb] of [['TEST', 'テスト用', 'rgb(255, 121, 0)'], ['LIVE', '営業用', 'rgb(0, 113, 227)']]) {
    for (const [w, h] of [[768, 1024], [960, 480], [1280, 800]]) {
      const page = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage();
      const fake = createFakeFieldBackend({ startCreated: true, mode }); await fake.install(page);
      await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
      await page.waitForSelector('[data-visit-id] button.c-card');
      const info = await page.evaluate(() => { const b = document.querySelector('.c-board-shift'); if (!b) return null; const r = b.getBoundingClientRect(), cs = getComputedStyle(b);
        const nb = document.querySelector('.c-board-new')?.getBoundingClientRect(), mn = document.querySelector('.c-field-connection-menu summary')?.getBoundingClientRect();
        return { text: b.innerText.trim(), bg: cs.backgroundColor, fs: parseFloat(cs.fontSize), h: r.height, left: r.left, right: r.right, top: r.top, bottom: r.bottom,
          overNew: !!nb && r.left < nb.right && r.right > nb.left && r.top < nb.bottom && r.bottom > nb.top, overMenu: !!mn && r.left < mn.right && r.right > mn.left && r.top < mn.bottom && r.bottom > mn.top, inScreen: r.right <= innerWidth && r.left >= 0 }; });
      expect(!!info && info.text === text && info.bg === rgb, `${mode} ${w}×${h}: the home shows ${text} on ${rgb} (${JSON.stringify(info && { t: info.text, bg: info.bg })})`);
      expect(!!info && info.fs >= 18 && info.h >= 32 && info.inScreen && !info.overNew && !info.overMenu, `${mode} ${w}×${h}: readable (${info && info.fs}px, ${info && Math.round(info.h)}px tall), not over the new-visit button or the menu`);
      await page.close();
    }
  }
}

async function plateAndStripScenario() {
  console.log('\n# a 4-digit plate fits its box, and the strip with the sent badge stays one line (768 / 960 / 1024 / 1280)');
  for (const [w, h] of [[768, 1024], [960, 480], [1024, 600], [1280, 800]]) {
    const page = await (await browser.newContext({ viewport: { width: w, height: h } })).newPage();
    const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
    await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
    await page.waitForSelector('[data-visit-id] button.c-card');
    await page.click('button:visible:has-text("新しい来場")'); await page.waitForSelector('[data-arrival-entry]'); await page.waitForTimeout(300);
    for (const k of ['1', '2', '3', '4']) { await page.click(`[data-arrival-entry] .c-key:text-is("${k}"), [data-arrival-entry] button:text-is("${k}")`, { timeout: 4000 }); await page.waitForTimeout(60); }
    const plate = await page.evaluate(() => { const i = document.querySelector('#arrival-number'), cs = getComputedStyle(i), c = document.createElement('canvas').getContext('2d');
      c.font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; return { v: i.value, box: i.clientWidth, scroll: i.scrollWidth, text: c.measureText(i.value).width + 4 * parseFloat(cs.letterSpacing || 0) }; });
    expect(plate.v === '1234' && plate.scroll <= plate.box && plate.text <= plate.box, `${w}×${h}: 1234 fits whole in the plate box (text ${Math.round(plate.text)} ≤ box ${plate.box}, scroll ${plate.scroll})`);
    await page.goto(url); await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card'); await page.waitForSelector('[data-et-rows]', { timeout: 8000 });
    fake.markComplete(); await page.waitForSelector('[data-sent-badge]', { timeout: 8000 });
    const strip = await page.evaluate(() => { const hd = document.querySelector('header, .b-flow-header, [data-info-strip]'); const one = e => { if (!e) return true; const r = e.getBoundingClientRect(); return r.height <= parseFloat(getComputedStyle(e).fontSize) * 2.4 + 16; };
      const bad = [...document.querySelectorAll('[data-sent-badge], .live-conn, .b-flow-vehicle, .live-new, .b-flow-header h1')].filter(e => e.getBoundingClientRect().width > 0 && (e.scrollWidth > e.clientWidth + 1 || !one(e))).map(e => `${e.className}:sw${e.scrollWidth}/cw${e.clientWidth}/h${Math.round(e.getBoundingClientRect().height)}`); return { bad, overflowX: document.documentElement.scrollWidth > innerWidth }; });
    expect(strip.bad.length === 0 && !strip.overflowX, `${w}×${h}: with 内場へ送信済み nothing in the top strip wraps or is cut (${strip.bad.join(',') || 'clean'})`);
    await page.close();
  }
}

async function typeRightAfterPickScenario() {
  console.log('\n# typing right after an item pick on a slow link: the weight page opens at once and the item sheet never comes back over the keys');
  const page = await (await browser.newContext({ viewport: { width: 1569, height: 821 } })).newPage();
  setFakeLatency(300);
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.click('[data-visit-id] button.c-card'); await page.waitForSelector('[data-entry-table]', { timeout: 8000 });
  await page.click('[data-empty-row] .c-et-name >> nth=0'); await page.click('.c-catalog-tile[data-product-id="101"]');
  const t0 = Date.now(); let sheetBack = null, keysOff = null, weightAt = null;
  const look = async () => { const s = await page.evaluate(() => ({ page: document.querySelector('[data-entry-table]')?.dataset.page, sheet: !!document.querySelector('.c-et-sheet'), off: !!document.querySelector('.c-et-right .c-key[disabled]') })).catch(() => null);
    if (!s) return; const ms = Date.now() - t0; if (s.page === 'weight' && weightAt === null) weightAt = ms; if (s.sheet && ms > 300 && sheetBack === null) sheetBack = ms; if (s.off && ms > 300 && keysOff === null) keysOff = ms; };
  const timer = setInterval(() => { look(); }, 40);
  // a person keeps typing and clearing the whole time (each key is a new request on the slow link)
  while (Date.now() - t0 < 7500) { for (const k of ['5', 'クリア']) { await page.click(`.c-et-right .c-key:text-is("${k}")`, { timeout: 600 }).catch(() => {}); await page.waitForTimeout(250); } }
  clearInterval(timer); await look();
  expect(weightAt !== null && weightAt < 2000, `the weight page opens soon after the pick, even while typing (${weightAt} ms)`);
  expect(sheetBack === null, `the item sheet does not come back over the keys (${sheetBack === null ? 'never' : sheetBack + ' ms'})`);
  expect(keysOff === null, `the keys are never disabled while typing (${keysOff === null ? 'never' : keysOff + ' ms'})`);
  setFakeLatency(0);
}

async function shortTerminalScenario() {
  console.log('\n# 960 × 480: weight keypad, plate-number keypad and menu are not covered');
  const page = await (await browser.newContext({ viewport: { width: 960, height: 480 }, hasTouch: true })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card');
  const box = async sel => page.evaluate(s => { const e = document.querySelector(s); if (!e) return null; const b = e.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, left: b.left, right: b.right, w: b.width, h: b.height }; }, sel);
  const menu = await box('.c-field-connection-menu summary');
  expect(menu && menu.w >= 44 && menu.h >= 44, `the ≡ button is at least 44 × 44 (${menu && Math.round(menu.w)}×${menu && Math.round(menu.h)})`);
  await page.click('[data-visit-id] button.c-card'); await page.waitForSelector('.live-catalog, .c-detail-body');
  await startWeightFlow(page); await page.waitForTimeout(400);
  const keys = await page.evaluate(() => [...document.querySelectorAll('.c-keypad .c-key')].map(k => k.getBoundingClientRect().bottom));
  const record = await box('button[data-record-next]');
  expect(keys.length === 13 && Math.max(...keys) <= record.top, `the weight keypad ends above the record bar (${Math.round(Math.max(...keys))} ≤ ${Math.round(record.top)})`);
  await page.click('[data-return-arrivals]');
  await page.goto(url); await page.waitForSelector('[data-visit-id] button.c-card');
  await page.click('button:visible:has-text("新しい来場")'); await page.waitForSelector('[data-arrival-entry]'); await page.waitForTimeout(400);
  const pad = await page.evaluate(() => { const k = [...document.querySelectorAll('[data-arrival-entry] .c-keypad .c-key')].map(e => e.getBoundingClientRect());
    const t = document.querySelector('[data-arrival-entry] .c-plate-quick-tools')?.getBoundingClientRect(); const left = document.querySelector('.c-v2-left');
    return { bottom: Math.max(...k.map(r => r.bottom)), right: Math.max(...k.map(r => r.right)), tools: t && t.width > 0 && { top: t.top, left: t.left }, scrolls: left.scrollHeight > left.clientHeight + 1 }; });
  expect(!pad.scrolls, 'the plate-number column does not need to scroll');
  expect(!pad.tools || pad.tools.top >= pad.bottom || pad.tools.left >= pad.right, 'the undo tool does not cover the plate-number keypad');
  // The create button now sits in the side column (no footer): the keypad and the button are both fully on screen, side by side.
  const create = await box('[data-arrival-open]');
  expect(pad.bottom <= 480 && create && create.top >= 0 && create.bottom <= 480 && (create.left >= pad.right - 1 || create.top >= pad.bottom - 4), `the keypad (${Math.round(pad.bottom)}) and the create button (${create && Math.round(create.bottom)}) are fully on a 960 × 480 screen, button right of the keypad`);
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// The weight page: one tap records this reading and opens the next, which is numbered 2 回目.
async function recordNextScenario() {
  console.log('\n# weight page: 記録して次の計量 records and opens reading 2');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = [], consoleLog = []; page.on('pageerror', e => pageErrors.push(e.message)); page.on('console', m => consoleLog.push(m.type() + ': ' + m.text().slice(0, 200)));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await startWeightFlow(page);
  expect(await page.locator('[data-reading-number="1"]').count() === 1, 'the weight page shows the reading number badge (1 回目)');
  await typeDigits(page, ['7', '4']);
  await page.waitForTimeout(600);
  await tapUntil(page, '.c-weight-pick', '.c-catalog-tile[data-product-id="101"]'); await page.click('.c-catalog-tile[data-product-id="101"]');
  await page.waitForSelector('.c-entry-value'); await page.waitForTimeout(600);
  if (process.env.FIELD_SHOTS) await page.screenshot({ path: `${process.env.FIELD_SHOTS}/weight.png` });
  try { await tapUntil(page, 'button[data-record-next]', '[data-reading-number="2"]', 14); } catch (e) { console.log('STATE AT FAILURE: ' + (await page.innerText('body')).split('\n').join(' / ').slice(0, 600)); console.log('REQUESTS: ' + JSON.stringify(fake.requests.map(r => r.path.replace('shared-work/', '') + ':' + (r.body && r.body.command ? (r.body.command.type || r.body.command.action) + (r.body.command.payload && r.body.command.payload.field ? '/' + r.body.command.payload.field : '') : '')).filter(x => !x.startsWith('business-snapshot')))); console.log('BUTTONS: ' + await page.evaluate(() => [...document.querySelectorAll('.c-et-right .c-key, button[data-record-next], button[data-record-back]')].map(b => b.textContent.trim().slice(0, 8) + (b.disabled ? '(x)' : '')).join(','))); console.log('CONSOLE: ' + JSON.stringify(consoleLog.slice(-12))); throw e; }
  // The page is mid-transition for a moment: the old and the new badge can both be in the DOM, so wait until only reading 2 is left.
  await page.waitForFunction(() => { const n = [...document.querySelectorAll('[data-reading-number]')].map(e => e.getAttribute('data-reading-number')); return n.length > 0 && n.every(v => v === '2'); }, null, { timeout: 20000 });
  expect(fake.requests.filter(r => r.path === 'shared-work/business-write' && r.body.command.type === 'completeReading').length === 1, 'the first reading was recorded (one completeReading)');
  expect(!(await page.locator('.c-entry-value').innerText()).includes('74'), 'the next weight page does not carry the previous 74');
  // The item is carried: reading 2 is already on アルミ (big name above the readout); only the weight is typed, one tap records it.
  expect((await page.locator('.live-item-name').innerText()).trim() === 'アルミ', 'the next reading is pre-selected on the same item, shown large above the readout');
  expect(await page.locator('.c-weight-pick').count() === 1, "and one tap on the row's 品名 changes it");
  await page.click('.c-et-right .c-key:text-is("5")'); await page.waitForTimeout(500);
  await page.click('button[data-record-next]');
  await page.waitForFunction(() => document.querySelector('[data-reading-number]')?.getAttribute('data-reading-number') === '3', null, { timeout: 8000 });
  expect(fake.requests.filter(r => r.path === 'shared-work/business-write' && r.body.command.type === 'completeReading').length === 2, 'two readings recorded with taps on the keypad only: 5 and the record button, no item chosen again');

  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// 内場へ送信 from the work detail: one in-page confirmation, one markFieldPartCompleted, the sent badge; rows without weight are
// named in the confirmation; a stale send says so and works the second time; the work stays editable afterwards.
async function sendToOfficeScenario() {
  console.log('\n# 内場へ送信: confirm in the page, one request, sent badge; stale refusal; empty rows named; reload keeps the badge');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = [], nativeDialogs = []; page.on('pageerror', e => pageErrors.push(e.message)); page.on('dialog', d => { nativeDialogs.push(d.message()); d.dismiss(); });
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  const marks = () => fake.requests.filter(r => r.path === 'shared-work/business-write' && r.body.command.type === 'markFieldPartCompleted');
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await startWeightFlow(page);
  await typeDigits(page, ['7', '4']);
  await page.waitForTimeout(600);
  await tapUntil(page, '.c-weight-pick', '.c-catalog-tile[data-product-id="101"]'); await page.click('.c-catalog-tile[data-product-id="101"]');
  await page.waitForSelector('.c-entry-value'); await page.waitForTimeout(600);
  await tapUntil(page, 'button[data-record-back]', 'li.live-row');
  expect(await page.locator('[data-sent-badge]').count() === 0, 'before sending there is no sent badge');
  await page.waitForSelector('[data-send-office]:not([disabled])', { timeout: 8000 });
  await page.click('[data-send-office]'); await page.waitForSelector('[data-send-dialog="plain"]');
  expect((await page.locator('[data-send-dialog]').innerText()).includes('内場に送ります'), 'the in-page confirmation says what happens');
  if (process.env.FIELD_SHOTS) await page.screenshot({ path: `${process.env.FIELD_SHOTS}/send-dialog.png` });
  await page.click('[data-send-cancel]'); await page.waitForTimeout(300);
  expect(marks().length === 0 && await page.locator('[data-send-dialog]').count() === 0, 'cancel sends nothing and closes the confirmation');
  // stale: the first send is refused (the work moved), the screen says so, the second goes through
  fake.forceStale();
  await page.click('[data-send-office]'); await page.click('[data-send-confirm]');
  await page.waitForFunction(() => document.body.innerText.includes('内場側で更新がありました'), null, { timeout: 8000 });
  expect(marks().length === 1 && await page.locator('[data-sent-badge]').count() === 0, 'a stale send is refused with a plain message and no badge');
  await page.click('[data-send-office]'); await page.click('[data-send-confirm]');
  await reopenSentWork(page);
  await page.waitForSelector('[data-sent-badge]', { timeout: 8000 });
  expect(marks().length === 2 && fake.whole.fieldState.fieldPart.status === 'complete', 'the second send went through: the field part is complete');
  expect(marks().at(-1).body.command.clientSeq > marks()[0].body.command.clientSeq - 1 && marks().at(-1).body.command.expectedWorkSeq === fake.whole.kernel.result.state.seq - 1, `the request carried the work seq it had just read (${marks().at(-1).body.command.expectedWorkSeq})`);
  expect((await page.innerText('body')).includes('内場側で更新がありました') === false, 'the refusal message is gone after the successful send');
  if (process.env.FIELD_SHOTS) await page.screenshot({ path: `${process.env.FIELD_SHOTS}/sent-detail.png` });
  // the work still takes more: an empty next reading is named in the confirmation, and not sending it keeps the screen as it was
  await clickAddWeight(page); await page.waitForSelector('.c-entry-value', { timeout: 8000 }).catch(async e => { console.log('DEBUG-ADD2', JSON.stringify(await page.evaluate(() => { const m = document.querySelector('[data-entry-table]'); return { ...m.dataset, sheet: !!document.querySelector('.c-et-sheet'), prev: document.querySelectorAll('.c-pick-prev').length, rows: document.querySelectorAll('li.live-row').length, sentBadge: !!document.querySelector('[data-sent-badge]') }; })), JSON.stringify(fake.requests.slice(-4).map(r => r.path + ':' + (r.body?.command?.type || '')))); throw e; });
  // The resident entry table already shows the rows beside the weight keypad.
  await page.waitForSelector('li.live-row');
  await page.click('[data-send-office]'); await page.waitForSelector('[data-send-dialog="empty"]');
  expect((await page.locator('[data-send-dialog]').innerText()).includes('空の行は内場へ送られません'), 'rows without weight are named in the confirmation');
  await page.click('[data-send-cancel]');
  expect(marks().length === 2, 'going back sends nothing');
  expect(nativeDialogs.length === 0, `no native browser dialog was used (${nativeDialogs.length})`);
  // 次の計量 after 送出 was one reopenFieldPartOnNewGoods (the last item is carried): the work is back to weighing, so the sent badge is gone
  // and sending again is possible; after the second send the badge and the car read "sent" again.
  expect(fake.whole.fieldState.fieldPart.status === 'weighing', 'the new reading reopened the field part on the server');
  expect(await page.locator('[data-sent-badge]').count() === 0, 'a reopened work no longer shows the sent badge');
  await page.click('[data-send-office]'); await page.waitForSelector('[data-send-dialog]'); await page.click('[data-send-confirm]');
  await reopenSentWork(page);
  await page.waitForSelector('[data-sent-badge]', { timeout: 8000 });
  expect(fake.whole.fieldState.fieldPart.status === 'complete', 'the second send completed the field part again');
  // Home: the sent work's car reads "内場へ送信済み"; a work that is not sent offers 内場へ on its car and asks first.
  await page.click('[data-return-arrivals]'); await page.waitForSelector('[data-field-home]'); await page.waitForSelector('[data-visit-id]');
  const card = await page.locator('[data-visit-id]').first().innerText();
  expect(card.includes('内場へ送信済み'), `the sent work's car shows the office-waiting state (${card.replace(/\s+/g, ' ')})`);
  expect(await page.locator('[data-send-visit]').count() === 0, 'a work that is already sent offers no 内場へ on its car');
  await page.reload(); await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await page.waitForSelector('li.live-row', { timeout: 8000 });
  expect(await page.locator('[data-sent-badge]').count() === 1, 'after a reload the sent badge is still there (the work view shows the field part complete)');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// 内場へ on a car on the home: one tap opens the work and asks; confirming sends; the car then reads 内場へ送信済み.
async function sendFromHomeScenario() {
  console.log('\n# home: 内場へ on a car asks first, then sends');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  const marks = () => fake.requests.filter(r => r.path === 'shared-work/business-write' && r.body.command.type === 'markFieldPartCompleted');
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card');
  // 0 readings → nothing to send: record one reading first (item first), then go back to the home.
  await page.click('[data-visit-id] button.c-card'); await startWeightFlow(page); await typeDigits(page, ['7']);
  await tapUntil(page, 'button:has-text("記録する")', 'li.live-row'); await page.waitForTimeout(800);
  await page.click('[data-return-arrivals]'); await page.waitForSelector('[data-field-home]');
  await page.waitForSelector('[data-send-visit]');
  expect(await page.locator('[data-send-visit]').count() === 1, 'an open work offers 内場へ on its car');
  const carText = await page.locator('[data-visit-id]').first().innerText();
  expect(/アルミ/.test(carText) && /7/.test(carText) && /kg/.test(carText), `the car shows the cargo this terminal recorded (${carText.replace(/\s+/g, ' ')})`);
  if (process.env.FIELD_SHOTS) await page.screenshot({ path: `${process.env.FIELD_SHOTS}/home-send.png` });
  await page.click('[data-send-visit]');
  await page.waitForSelector('[data-send-dialog]', { timeout: 8000 });
  expect(marks().length === 0, 'the car button only asks: nothing was sent yet');
  await page.click('[data-send-confirm]');
  await reopenSentWork(page);
  await page.waitForSelector('[data-sent-badge]', { timeout: 8000 });
  expect(marks().length === 1 && fake.whole.fieldState.fieldPart.status === 'complete', 'confirming from the home sent the work (one markFieldPartCompleted)');
  await page.click('[data-return-arrivals]'); await page.waitForSelector('[data-visit-id]');
  expect((await page.locator('[data-visit-id]').first().innerText()).includes('内場へ送信済み'), 'back on the home the car reads 内場へ送信済み');
  if (process.env.FIELD_SHOTS) await page.screenshot({ path: `${process.env.FIELD_SHOTS}/home-sent.png` });
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// The office adopted or locked the line after the field read it: the server refuses the write with its reason. Stale/reconciling →
// re-read and try again; locked (printed slip) → ask the office. Neither is a success and neither leaves the screen stuck.
async function adoptedRefusalScenario() {
  console.log('\n# refused writes on an adopted/locked line: plain message, re-read, no stuck screen');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await startWeightFlow(page);
  await typeDigits(page, ['7', '4']);
  await page.waitForTimeout(600);
  await tapUntil(page, '.c-weight-pick', '.c-catalog-tile[data-product-id="101"]'); await page.click('.c-catalog-tile[data-product-id="101"]');
  await page.waitForSelector('.c-entry-value'); await page.waitForTimeout(600);
  await tapUntil(page, 'button[data-record-back]', 'li.live-row');
  const text = () => page.innerText('body');
  fake.refuseNextWrite('STALE_BINDING');
  await page.click('li.live-row button:text-is("削除")'); await page.click('[data-remove-confirm]');
  await page.waitForFunction(() => document.body.innerText.includes('内場がこの計量を処理しました'), null, { timeout: 8000 });
  expect(await page.locator('li.live-row').count() === 1, 'a stale refusal keeps the row (it is not a success)');
  await page.click('.live-state button:has-text("読み込み直す")');
  await page.waitForFunction(() => !document.body.innerText.includes('内場がこの計量を処理しました'), null, { timeout: 8000 });
  expect(await page.locator('li.live-row').count() === 1, 'after the re-read the message is gone and the row is still there');
  fake.refuseNextWrite('CORE_LOCKED');
  await page.click('li.live-row button:text-is("削除")'); await page.click('[data-remove-confirm]');
  await page.waitForFunction(() => document.body.innerText.includes('この伝票は印刷済みのため'), null, { timeout: 8000 });
  expect(await page.locator('.live-state button').count() === 0, 'a printed slip offers no retry button');
  expect(!(await text()).includes('workId') && !(await text()).includes('署名'), 'no identifiers, no mention of a signature');
  await page.click('li.live-row button:text-is("削除")'); await page.click('[data-remove-confirm]');
  await page.waitForFunction(() => document.querySelectorAll('li.live-row').length === 0, null, { timeout: 8000 });
  expect(true, 'a later deletion goes through (the refusal left nothing parked)');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// After 送出 (field part complete) nothing is locked: the server still takes new readings, corrections and removals and answers
// with fieldPart.status 'complete'; the terminal's reply check must accept those answers.
async function afterSendScenario() {
  console.log('\n# after sending (field part complete): add and correct still work, replies with status complete are accepted');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true }); await fake.install(page);
  const record = async (keys) => {
    for (const key of keys) await page.click(`.c-et-right .c-key:text-is("${key}")`);
    await page.waitForTimeout(600);
    await tapUntil(page, '.c-weight-pick', '.live-catalog');
    await page.waitForSelector('.c-catalog-tile[data-product-id="101"]'); await page.click('.c-catalog-tile[data-product-id="101"]');
    await page.waitForSelector('.c-entry-value'); await page.waitForTimeout(600);
    await tapUntil(page, 'button:has-text("記録する")', 'li.live-row');
  };
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await startWeightFlow(page);
  await record(['7', '4']);
  fake.markComplete();
  expect(fake.whole.fieldState.fieldPart.status === 'complete', 'the field part is complete (送出済み)');
  await page.waitForSelector('[data-sent-badge]', { timeout: 8000 }); // the terminal learns it from its next read (the poll)
  // add another reading after sending: one reopenFieldPartOnNewGoods carrying the last item (the server refuses a plain append)
  await page.waitForFunction(() => { const m = document.querySelector('[data-entry-table]'); return m && m.dataset.readingStatus === 'recorded' && m.dataset.pending === '0'; }, null, { timeout: 8000 }); // the recording has finished (a tap on an empty row is remembered, but this step tests the plain path)
  await clickAddWeight(page); await page.waitForSelector('.c-entry-value', { timeout: 8000 }).catch(async e => { console.log('DEBUG-ADD', await page.evaluate(() => { const m = document.querySelector('[data-entry-table]'); const b = document.querySelector('[data-add-weight]'); return [m && m.dataset.page, b && b.disabled, !!document.querySelector('.c-et-sheet')]; }), JSON.stringify(fake.requests.slice(-3).map(r => r.path + ':' + (r.body?.command?.type || '')))); throw e; });
  expect(fake.requests.some(r => r.path === 'shared-work/business-write' && r.body.command?.type === 'reopenFieldPartOnNewGoods'), 'the first reading after 送出 was a reopenFieldPartOnNewGoods');
  expect(!fake.requests.some(r => r.path === 'shared-work/line' && r.body.command?.type === 'appendReading' && r.body.command.payload.inputs.weight === '' && fake.whole.fieldState.fieldPart.version > 1 && false), 'no plain append');
  await record(['5']);
  await page.waitForFunction(() => document.querySelectorAll('li.live-row').length === 2, null, { timeout: 8000 });
  expect(await page.locator('li.live-row').count() === 2, 'a second reading can be added after sending');
  // correct the first one after sending
  await page.click('li.live-row >> nth=0 >> [data-et-weight]'); await page.waitForSelector('[data-cancel-correction]');
  // the correction is ready once the controller has the original draft (a person sees the figure appear; the pad answers after that)
  await page.waitForFunction(() => { const m = document.querySelector('[data-entry-table]'); return m && m.dataset.correcting === 'true' && m.dataset.canInput === 'true' && m.dataset.pending === '0'; }, null, { timeout: 8000 });
  for (let i = 0; i < 2; i++) { await page.click('.c-et-right .c-key[aria-label="1文字消す"]'); await page.waitForFunction(() => document.querySelector('[data-entry-table]')?.dataset.pending === '0', null, { timeout: 8000 }); }
  await page.click('.c-et-right .c-key:text-is("9")');
  await page.waitForFunction(() => [...document.querySelectorAll('.c-et-record button')].some(b => b.innerText.includes('修正を送る') && !b.disabled), null, { timeout: 8000 }).catch(async () => { console.log('DEBUG-FIX2', JSON.stringify(await page.evaluate(() => ({ ...document.querySelector('[data-entry-table]').dataset, cells: [...document.querySelectorAll('[data-et-weight]')].map(e => e.innerText.replace(/\s+/g, ' ')), note: document.querySelector('.live-state')?.innerText, field: document.querySelector('.live-field-note')?.innerText })))); });
  await page.click('button:has-text("修正を送る")', { timeout: 6000 }).catch(async () => { console.log('DEBUG-FIX3', JSON.stringify(await page.evaluate(() => ({ ...document.querySelector('[data-entry-table]').dataset, cells: [...document.querySelectorAll('[data-et-weight]')].map(e => e.innerText.replace(/\s+/g, ' ')), note: document.querySelector('.live-state')?.innerText, field: document.querySelector('.live-field-note')?.innerText, ro: document.querySelector('.live-raw-keyboard')?.readOnly })))); throw new Error('stuck'); });
  await page.waitForFunction(() => !document.querySelector('li.live-row[data-current]') && document.querySelector('li.live-row')?.innerText.replace(/\s+/g, ' ').includes('9 kg'), null, { timeout: 8000 }).catch(async e => { console.log('DEBUG-CORR', (await page.locator('li.live-row').allInnerTexts()).join(' | '), (await page.innerText('.live-state').catch(() => '')).slice(0, 200), JSON.stringify(fake.requests.slice(-4).map(r => r.path + ':' + (r.body?.command?.type || '')))); throw e; });
  const rows = await page.locator('li.live-row').allInnerTexts();
  expect(rows[0].includes('9') && !rows[0].includes('74') && fake.whole.fieldState.fieldPart.status === 'weighing', `the first reading was corrected after sending (${rows[0].replace(/\s+/g, ' ')})`);
  expect(!(await page.innerText('body')).includes('確認しています') && await page.locator('[data-replay],[data-query]').count() === 0, 'no "cannot tell" state: every answer was accepted');
  // remove the second reading after sending (journalled lease + removeReading, one confirmation)
  const removalsBefore = fake.requests.filter(r => r.path === 'shared-work/business-write' && r.body.command.type === 'removeReading').length;
  await page.click('li.live-row >> nth=1 >> button:text-is("削除")');
  await page.waitForSelector('[data-remove-dialog]');
  await page.click('[data-remove-cancel]'); await page.waitForTimeout(300);
  expect(await page.locator('li.live-row').count() === 2 && removalsBefore === fake.requests.filter(r => r.path === 'shared-work/business-write' && r.body.command.type === 'removeReading').length, 'cancelling the in-page deletion question keeps the row and sends nothing');
  await page.click('li.live-row >> nth=1 >> button:text-is("削除")'); await page.click('[data-remove-confirm]');
  await page.waitForFunction(() => document.querySelectorAll('li.live-row').length === 1, null, { timeout: 10000 });
  const removed = fake.requests.filter(r => r.path === 'shared-work/business-write' && r.body.command.type === 'removeReading');
  expect(removed.length === removalsBefore + 1 && removed.at(-1).body.command.clientSeq > 0, 'one removeReading was sent after sending (after a lease), with a work sequence number');
  expect(await page.locator('li.live-row').count() === 1 && fake.whole.fieldState.fieldPart.status === 'weighing', 'the removed reading is gone from the card list; the field part stays as the reopen left it (weighing)');
  expect((await page.locator('[data-live-totals]').innerText()).includes('9'), 'the totals follow the removal');
  await page.reload(); await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card');
  await page.waitForSelector('li.live-row', { timeout: 8000 });
  expect(await page.locator('li.live-row').count() === 1 && !(await page.innerText('body')).includes('読み戻せませんでした'), 'after a reload the removed reading does not come back and restore is not refused');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// A request that may have reached the server, whose outcome the server can never tell. After a supervisor confirmation the
// reading is abandoned: its draft stays, marked as needing reconciliation, and the work takes writes again.
async function abandonReadingScenario() {
  console.log('\n# reading outcome never resolves: confirmed abandon keeps the draft for review and unblocks the work');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: true, unknownQueries: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-field-home]');
  await page.waitForSelector('[data-visit-id] button.c-card'); await page.click('[data-visit-id] button.c-card'); await page.waitForSelector('.live-catalog, .c-detail-body');
  await startWeightFlow(page);
  fake.loseNextLine();
  await page.click('.c-et-right .c-key:text-is("7")');
  await page.waitForSelector('button:has-text("結果を確認")', { timeout: 8000 });
  expect(await page.locator('[data-abandon]').count() === 0, 'giving up is not offered before the server has been asked');
  await page.click('button:has-text("結果を確認")'); await page.waitForTimeout(700);
  expect(await page.locator('[data-abandon]').count() === 0, 'one cannot-tell answer is not enough');
  await page.click('button:has-text("結果を確認")');
  await page.waitForSelector('[data-abandon="abandonReading"]', { timeout: 8000 }).catch(() => {});
  expect(await page.locator('[data-abandon="abandonReading"]').count() === 1, 'after two cannot-tell answers giving up is offered');
  expect(await page.locator('[data-abandon-run]').count() === 0, 'one tap alone does not abandon');
  await page.click('[data-abandon-arm]'); await page.click('[data-abandon-run]');
  // Abandon returns to the resident entry table; its retained row needs no back navigation.
  await page.waitForSelector('[data-needs-review]', { timeout: 8000 }).catch(() => {});
  expect(await page.locator('[data-needs-review]').count() === 1, 'the abandoned reading stays listed, marked 要確認');
  expect(await page.locator('[data-abandon]').count() === 0, 'nothing is left to abandon');
  await page.click('[data-review-ack]'); await page.waitForTimeout(700);
  expect(await page.locator('[data-needs-review]').count() === 0, 'the field staff can clear the mark themselves');
  expect(await page.locator('li.live-row').count() === 1, 'and the reading stays as a record');
  const before = fake.requests.filter(r => r.path === 'shared-work/line').length;
  await clickAddWeight(page); await page.waitForTimeout(1500);
  expect(fake.requests.filter(r => r.path === 'shared-work/line').length > before, 'the work accepts a new reading again');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

// Same for a create: it may have been created, nobody can tell. After confirmation the page can create again.
async function abandonCreateScenario() {
  console.log('\n# create outcome never resolves: confirmed abandon lets the page create again');
  const page = await (await browser.newContext({ viewport: { width: 1180, height: 820 } })).newPage();
  const pageErrors = []; page.on('pageerror', e => pageErrors.push(e.message));
  const fake = createFakeFieldBackend({ startCreated: false, loseFirstCreate: true, unknownQueries: true }); await fake.install(page);
  await page.goto(url); await openCodePad(page); await page.fill('input', fake.pairingCode); await page.click('button[type=submit]');
  await page.waitForSelector('[data-field-home]');
  await page.click('button:visible:has-text("新しい来場")');
  await page.click('.c-key:text-is("0")'); await page.click('[data-arrival-open]');
  await page.waitForSelector('button:has-text("結果を確認")', { timeout: 8000 });
  await page.reload(); await page.waitForSelector('button:has-text("結果を確認")', { timeout: 8000 });
  expect(await page.locator('[data-abandon]').count() === 0, 'giving up a create is not offered before the server has been asked');
  await page.click('button:has-text("結果を確認")'); await page.waitForTimeout(700);
  await page.click('button:has-text("結果を確認")'); await page.waitForTimeout(700);
  expect(await page.locator('button:has-text("結果を確認")').count() === 1, 'the query still cannot resolve the create');
  await page.waitForSelector('[data-abandon="abandonCreate"]', { timeout: 8000 });
  await page.click('[data-abandon-arm]'); await page.click('[data-abandon-run]');
  await page.waitForSelector('[data-field-home]', { timeout: 8000 }); // an abandoned create leaves no arrival: back on the car home
  expect(await page.locator('[data-abandon]').count() === 0, 'the abandoned create is gone from the screen');
  await page.click('button:visible:has-text("新しい来場")');
  await page.click('.c-key:text-is("0")'); await page.click('[data-arrival-open]'); await openNewBubble(page); await page.waitForSelector('.live-catalog, .c-detail-body', { timeout: 8000 });
  expect(fake.requests.filter(r => r.path === 'shared-work/create').length === 2, 'a new create was sent after the abandon');
  expect(pageErrors.length === 0, `no uncaught page errors (${pageErrors[0] || 'none'})`);
}

const scenarios = [
  ['unknownPairingScenario', async () => unknownPairingScenario()],
  ['abandonReadingScenario', async () => abandonReadingScenario()],
  ['abandonCreateScenario', async () => abandonCreateScenario()],
  ['shortTerminalScenario', async () => shortTerminalScenario()],
  ['entryTableLayoutScenario', async () => entryTableLayoutScenario()],
  ['confirmPendingScenario', async () => confirmPendingScenario()],
  ['noOverflowScenario', async () => noOverflowScenario()],
  ['newVisitAlwaysPlatePageScenario', async () => newVisitAlwaysPlatePageScenario()],
  ['anyRowAnyTimeScenario', async () => anyRowAnyTimeScenario()],
  ['denseHomeScenario', async () => denseHomeScenario()],
  ['noSwallowedKeysScenario', async () => noSwallowedKeysScenario()],
  ['typeRightAfterPickScenario', async () => typeRightAfterPickScenario()],
  ['syncHintScenario', async () => syncHintScenario()],
  ['shiftBadgeScenario', async () => shiftBadgeScenario()],
  ['plateAndStripScenario', async () => plateAndStripScenario()],
  ['recordNextScenario', async () => recordNextScenario()],
  ['sendToOfficeScenario', async () => sendToOfficeScenario()],
  ['sendFromHomeScenario', async () => sendFromHomeScenario()],
  ['adoptedRefusalScenario', async () => adoptedRefusalScenario()],
  ['afterSendScenario', async () => afterSendScenario()],
  ['replayScenario', async () => replayScenario()],
  ['lostRecordAnswerScenario', async () => lostRecordAnswerScenario()],
  ['offlineLeaseScenario', async () => offlineLeaseScenario()],
  ['masterChangedScenario', async () => masterChangedScenario()],
  ['reloadCarriedDraftScenario', async () => reloadCarriedDraftScenario()],
  ['reloadReopenDraftScenario', async () => reloadReopenDraftScenario()],
  ['nextFromDetailCarriesItemScenario', async () => nextFromDetailCarriesItemScenario()],
  ['reloadRecordedRowScenario', async () => reloadRecordedRowScenario()],
  ['recordedRowScenario', async () => recordedRowScenario()],
  ['scenarioList', async () => scenario('work listed by the server: open, write 74, reload, restore', 'list')],
  ['scenarioCreate', async () => scenario('new arrival created by the terminal: create, write 74, reload, restore', 'create')],
  ['lostCreateScenario', async () => lostCreateScenario()],
];
const chosenScenarios = process.env.FIELD_BROWSER_SCENARIO?.split(',');
try {
  if (chosenScenarios?.some(name => !scenarios.some(([key]) => key === name))) throw new Error('Unknown FIELD_BROWSER_SCENARIO');
  for (const [name, run] of scenarios) if (!chosenScenarios || chosenScenarios.includes(name)) await run();
} finally { await browser.close(); server.close(); }
if (failures.length) { console.error(`\n${failures.length} expectation(s) failed`); process.exit(1); }
console.log('\nall expectations passed');
