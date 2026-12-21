// 本機常駐の小さな配信役（大王 2026-11-17 裁定「A 本机常驻小服务」）。
// 断網でも Excel の加载项が開くように、面板の画面（dist/）と office.js を本機から出す。
//  - 127.0.0.1 だけで待ち受ける（LAN には出さない）。出すのは静的ファイルと office.js の写しだけ。
//  - /office/* は微軟 CDN（appsforoffice.microsoft.com/lib/1/hosted/）の写し。
//    写しがあれば即それを返す。office.js が読まれたら（多くて 1 時間に 1 回）裏で一式を取り直し、全部そろったときだけ入れ替える。
//    写しが無ければ CDN から取って保存して返す。CDN に届かず写しも無ければ 504。
//  - office.js は自分の script の位置から追加の文件（excel-mac-16.00.js・ja-jp/office_strings.js など）を読む。
//    要求された名前は seen.json に残し、次の --seed で網があるうちに先取りする。
//  - API_PROXY を設定したときだけ /api/* をそこへ転送する（本地試験用。本番の面板は API を直接呼ぶ）。
// 依存は Node 標準だけ（Windows の柜台 PC に npm install 無しで置ける）。
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import http from 'node:http';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const CDN_BASE = 'https://appsforoffice.microsoft.com/lib/1/hosted/';
// 網があるうちに先取りする最小の組（Mac / Windows の Excel・日本語）。足りない名前は seen.json で補う
export const SEED = [
  'office.js',
  'excel-mac-16.00.js', 'excel-win32-16.01.js', 'excel-web-16.00.js',
  'ja-jp/office_strings.js', 'en-us/office_strings.js',
  'telemetry/oteljs_agave.js',
];

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8',
};
const typeOf = (p) => TYPES[path.extname(p).toLowerCase()] || 'application/octet-stream';

/** base の下に収まる実パスだけ返す（../ や NUL は null） */
export function safeJoin(base, rel) {
  if (rel.includes('\0')) return null;
  const p = path.resolve(base, '.' + path.posix.normalize('/' + rel.replace(/\\/g, '/')));
  const root = path.resolve(base);
  return p === root || p.startsWith(root + path.sep) ? p : null;
}

/** CDN の 1 文件を取る。失敗は null（例外にしない） */
async function fetchUpstream(upstream, rel, timeoutMs) {
  try {
    const r = await fetch(upstream + rel, { signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
    if (!r.ok) return null;
    return Buffer.from(await r.arrayBuffer());
  } catch { return null; }
}

async function writeTmp(file, buf) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
  await fsp.writeFile(tmp, buf);
  return tmp;
}

async function writeAtomic(file, buf) {
  await fsp.rename(await writeTmp(file, buf), file);
}

/**
 * 一式をまとめて入れ替える。先に全部を隣へ書き切ってから名前を替え、途中で 1 つでも替えられなければ
 * （Windows では別のソフトがつかんでいるファイルの rename が失敗する）替えた分を元へ戻して例外にする
 */
async function replaceSet(files, log) {
  const staged = [];
  const done = [];
  try {
    for (const [file, buf] of files) staged.push([file, await writeTmp(file, buf)]);
    for (const [file, tmp] of staged) {
      const old = await fsp.readFile(file).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
      await fsp.rename(tmp, file);
      done.push([file, old]);
    }
  } catch (e) {
    for (const [file, old] of done.reverse()) {
      try { if (old) await writeAtomic(file, old); else await fsp.rm(file, { force: true }); }
      catch (e2) { log(`office refresh: could not restore ${path.basename(file)}: ${e2.message}`); }
    }
    throw e;
  } finally {
    for (const [, tmp] of staged) await fsp.rm(tmp, { force: true }).catch(() => {}); // 名前を替え終えた分はもう無い
  }
}

/**
 * @param {{distDir:string, cacheDir:string, upstream?:string, offline?:boolean, timeoutMs?:number, refreshEveryMs?:number, apiProxy?:string, log?:(s:string)=>void}} o
 */
export function createHandler(o) {
  const upstream = o.upstream || CDN_BASE;
  const timeoutMs = o.timeoutMs ?? 4000;
  const log = o.log || (() => {});
  const seenFile = path.join(o.cacheDir, 'seen.json');
  const refreshEveryMs = o.refreshEveryMs ?? 60 * 60 * 1000;
  let lastRefresh = 0;
  let refreshJob = null;
  let seenJob = Promise.resolve();
  let seen = new Set();
  try { seen = new Set(JSON.parse(fs.readFileSync(seenFile, 'utf8'))); } catch { /* 初回 */ }
  const remember = (rel) => {
    if (seen.has(rel)) return;
    seen.add(rel);
    // 1 本ずつ順に書く。同時に書くと、古い一覧が後から着いて新しい名前を消す
    seenJob = seenJob
      .then(() => writeAtomic(seenFile, Buffer.from(JSON.stringify([...seen].sort(), null, 1))))
      .catch((e) => log(`seen.json not saved: ${e.message}`));
  };
  const officeDir = path.join(o.cacheDir, 'office');

  /** 網があるうちに写しを「一式そろえて」入れ替える。1 つでも取れなければ何も替えない（新 office.js と古い付属文件の混在を作らない） */
  function refreshSet() {
    if (o.offline || refreshJob || Date.now() - lastRefresh < refreshEveryMs) return;
    lastRefresh = Date.now();
    refreshJob = (async () => {
      const names = [...new Set(['office.js', ...seen])];
      const got = [];
      for (const rel of names) {
        const b = await fetchUpstream(upstream, rel, timeoutMs);
        if (!b) { log(`office refresh skipped (could not fetch ${rel})`); return; }
        got.push([rel, b]);
      }
      await replaceSet(got.map(([rel, b]) => [safeJoin(officeDir, rel), b]).filter(([f]) => f), log);
    })().catch((e) => log(`office refresh failed, kept the old copy: ${e.message}`)).finally(() => { refreshJob = null; });
  }

  async function office(rel, res) {
    const file = rel && safeJoin(officeDir, rel);
    if (!file) return send(res, 400, 'bad path');
    let cached = null;
    try { cached = await fsp.readFile(file); } catch { /* 無い */ }
    if (cached) {
      remember(rel);
      send(res, 200, cached, typeOf(file), 'cache');
      if (rel === 'office.js') refreshSet(); // 入口の office.js が読まれたら（多くて 1 時間に 1 回）一式を取り直す
      return;
    }
    const fresh = o.offline ? null : await fetchUpstream(upstream, rel, timeoutMs);
    if (!fresh) { log(`office miss (no network, no copy): ${rel}`); return send(res, 504, 'office.js copy missing'); }
    await writeAtomic(file, fresh);
    remember(rel); // 実在する名前だけ覚える（打ち間違いの 404 を seed に混ぜない）
    send(res, 200, fresh, typeOf(file), 'upstream');
  }

  async function staticFile(rel, res) {
    const file = safeJoin(o.distDir, rel || 'taskpane.html');
    if (!file) return send(res, 400, 'bad path');
    try {
      const st = await fsp.stat(file);
      if (!st.isFile()) return send(res, 404, 'not found');
      send(res, 200, await fsp.readFile(file), typeOf(file), 'dist');
    } catch { send(res, 404, 'not found'); }
  }

  function proxyApi(req, res) {
    const target = new URL(req.url, o.apiProxy);
    const lib = target.protocol === 'https:' ? https : http;
    // Origin は外す: 面板と /api は同じ https://localhost:3100 で、ブラウザの同一オリジン検査はもう済んでいる。
    // 付けたまま本番へ送ると、後端の CORS 許可リスト（localhost を含まない）で 403 になり、ログインすらできない
    const { origin: _origin, ...headers } = req.headers;
    const up = lib.request(target, { method: req.method, headers: { ...headers, host: target.host } }, (r) => {
      res.writeHead(r.statusCode || 502, r.headers);
      r.pipe(res);
    });
    up.on('error', () => send(res, 502, 'api unreachable'));
    req.pipe(up);
  }

  const handler = async (req, res) => {
    try {
      const u = new URL(req.url || '/', 'http://x');
      let p;
      try { p = decodeURIComponent(u.pathname); } catch { return send(res, 400, 'bad path'); }
      if (o.apiProxy && p.startsWith('/api/')) return proxyApi(req, res);
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'method not allowed');
      if (p === '/__health') return send(res, 200, JSON.stringify({ ok: true, offline: !!o.offline }), 'application/json');
      if (p.startsWith('/office/')) return await office(p.slice('/office/'.length), res);
      return await staticFile(p.replace(/^\/+/, ''), res);
    } catch (e) {
      log(`error: ${e && e.message}`);
      send(res, 500, 'error');
    }
  };
  /** 試験用: 裏で書いているもの（取り直しと seen.json）が終わるのを待つ */
  handler.settle = async () => { await refreshJob; await seenJob; };
  return handler;
}

function send(res, status, body, type = 'text/plain; charset=utf-8', source) {
  if (res.headersSent) return;
  const headers = { 'content-type': type, 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' };
  if (source) headers['x-served-from'] = source;
  res.writeHead(status, headers);
  res.end(body);
}

/** 網があるうちに SEED と seen.json の名前を全部取り直す。戻り値は取れた数・取れなかった名前 */
export async function seed({ cacheDir, upstream = CDN_BASE, timeoutMs = 15000 }) {
  let names = [...SEED];
  try { names = [...new Set([...SEED, ...JSON.parse(fs.readFileSync(path.join(cacheDir, 'seen.json'), 'utf8'))])]; } catch { /* 無し */ }
  const failed = [];
  let ok = 0;
  for (const rel of names) {
    const file = safeJoin(path.join(cacheDir, 'office'), rel);
    const b = file && await fetchUpstream(upstream, rel, timeoutMs);
    if (b) { await writeAtomic(file, b); ok++; } else failed.push(rel);
  }
  return { ok, failed };
}

/** 127.0.0.1 だけで待ち受ける（host を他に変える口は作らない） */
export function listen(handler, { port, tls }) {
  const srv = tls ? https.createServer(tls, handler) : http.createServer(handler);
  return new Promise((resolve, reject) => {
    srv.once('error', reject);
    srv.listen(port, '127.0.0.1', () => resolve(srv));
  });
}

async function main() {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const env = process.env;
  const cacheDir = env.RN_EXCEL_CACHE || path.join(os.homedir(), '.recycle-navi-excel');
  if (process.argv.includes('--seed')) {
    const r = await seed({ cacheDir });
    console.log(`seed: ${r.ok} ok` + (r.failed.length ? `, failed: ${r.failed.join(', ')}` : ''));
    process.exit(r.failed.includes('office.js') ? 1 : 0);
  }
  const certDir = env.RN_EXCEL_CERT_DIR || path.join(os.homedir(), '.office-addin-dev-certs');
  const tls = { cert: fs.readFileSync(path.join(certDir, 'localhost.crt')), key: fs.readFileSync(path.join(certDir, 'localhost.key')) };
  const port = Number(env.PORT) || 3100;
  const handler = createHandler({
    distDir: env.RN_EXCEL_DIST || path.join(here, '..', 'dist'),
    cacheDir,
    offline: env.OFFLINE === '1', // 試験用: CDN へ一切出ない
    apiProxy: env.API_PROXY || undefined,
    log: (s) => console.log(new Date().toISOString(), s),
  });
  await listen(handler, { port, tls });
  console.log(`excel local host: https://localhost:${port} (127.0.0.1 only)${env.OFFLINE === '1' ? ' OFFLINE' : ''}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => { console.error(e && e.message); process.exit(1); });
}
