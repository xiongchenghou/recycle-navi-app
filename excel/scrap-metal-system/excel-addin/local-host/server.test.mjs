// 本機配信役の試験。CDN は偽の http サーバで代える（本物の網には出ない）
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createHandler, listen, safeJoin, seed } from './server.mjs';

let tmp, dist, cache, cdn, cdnUrl, cdnFiles, cdnHits, servers, handlers;

async function startCdn() {
  cdn = http.createServer((req, res) => {
    const rel = decodeURIComponent(req.url.replace(/^\/lib\/1\/hosted\//, ''));
    cdnHits.push(rel);
    if (rel in cdnFiles) { res.writeHead(200); res.end(cdnFiles[rel]); } else { res.writeHead(404); res.end(); }
  });
  await new Promise((r) => cdn.listen(0, '127.0.0.1', r));
  cdnUrl = `http://127.0.0.1:${cdn.address().port}/lib/1/hosted/`;
}

async function serve(opts) {
  const h = createHandler({ distDir: dist, cacheDir: cache, upstream: cdnUrl, timeoutMs: 1000, ...opts });
  const srv = await listen(h, { port: 0 });
  servers.push(srv); handlers.push(h);
  const base = `http://127.0.0.1:${srv.address().port}`;
  const get = async (p) => { const r = await fetch(base + p); return { status: r.status, from: r.headers.get('x-served-from'), body: await r.text() }; };
  return { h, srv, get };
}

beforeEach(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-excel-host-'));
  dist = path.join(tmp, 'dist'); cache = path.join(tmp, 'cache');
  fs.mkdirSync(dist, { recursive: true });
  fs.writeFileSync(path.join(dist, 'taskpane.html'), '<p>pane</p>');
  fs.writeFileSync(path.join(tmp, 'secret.txt'), 'SECRET');
  cdnFiles = { 'office.js': 'v1', 'ja-jp/office_strings.js': 'ja' };
  cdnHits = []; servers = []; handlers = [];
  await startCdn();
});
afterEach(async () => {
  for (const s of servers) await new Promise((r) => s.close(r));
  // 裏の取り直しは応答の後も書き続ける。終わるのを待たずに消すと ENOTEMPTY になるか、消した後に作り直される
  for (const h of handlers) await h.settle();
  await new Promise((r) => cdn.close(r));
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe('office.js の写し', () => {
  it('網があるとき CDN から取って保存し、断網後はその写しを出す', async () => {
    const on = await serve();
    expect(await on.get('/office/office.js')).toMatchObject({ status: 200, from: 'upstream', body: 'v1' });
    expect(await on.get('/office/ja-jp/office_strings.js')).toMatchObject({ status: 200, body: 'ja' });
    const off = await serve({ offline: true });
    const hitsBefore = cdnHits.length;
    expect(await off.get('/office/office.js')).toMatchObject({ status: 200, from: 'cache', body: 'v1' });
    expect(await off.get('/office/ja-jp/office_strings.js')).toMatchObject({ status: 200, from: 'cache', body: 'ja' });
    expect(cdnHits.length).toBe(hitsBefore); // 断網側は CDN に一度も出ていない
  });

  it('写しが無く CDN にも届かなければ 504（空や偽物を返さない）', async () => {
    const off = await serve({ offline: true });
    expect((await off.get('/office/office.js')).status).toBe(504);
    await new Promise((r) => cdn.close(r)); cdn = http.createServer(); await new Promise((r) => cdn.listen(0, '127.0.0.1', r));
    const dead = await serve({ upstream: 'http://127.0.0.1:1/', timeoutMs: 300 });
    expect((await dead.get('/office/office.js')).status).toBe(504);
  });

  it('写しがあれば即それを返し、裏で一式そろえて最新に入れ替える', async () => {
    const a = await serve({ refreshEveryMs: 0 });
    await a.get('/office/office.js'); await a.get('/office/ja-jp/office_strings.js');
    cdnFiles['office.js'] = 'v2'; cdnFiles['ja-jp/office_strings.js'] = 'ja2';
    expect(await a.get('/office/office.js')).toMatchObject({ from: 'cache', body: 'v1' });
    await a.h.settle();
    expect(await a.get('/office/office.js')).toMatchObject({ from: 'cache', body: 'v2' });
    expect(await a.get('/office/ja-jp/office_strings.js')).toMatchObject({ body: 'ja2' });
  });

  it('一式のうち 1 つでも取れなければ何も入れ替えない（新旧を混ぜない）', async () => {
    const a = await serve({ refreshEveryMs: 0 });
    await a.get('/office/office.js'); await a.get('/office/ja-jp/office_strings.js');
    cdnFiles['office.js'] = 'v2'; delete cdnFiles['ja-jp/office_strings.js'];
    await a.get('/office/office.js');
    await a.h.settle();
    expect(await a.get('/office/office.js')).toMatchObject({ body: 'v1' });
    expect(await a.get('/office/ja-jp/office_strings.js')).toMatchObject({ body: 'ja' });
  });

  it('入れ替えの途中で 1 つ書けなければ、書いた分も元へ戻す（Windows で別のソフトがつかんでいるとき）', async () => {
    const logs = [];
    const a = await serve({ refreshEveryMs: 0, log: (s) => logs.push(s) });
    await a.get('/office/office.js'); await a.get('/office/ja-jp/office_strings.js');
    await a.h.settle();
    cdnFiles['office.js'] = 'v2'; cdnFiles['ja-jp/office_strings.js'] = 'ja2';
    const real = fsp.rename;
    const spy = vi.spyOn(fsp, 'rename').mockImplementation(async (from, to) => {
      if (to.endsWith('office_strings.js')) throw Object.assign(new Error('EPERM: locked'), { code: 'EPERM' });
      return real(from, to);
    });
    try { await a.get('/office/office.js'); await a.h.settle(); } finally { spy.mockRestore(); }
    const read = (f) => fs.readFileSync(path.join(cache, 'office', f), 'utf8');
    expect([read('office.js'), read('ja-jp/office_strings.js')]).toEqual(['v1', 'ja']);
    expect(logs.join()).toContain('EPERM');
    expect(fs.readdirSync(path.join(cache, 'office'), { recursive: true }).filter((f) => f.endsWith('.tmp'))).toEqual([]);
  });

  it('同時に読まれた名前を seen.json に全部残す（落ちると、起動し直した後の取り直しから漏れて新旧が混ざる）', async () => {
    const names = Array.from({ length: 8 }, (_, i) => `f${i}.js`);
    for (let round = 0; round < 10; round++) {
      fs.rmSync(cache, { recursive: true, force: true });
      fs.mkdirSync(path.join(cache, 'office'), { recursive: true });
      for (const n of names) fs.writeFileSync(path.join(cache, 'office', n), 'x');
      const a = await serve({ offline: true });
      await Promise.all(names.map((n) => a.get(`/office/${n}`)));
      await a.h.settle();
      expect(JSON.parse(fs.readFileSync(path.join(cache, 'seen.json'), 'utf8'))).toEqual(names);
    }
  });

  it('取り直しは間隔を空ける（毎回 CDN に出ない）', async () => {
    const a = await serve({ refreshEveryMs: 60_000 });
    await a.get('/office/office.js');
    await a.get('/office/office.js'); await a.h.settle();
    const n = cdnHits.length;
    await a.get('/office/office.js'); await a.get('/office/office.js'); await a.h.settle();
    expect(cdnHits.length).toBe(n);
  });

  it('使われた名前を覚え、seed で全部先取りする（CDN に無い名前は覚えない）', async () => {
    const a = await serve();
    await a.get('/office/ja-jp/office_strings.js');
    expect((await a.get('/office/nope.js')).status).toBe(504);
    await new Promise((r) => setTimeout(r, 50));
    const seen = JSON.parse(fs.readFileSync(path.join(cache, 'seen.json'), 'utf8'));
    expect(seen).toContain('ja-jp/office_strings.js');
    expect(seen).not.toContain('nope.js');
    fs.rmSync(path.join(cache, 'office'), { recursive: true });
    const r = await seed({ cacheDir: cache, upstream: cdnUrl, timeoutMs: 1000 });
    expect(r.failed).not.toContain('office.js');
    expect(fs.readFileSync(path.join(cache, 'office', 'ja-jp', 'office_strings.js'), 'utf8')).toBe('ja');
  });
});

describe('守り', () => {
  it('dist と写しの外のファイルは出さない', async () => {
    const a = await serve();
    for (const p of ['/../secret.txt', '/%2e%2e/secret.txt', '/office/../../secret.txt', '/office/%2e%2e%2f%2e%2e%2fsecret.txt', '/..%5csecret.txt']) {
      const r = await a.get(p);
      expect(r.body, p).not.toContain('SECRET');
    }
    expect(safeJoin('/a/b', '../c')).toBe(path.resolve('/a/b/c'));
    expect(safeJoin('/a/b', 'x\0y')).toBeNull();
  });

  it('127.0.0.1 だけで待ち受ける', async () => {
    const a = await serve();
    expect(a.srv.address().address).toBe('127.0.0.1');
  });

  it('画面は dist から出し、書き込みの方法は断る', async () => {
    const a = await serve();
    expect(await a.get('/')).toMatchObject({ status: 200, body: '<p>pane</p>' });
    const r = await fetch(`http://127.0.0.1:${a.srv.address().port}/taskpane.html`, { method: 'POST' });
    expect(r.status).toBe(405);
  });

  it('/api の転送では Origin を外す（本番の CORS 許可リストで 403 にならない）・他の頭と中身はそのまま', async () => {
    let seen;
    const api = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { seen = { h: req.headers, b, url: req.url }; res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); }); });
    await new Promise((r) => api.listen(0, '127.0.0.1', r));
    servers.push(api);
    const { srv } = await serve({ apiProxy: `http://127.0.0.1:${api.address().port}` });
    const base = `http://127.0.0.1:${srv.address().port}`;
    const r = await fetch(base + '/api/auth/login', { method: 'POST', headers: { origin: 'https://localhost:3100', authorization: 'Bearer x', 'content-type': 'application/json' }, body: '{"a":1}' });
    expect(r.status).toBe(200);
    expect(seen.url).toBe('/api/auth/login');
    expect(seen.h.origin).toBeUndefined();
    expect(seen.h.authorization).toBe('Bearer x');
    expect(seen.b).toBe('{"a":1}');
  });
});
