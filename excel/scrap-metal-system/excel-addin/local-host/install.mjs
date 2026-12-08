// Excel 网页面板（開単パネル）の一键安装。Node 標準だけ＋office-addin-dev-certs（証書）。
//   node local-host/install.mjs            … 入れる（何度実行してもよい。壊れた所だけ直す）
//   node local-host/install.mjs --check    … 状態を見るだけ（何も変えない）
//   node local-host/install.mjs --api http://localhost:8091 … 試験（/api の転送先を変える。既定は本番）
//   node local-host/install.mjs --uninstall… 自動起動と登録を外す（写し・証書は残す）
//   node local-host/install.mjs --fix-book <ブック.xlsx> … 開くたびに「アドイン エラー」が出るブックを直す（元は .bak-日時 で残す）
//   node local-host/install.mjs --fix-book <ブック.xlsx> --manifest manifest.prod.xml --from-id <本機版の Id>
//        … 本機版の面板を覚えているブックを、正式版（別の Id・網上・大王 11-20。店の Windows は webInstaller の 2-fix-book でも同じ）へ付け替える
//   node <置き場>\local-host\install.mjs --repair … 修復（スタート「Excel パネル修復」から）。写しは触らず、配信役の起こし直し＋Excel 登録のやり直しだけ。証書は触らない＝「はい」は出ない
// やること: ①本体を本機の置き場へ写す（node 本体ごと＝あとで Node を消しても動く）
//           ②証書（本機だけの CA。秘密鍵は本機から出さない。有効 800 日）
//           ③office.js の写しを先に取る（断網でも開けるように）
//           ④ログイン時に自動起動（Mac=LaunchAgent / Windows=HKCU\…\Run。どちらも管理者不要）
//           ⑤Excel へ面板を登録（Mac=wef フォルダ / Windows=HKCU\…\WEF\Developer）
//           ⑥https://localhost:3100 が応えるか確かめる
// ⚠️ Windows 部分は未実測（2026-11-17 時点、実機なし）。店の Windows 電脑で確かめるまで「動く」と言わない。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import https from 'node:https';
import crypto from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

export const LABEL = 'jp.recycle-navi.excel-panel';
export const RUN_NAME = 'RecycleNaviExcelPanel';
export const PORT = 3100;
/** Apple は 825 日を超える TLS 証書を拒む。余裕を見て 800 日 */
export const CERT_DAYS = 800;
/** 残りがこれを切ったら入れ直しで更新する */
export const RENEW_BELOW_DAYS = 60;
/** 面板の /api を転送する先（本番）。試験では --api http://localhost:8091 */
export const DEFAULT_API = 'https://api.recycle-navi.co.jp';

/** 置き場所（純関数。試験で使う） */
export function plan({ platform, home, localAppData, uid }) {
  const win = platform === 'win32';
  const appDir = win
    ? path.win32.join(localAppData || path.win32.join(home, 'AppData', 'Local'), 'RecycleNavi', 'ExcelPanel')
    : path.posix.join(home, 'Library', 'Application Support', 'RecycleNavi', 'ExcelPanel');
  const j = win ? path.win32.join : path.posix.join;
  return {
    win,
    appDir,
    node: j(appDir, win ? 'node.exe' : 'node'),
    server: j(appDir, 'local-host', 'server.mjs'),
    dist: j(appDir, 'dist'),
    manifest: j(appDir, 'manifest.xml'),
    cacheDir: j(appDir, 'office-cache'),
    logDir: j(appDir, 'logs'),
    certDir: j(home, '.office-addin-dev-certs'),
    launcher: win ? j(appDir, 'start-hidden.vbs') : undefined,
    installer: j(appDir, 'local-host', 'install.mjs'),
    /** スタート メニューの「Excel パネル修復」（台帳 1 行目の退路の案内が指す先・当前用户の Programs だけ） */
    repairLnk: win ? path.win32.join(home, 'AppData', 'Roaming', 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Excel パネル修復.lnk') : undefined,
    plist: win ? undefined : path.posix.join(home, 'Library', 'LaunchAgents', `${LABEL}.plist`),
    wefDir: win ? undefined : path.posix.join(home, 'Library', 'Containers', 'com.microsoft.Excel', 'Data', 'Documents', 'wef'),
    domain: win ? undefined : `gui/${uid}`,
  };
}

export function serverEnv(p, api = DEFAULT_API) {
  return { RN_EXCEL_DIST: p.dist, RN_EXCEL_CACHE: p.cacheDir, RN_EXCEL_CERT_DIR: p.certDir, PORT: String(PORT), API_PROXY: api };
}

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Mac: ログイン時に起動し、落ちたら起こし直す */
export function launchAgentPlist(p, api) {
  const env = Object.entries(serverEnv(p, api)).map(([k, v]) => `    <key>${xml(k)}</key><string>${xml(v)}</string>`).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${LABEL}</string>
  <key>ProgramArguments</key>
  <array><string>${xml(p.node)}</string><string>${xml(p.server)}</string></array>
  <key>EnvironmentVariables</key>
  <dict>
${env}
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>10</integer>
  <key>StandardOutPath</key><string>${xml(path.posix.join(p.logDir, 'server.log'))}</string>
  <key>StandardErrorPath</key><string>${xml(path.posix.join(p.logDir, 'server.log'))}</string>
</dict>
</plist>
`;
}

/** Windows: 黒い窓を出さずに起動し、落ちたら 10 秒後に起こし直す（未実測） */
export function winLauncherVbs(p, api) {
  const q = (s) => String(s).replace(/"/g, '""');
  const env = Object.entries(serverEnv(p, api)).map(([k, v]) => `e("${k}") = "${q(v)}"`).join('\n');
  const log = path.win32.join(p.logDir, 'server.log');
  return `' Excel 网页面板 本機配信役の起動（自動生成。手で直さない）
Set sh = CreateObject("WScript.Shell")
Set e = sh.Environment("PROCESS")
${env}
Do
  sh.Run "cmd /c """"${q(p.node)}"" ""${q(p.server)}"" >> ""${q(log)}"" 2>&1""", 0, True
  WScript.Sleep 10000
Loop
`;
}

/**
 * .vbs を書くときのバイト列。WScript は先頭に BOM（FF FE）があるときだけ UTF-16 として読む。
 * BOM 無しの UTF-16 や UTF-8 は日本語版 Windows の ANSI（cp932）で読まれ、本文が化けて起動役が動かない
 */
export function winLauncherBytes(p, api) {
  return Buffer.from('\ufeff' + winLauncherVbs(p, api), 'utf16le');
}

/**
 * 起動役を放して起こす。起動役は「落ちたら起こし直す」無限ループなので、終わるのを待つ execFileSync で呼ぶと
 * 安装がそこで永遠に止まる。切り離して（detached・unref）すぐ戻る
 */
export function launchDetached(launcher, { spawnFn = spawn } = {}) {
  const child = spawnFn('wscript.exe', [launcher], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  return child;
}

/** スタートの「Excel パネル修復」を作る PowerShell の引数（管理者不要・当前用户の Programs）。値はすべて ' を重ねて囲む */
export function winRepairShortcutArgs(p) {
  const q = (s) => `'${String(s).replace(/'/g, "''")}'`;
  const cmd = [
    `$s = (New-Object -ComObject WScript.Shell).CreateShortcut(${q(p.repairLnk)})`,
    `$s.TargetPath = ${q(p.node)}`,
    `$s.Arguments = ${q(`"${p.installer}" --repair`)}`,
    `$s.WorkingDirectory = ${q(p.appDir)}`,
    `$s.Description = ${q('開単パネルが開かないとき: 本機の配信役を起こし直して Excel へ登録し直す')}`,
    '$s.Save()',
  ].join('; ');
  return ['-NoProfile', '-Command', cmd];
}

/** reg.exe の引数（execFileSync にそのまま渡す。シェルを通さない） */
export function winRegArgs(p, manifestId) {
  return {
    run: ['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', RUN_NAME, '/t', 'REG_SZ', '/d', `wscript.exe "${p.launcher}"`, '/f'],
    wef: ['add', 'HKCU\\Software\\Microsoft\\Office\\16.0\\WEF\\Developer', '/v', manifestId, '/t', 'REG_SZ', '/d', p.manifest, '/f'],
    unRun: ['delete', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', RUN_NAME, '/f'],
    unWef: ['delete', 'HKCU\\Software\\Microsoft\\Office\\16.0\\WEF\\Developer', '/v', manifestId, '/f'],
  };
}

/** 証書の残り日数（読めなければ -1） */
export function certDaysLeft(pem, now = Date.now()) {
  try {
    const c = new crypto.X509Certificate(pem);
    return Math.floor((Date.parse(c.validTo) - now) / 86_400_000);
  } catch { return -1; }
}

export function manifestId(xmlText) {
  const m = /<Id>\s*([0-9a-fA-F-]{36})\s*<\/Id>/.exec(xmlText);
  if (!m) throw new Error('manifest.xml に <Id> がありません');
  return m[1];
}

/* ---------- ここから本機を触る ---------- */

/** 単体で動く node か（Homebrew 版は共有ライブラリが要るので写すと動かない） */
function runs(bin) {
  try { execFileSync(bin, ['-e', '0'], { stdio: 'ignore', timeout: 15000 }); return true; } catch { return false; }
}

/**
 * node 本体を写して試し、動けばそれを使う（公式 nodejs.org 版は単体ファイル）。
 * 動かなければ写しを消し、アップグレードしても変わらない場所の node を使う（画面に言う）。
 */
export function pickNode(p, say, { exec = process.execPath, stable = ['/opt/homebrew/bin/node', '/usr/local/bin/node'], tryRun = runs, exists = fs.existsSync } = {}) {
  const same = (a, b) => { const r = (x) => path.resolve(x); return p.win ? r(a).toLowerCase() === r(b).toLowerCase() : r(a) === r(b); };
  if (!same(exec, p.node)) { // 修復は置き場の node 自身で走る: 自分の上へは写さない（Windows は動いている exe を上書きできず止まる）
    fs.copyFileSync(exec, p.node);
    if (!p.win) fs.chmodSync(p.node, 0o755);
  }
  if (tryRun(p.node)) { say('   node: 本体ごと写しました（あとで Node を消しても動く）'); return p.node; }
  fs.rmSync(p.node, { force: true });
  const alt = [...stable.filter(exists), exec].find(tryRun);
  if (!alt) throw new Error('動く node が見つかりません（nodejs.org の公式版を入れてください）');
  say(`   ⚠️ node: この Node は写すと動かない作り（Homebrew 等）なので ${alt} を使います。Node を消すと面板の配信役も止まります`);
  return alt;
}

function copyTree(src, dst) {
  fs.rmSync(dst, { recursive: true, force: true });
  fs.cpSync(src, dst, { recursive: true });
}

function health(p, tries = 15) {
  const ca = fs.readFileSync(path.join(p.certDir, 'ca.crt'));
  return new Promise((resolve) => {
    const once = (n) => {
      const req = https.get({ host: 'localhost', port: PORT, path: '/__health', ca, timeout: 2000 }, (res) => {
        res.resume();
        if (res.statusCode === 200) resolve(true); else if (n > 1) setTimeout(() => once(n - 1), 1000); else resolve(false);
      });
      req.on('error', () => (n > 1 ? setTimeout(() => once(n - 1), 1000) : resolve(false)));
      req.on('timeout', () => req.destroy());
    };
    once(tries);
  });
}

function certState(p) {
  const f = path.join(p.certDir, 'localhost.crt');
  return fs.existsSync(f) ? certDaysLeft(fs.readFileSync(f)) : -1;
}

/** Mac: ログインキーチェーンへ信頼登録（sudo を使わない。パスワードは OS の窓で本人が入れる） */
export function macTrustArgs(caPath, home = os.homedir()) {
  return ['add-trusted-cert', '-r', 'trustRoot', '-k', path.posix.join(home, 'Library', 'Keychains', 'login.keychain-db'), caPath];
}
export function macUntrustArgs(sha1, home = os.homedir()) {
  return ['delete-certificate', '-Z', sha1, path.posix.join(home, 'Library', 'Keychains', 'login.keychain-db')];
}
const sha1Of = (pem) => { try { return new crypto.X509Certificate(pem).fingerprint.replace(/:/g, ''); } catch { return undefined; } };

/**
 * 証書の作り直し。途中で失敗しても今動いている証書を壊さない順番:
 *   1) 別フォルダに新しい一式を作る  2) 新しい CA を信頼（ここだけパスワード）
 *   3) 成功してから差し替え（古いのは old-日付 に残す）  4) 古い CA の信頼を外す（できなければ言うだけ）
 * office-addin-dev-certs の ensure/uninstall は Mac で必ず sudo を呼ぶので使わない（2026-11-17 実測で失敗）。
 */
export async function ensureCerts(p, say, { run = execFileSync, dc: dcIn } = {}) {
  const left = certState(p);
  if (left >= RENEW_BELOW_DAYS) { say(`② 証書: そのまま（残り ${left} 日）`); return; }
  say(left >= 0 ? `② 証書: 残り ${left} 日なので作り直します` : '② 証書: 新しく作ります');
  const dc = dcIn ?? (await import('office-addin-dev-certs'));
  const fresh = fs.mkdtempSync(path.join(p.certDir + '-new-'));
  const f = (n) => path.join(fresh, n);
  await dc.generateCertificates(f('ca.crt'), f('localhost.crt'), f('localhost.key'), CERT_DAYS, ['127.0.0.1', 'localhost']);
  say(p.win
    ? '   Windows の「この証明書をインストールしますか」に「はい」を押してください'
    : '   Mac のパスワードを聞かれたら、この Mac にログインするときのパスワードを入れてください（本人が入力）');
  try {
    if (p.win) await dc.installCaCertificate(f('ca.crt'), false);
    else run('security', macTrustArgs(f('ca.crt')), { stdio: 'inherit' });
  } catch (e) {
    fs.rmSync(fresh, { recursive: true, force: true });
    throw new Error(`新しい証書を信頼に入れられませんでした（今の証書はそのまま。残り ${left} 日）: ${e.message}`);
  }
  const oldCa = fs.existsSync(path.join(p.certDir, 'ca.crt')) ? fs.readFileSync(path.join(p.certDir, 'ca.crt')) : undefined;
  if (fs.existsSync(p.certDir)) fs.renameSync(p.certDir, `${p.certDir}-old-${new Date().toISOString().slice(0, 10)}-${Date.now()}`);
  fs.renameSync(fresh, p.certDir);
  say(`   → 新しい証書 残り ${certState(p)} 日（古いのは ${path.basename(p.certDir)}-old-… に残しました）`);
  const old = oldCa && sha1Of(oldCa);
  if (old && !p.win) {
    try { run('security', macUntrustArgs(old), { stdio: 'ignore' }); say('   古い CA の信頼を外しました'); }
    catch { say('   （古い CA の信頼は外せませんでした。鍵はもう無いので害はありません）'); }
  }
}

// ── Excel が開いているか（夫人の打ちかけを守る。強制終了は絶対にしない） ──
export const EXCEL_OPEN_MSG = [
  '',
  '  ████████████████████████████████████████',
  '    Excel を全部閉じてから、もう一度',
  '    （何も変えていません）',
  '  ████████████████████████████████████████',
  '',
].join('\n');
/** tasklist / pgrep の出力 → 開いているか（純関数） */
export function excelOpenIn(platform, out) {
  const s = String(out ?? '');
  return platform === 'win32' ? /^\s*EXCEL\.EXE\s/im.test(s) : /^\s*\d+\s*$/m.test(s);
}
function excelOpen() {
  try {
    if (process.platform === 'win32') return excelOpenIn('win32', execFileSync('tasklist', ['/FI', 'IMAGENAME eq EXCEL.EXE', '/NH'], { encoding: 'utf8' }));
    return excelOpenIn(process.platform, execFileSync('pgrep', ['-x', 'Microsoft Excel'], { encoding: 'utf8' }));
  } catch { return false; } // pgrep は 0 件で終了コード 1
}

// ── manifest の版は固定 ──
// 11-19 Mac 実測: ブックが覚えている面板の版（xl/webextensions/webextension*.xml の <we:reference version>）が
// 入っている manifest と完全一致しないと、開くたびに「アドイン エラー：このアドインは使用できなくなりました」。
// 低い版も高い版も駄目。面板を一度でも開いて保存したブックは全部この印を持つ → 版を上げる＝店のブックが全部エラー。
// 上げるなら、店のブックを --fix-book で直す段取りとセットで（install.test.mjs が固定値を見張る）。
export const PINNED_MANIFEST_VERSION = '0.2.0.1';
export function manifestVersion(xmlText) {
  const m = /<Version>\s*([0-9.]+)\s*<\/Version>/.exec(xmlText);
  if (!m) throw new Error('manifest.xml に <Version> がありません');
  return m[1];
}

// ── xlsx（zip）の最小の読み書き。中央ディレクトリを読み、該当の部品だけ詰め直す ──
function zipEntries(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('xlsx ではありません（zip の終わりが見つからない）');
  const count = buf.readUInt16LE(eocd + 10), cdOff = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || cdOff === 0xffffffff) throw new Error('ZIP64 のブックは扱えません');
  const out = [];
  let o = cdOff;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(o) !== 0x02014b50) throw new Error('xlsx が壊れています（中央ディレクトリ）');
    const nameLen = buf.readUInt16LE(o + 28), extraLen = buf.readUInt16LE(o + 30), commLen = buf.readUInt16LE(o + 32);
    const local = buf.readUInt32LE(o + 42);
    const lNameLen = buf.readUInt16LE(local + 26), lExtraLen = buf.readUInt16LE(local + 28);
    out.push({
      cd: buf.subarray(o, o + 46 + nameLen + extraLen + commLen),
      name: buf.subarray(o + 46, o + 46 + nameLen).toString('utf8'),
      method: buf.readUInt16LE(o + 10),
      compSize: buf.readUInt32LE(o + 20),
      localHead: buf.subarray(local, local + 30 + lNameLen + lExtraLen),
      dataOff: local + 30 + lNameLen + lExtraLen,
    });
    o += 46 + nameLen + extraLen + commLen;
  }
  return { out, eocd };
}
function entryData(buf, e) {
  const raw = buf.subarray(e.dataOff, e.dataOff + e.compSize);
  if (e.method === 0) return Buffer.from(raw);
  if (e.method === 8) return zlib.inflateRawSync(raw);
  throw new Error(`扱えない圧縮方式 ${e.method}: ${e.name}`);
}
const WEBEXT = /^xl\/webextensions\/webextension\d*\.xml$/;
/** 我々の id を持つ <we:reference …/> の版を読む／差し替える */
function refTag(text, id) {
  for (const m of text.matchAll(/<we:reference\b[^>]*>/gi)) if (m[0].includes(`id="${id}"`)) {
    const v = /\bversion="([^"]*)"/.exec(m[0]);
    if (v) return { tag: m[0], index: m.index, version: v[1] };
  }
  return undefined;
}
/** ブックが覚えている面板の版（無ければ undefined） */
export function bookRefVersion(buf, id) {
  const { out } = zipEntries(buf);
  for (const e of out) if (WEBEXT.test(e.name)) {
    const t = refTag(entryData(buf, e).toString('utf8'), id);
    if (t) return t.version;
  }
  return undefined;
}
/** 版だけ書き換えた新しいブック。他の部品はバイト単位でそのまま */
export function fixBookVersion(buf, id, version) {
  return fixBookRef(buf, id, id, version);
}
/**
 * fromId の面板の印を toId・version に付け替えた新しいブック（同じ Id なら版だけ）。他の部品はバイト単位でそのまま。
 * store / storeType は触らない（正式版も 1 台ずつの開発者登録＝Excel が書くのは同じ developer / Registry・11-20 訂正）
 */
export function fixBookRef(buf, fromId, toId, version) {
  const { out, eocd } = zipEntries(buf);
  let from, changed = false;
  const parts = [], cds = [];
  let off = 0;
  for (const e of out) {
    let head = Buffer.from(e.localHead), cd = Buffer.from(e.cd), data = buf.subarray(e.dataOff, e.dataOff + e.compSize);
    if (WEBEXT.test(e.name)) {
      const text = entryData(buf, e).toString('utf8');
      const t = refTag(text, fromId);
      if (t) {
        from = t.version;
        if (from !== version || fromId !== toId) {
          const tag = t.tag.replace(/\bversion="[^"]*"/, `version="${version}"`).replace(`id="${fromId}"`, `id="${toId}"`);
          const next = Buffer.from(text.slice(0, t.index) + tag + text.slice(t.index + t.tag.length), 'utf8');
          data = e.method === 8 ? zlib.deflateRawSync(next) : next;
          const crc = zlib.crc32(next);
          // 局所ヘッダ: 後置記述子（bit3）を外し、CRC・サイズを正しく入れる
          head.writeUInt16LE(head.readUInt16LE(6) & ~0x8, 6); head.writeUInt32LE(crc, 14); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(next.length, 22);
          cd.writeUInt16LE(cd.readUInt16LE(8) & ~0x8, 8); cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(next.length, 24);
          changed = true;
        }
      }
    }
    cd.writeUInt32LE(off, 42);
    // 変えない部品の後置記述子（bit3）はそのまま写す。書き換えた部品は bit3 を外したので記述子なし
    const tail = (head.readUInt16LE(6) & 0x8) ? buf.subarray(e.dataOff + e.compSize, descriptorEnd(buf, e)) : Buffer.alloc(0);
    parts.push(head, data, tail);
    off += head.length + data.length + tail.length;
    cds.push(cd);
  }
  if (!changed) return { buf, from, changed: false };
  const cdBuf = Buffer.concat(cds);
  const end = Buffer.from(buf.subarray(eocd, eocd + 22 + buf.readUInt16LE(eocd + 20)));
  end.writeUInt32LE(cdBuf.length, 12); end.writeUInt32LE(off, 16);
  return { buf: Buffer.concat([...parts, cdBuf, end]), from, changed: true };
}
function descriptorEnd(buf, e) {
  const p = e.dataOff + e.compSize;
  return p + (buf.readUInt32LE(p) === 0x08074b50 ? 16 : 12);
}

/**
 * --fix-book: 開くたびにエラーが出るブックの版を、入っている manifest の版へ直す。元は .bak-日時 で残す。
 * fromId を渡すと、その Id の印を manifest の Id へ付け替える（本機版 → 正式版）
 */
export async function fixBook(file, { say = console.log, manifestPath, fromId, isExcelOpen = excelOpen } = {}) {
  if (fromId !== undefined && !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(fromId)) { say(`--from-id は面板の Id（GUID）で: ${fromId}`); return false; }
  if (isExcelOpen()) { say(EXCEL_OPEN_MSG); return false; }
  const p = plan({ platform: process.platform, home: os.homedir(), localAppData: process.env.LOCALAPPDATA, uid: process.getuid?.() });
  const mf = manifestPath ?? (fs.existsSync(p.manifest) ? p.manifest : path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'manifest.xml'));
  const xmlText = fs.readFileSync(mf, 'utf8');
  const id = manifestId(xmlText), version = manifestVersion(xmlText);
  const src = fs.readFileSync(file);
  const from = fromId ?? id;
  const r = fixBookRef(src, from, id, version);
  if (r.from === undefined) {
    say(from === id ? `このブックには面板の印がありません（直す必要なし）: ${file}` : `このブックには ${from} の印がありません（付け替える物なし）: ${file}`);
    return true;
  }
  if (!r.changed) { say(`もう合っています（${version}）: ${file}`); return true; }
  const bak = `${file}.bak-${new Date().toISOString().replace(/[-:]/g, '').replace(/\..*/, '')}`;
  fs.copyFileSync(file, bak);
  fs.writeFileSync(file, r.buf);
  say(from === id ? `直しました: 面板の版 ${r.from} → ${version}\n  ${file}\n  元のブック: ${bak}`
    : `付け替えました: 面板 ${from} (${r.from}) → ${id} (${version})\n  ${file}\n  元のブック: ${bak}`);
  return true;
}

export async function install({ srcRoot, say = console.log, skipCerts = false, api = DEFAULT_API }) {
  // 何かを変える前に: Excel が開いていたら止める（強制終了しない＝打ちかけを守る）。
  // 開いたまま manifest を入れ替えると、その Excel は古い版のまま → 保存したブックに古い版が残り、次から毎回「アドイン エラー」（11-19 実測）
  if (excelOpen()) { say(EXCEL_OPEN_MSG); return false; }
  const p = plan({ platform: process.platform, home: os.homedir(), localAppData: process.env.LOCALAPPDATA, uid: process.getuid?.() });
  if (!fs.existsSync(path.join(srcRoot, 'dist', 'taskpane.html'))) throw new Error('dist がありません。先に npm run build');
  // 証書を先に（失敗したら何も止めずに終わる＝今動いている面板を壊さない）
  if (skipCerts) say('② 証書: 飛ばす（--skip-certs）'); else await ensureCerts(p, say);
  say(`① 本体を写す → ${p.appDir}`);
  fs.mkdirSync(p.logDir, { recursive: true });
  // 動いている自分の写しを止めてから入れ替える
  stopAutostart(p);
  copyTree(path.join(srcRoot, 'dist'), p.dist);
  fs.mkdirSync(path.dirname(p.server), { recursive: true });
  fs.copyFileSync(path.join(srcRoot, 'local-host', 'server.mjs'), p.server);
  fs.copyFileSync(path.join(srcRoot, 'local-host', 'install.mjs'), p.installer); // 修復（--repair）はこの写しから走る
  fs.copyFileSync(path.join(srcRoot, 'manifest.xml'), p.manifest);
  p.node = pickNode(p, say);
  const { seed } = await import(pathToFileURL(p.server).href);
  const s = await seed({ cacheDir: p.cacheDir });
  say(`③ office.js の写し: ${s.ok} 件` + (s.failed.length ? `（取れなかった: ${s.failed.join(', ')}。ネットのある時にもう一度）` : ''));
  startAutostart(p, say, api);
  const id = manifestId(fs.readFileSync(p.manifest, 'utf8'));
  if (p.win) {
    execFileSync('reg', winRegArgs(p, id).wef, { stdio: 'ignore' }); say('⑤ Excel へ登録（HKCU WEF\\Developer）');
    try { execFileSync('powershell', winRepairShortcutArgs(p), { stdio: 'ignore' }); say('   スタートに「Excel パネル修復」を置きました'); }
    catch (e) { say(`   （スタートの「Excel パネル修復」は作れませんでした: ${e.message}。修復は node local-host\\install.mjs --repair）`); }
  }
  else {
    fs.mkdirSync(p.wefDir, { recursive: true });
    fs.copyFileSync(p.manifest, path.join(p.wefDir, 'recycle-navi-excel-v4.manifest.xml'));
    say('⑤ Excel へ登録（wef フォルダ）。Excel を開き直す → ホームの「アドイン」→ 開発者向けアドイン → 開単パネル');
  }
  const ok = await health(p);
  say(ok ? `⑥ https://localhost:${PORT} 応答あり。完了` : `⑥ https://localhost:${PORT} が応えません。ログ: ${path.join(p.logDir, 'server.log')}`);
  return ok;
}

/**
 * Windows で止めるプロセスを選ぶ（純関数）。配信役＝コマンド行に置き場の server.mjs、起動役＝置き場の start-hidden.vbs。
 * node.exe の場所だけで選ぶと、同じ node.exe で走っている修復（install.mjs --repair）まで止めて自分が死ぬ（11-19 f 版 jinwa-pc で exit=-1）
 */
export function stopTargets(procs, p, selfPid) {
  const low = (v) => String(v || '').toLowerCase();
  const server = low(p.server), launcher = low(p.launcher);
  return procs.filter((x) => {
    if (x.ProcessId === selfPid) return false;
    const cmd = low(x.CommandLine), name = low(x.Name);
    if (cmd.includes('install.mjs')) return false;
    if (name === 'wscript.exe') return !!launcher && cmd.includes(launcher);
    if (name === 'node.exe') return cmd.includes(server);
    return false;
  }).map((x) => x.ProcessId);
}

function winProcs() {
  const out = execFileSync('powershell', ['-NoProfile', '-Command', "[Console]::OutputEncoding = [Text.Encoding]::UTF8; Get-CimInstance Win32_Process -Filter \"Name='wscript.exe' OR Name='node.exe'\" | Select-Object ProcessId,Name,CommandLine,ExecutablePath | ConvertTo-Json -Compress"], { encoding: 'utf8' }).trim();
  if (!out) return [];
  const v = JSON.parse(out);
  return Array.isArray(v) ? v : [v];
}

function stopAutostart(p) {
  if (p.win) {
    // 自分の起動役（ループ）と配信役だけ止める。他の wscript / node・修復している自分は触らない（stopTargets）
    try {
      const ids = stopTargets(winProcs(), p, process.pid);
      if (ids.length) execFileSync('powershell', ['-NoProfile', '-Command', `Stop-Process -Id ${ids.join(',')} -Force -ErrorAction SilentlyContinue`], { stdio: 'ignore' });
    } catch { /* 無ければよい */ }
  } else {
    try { execFileSync('launchctl', ['bootout', `${p.domain}/${LABEL}`], { stdio: 'ignore' }); } catch { /* 入っていなければよい */ }
  }
}

function startAutostart(p, say, api) {
  if (p.win) {
    fs.writeFileSync(p.launcher, winLauncherBytes(p, api));
    execFileSync('reg', winRegArgs(p).run, { stdio: 'ignore' });
    launchDetached(p.launcher);
    say('④ 自動起動: HKCU\\…\\Run に登録して起動');
  } else {
    fs.mkdirSync(path.dirname(p.plist), { recursive: true });
    fs.writeFileSync(p.plist, launchAgentPlist(p, api));
    execFileSync('launchctl', ['bootstrap', p.domain, p.plist], { stdio: 'ignore' });
    say(`④ 自動起動: ${p.plist}`);
  }
}

/** 今の起動役（Win=.vbs UTF-16 / Mac=plist）に書いてある API_PROXY。読めなければ undefined（＝既定の本番） */
export function currentApi(p, { read = fs.readFileSync } = {}) {
  try {
    const f = p.win ? p.launcher : p.plist;
    const raw = read(f);
    const text = p.win ? Buffer.from(raw).toString('utf16le') : String(raw);
    const m = text.match(/API_PROXY[^h]{0,40}(https?:\/\/[^"<\s]+)/);
    return m ? m[1] : undefined;
  } catch { return undefined; }
}

/**
 * 修復（スタート「Excel パネル修復」）。置き場の写しから走るので写し直さない（同じ所へ写すと中身を壊す）。
 * やること: 配信役を止めて起こし直す → Excel へ登録し直す → 応答を確かめる。証書には触らない（「はい」は出ない）
 */
export async function repair({ say = console.log } = {}) {
  const p = plan({ platform: process.platform, home: os.homedir(), localAppData: process.env.LOCALAPPDATA, uid: process.getuid?.() });
  if (!fs.existsSync(path.join(p.dist, 'taskpane.html'))) throw new Error(`本体がありません（${p.appDir}）。安装包から入れ直してください`);
  say('修復: 配信役を起こし直します');
  const api = currentApi(p); // 入れたときの転送先を引き継ぐ（試験機を黙って本番へ向けない）
  stopAutostart(p);
  p.node = pickNode(p, say);
  startAutostart(p, say, api);
  const id = manifestId(fs.readFileSync(p.manifest, 'utf8'));
  if (p.win) { execFileSync('reg', winRegArgs(p, id).wef, { stdio: 'ignore' }); say('⑤ Excel へ登録し直しました'); }
  else { fs.mkdirSync(p.wefDir, { recursive: true }); fs.copyFileSync(p.manifest, path.join(p.wefDir, 'recycle-navi-excel-v4.manifest.xml')); say('⑤ Excel へ登録し直しました'); }
  const ok = await health(p);
  say(ok ? '⑥ 応答あり。Excel を全部閉じて、開き直してください' : `⑥ 応答がありません。ログ: ${path.join(p.logDir, 'server.log')}。Web で開単してください`);
  return ok;
}

export function uninstall({ say = console.log } = {}) {
  const p = plan({ platform: process.platform, home: os.homedir(), localAppData: process.env.LOCALAPPDATA, uid: process.getuid?.() });
  stopAutostart(p);
  if (p.win) {
    const id = fs.existsSync(p.manifest) ? manifestId(fs.readFileSync(p.manifest, 'utf8')) : undefined;
    try { execFileSync('reg', winRegArgs(p, id ?? '').unRun, { stdio: 'ignore' }); } catch { /* 無し */ }
    if (id) try { execFileSync('reg', winRegArgs(p, id).unWef, { stdio: 'ignore' }); } catch { /* 無し */ }
  } else {
    fs.rmSync(p.plist, { force: true });
    fs.rmSync(path.join(p.wefDir, 'recycle-navi-excel-v4.manifest.xml'), { force: true });
  }
  say(`外しました（自動起動・Excel 登録）。本体 ${p.appDir} と証書は残しています`);
}

export async function check({ say = console.log } = {}) {
  const p = plan({ platform: process.platform, home: os.homedir(), localAppData: process.env.LOCALAPPDATA, uid: process.getuid?.() });
  const left = certState(p);
  say(`本体: ${fs.existsSync(p.server) ? 'あり' : 'なし'}  ${p.appDir}`);
  say(`証書: ${left < 0 ? 'なし' : `残り ${left} 日${left < RENEW_BELOW_DAYS ? '（⚠️ 入れ直しで更新を）' : ''}`}`);
  say(`office.js の写し: ${fs.existsSync(path.join(p.cacheDir, 'office', 'office.js')) ? 'あり' : 'なし'}`);
  say(`自動起動: ${p.win ? '（Windows はレジストリ Run を確認）' : fs.existsSync(p.plist) ? 'あり' : 'なし'}`);
  say(`応答: ${left >= 0 && (await health(p, 1)) ? 'あり' : 'なし'}`);
}

/** --fix-book の付け足し: --manifest <path>（既定は入っている manifest）・--from-id <Id>（既定は manifest と同じ Id＝版だけ直す） */
export function fixBookArgs(a) {
  const val = (k) => (a.includes(k) ? a[a.indexOf(k) + 1] : undefined);
  const manifestPath = val('--manifest'), fromId = val('--from-id');
  return { ...(manifestPath ? { manifestPath: path.resolve(manifestPath) } : {}), ...(fromId ? { fromId } : {}) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const srcRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const a = process.argv.slice(2);
  const repairing = a.includes('--repair');
  const run = repairing ? repair().then((ok) => { if (!ok) process.exitCode = 1; })
    : a.includes('--uninstall') ? Promise.resolve(uninstall())
    : a.includes('--check') ? check()
    : a.includes('--fix-book') ? fixBook(a[a.indexOf('--fix-book') + 1], fixBookArgs(a)).then((ok) => { if (!ok) process.exitCode = 1; })
    : install({ srcRoot, skipCerts: a.includes('--skip-certs'), api: a.includes('--api') ? a[a.indexOf('--api') + 1] : undefined }).then((ok) => { if (!ok) process.exitCode = 1; });
  run.catch((e) => { console.error('失敗:', e && e.message); process.exitCode = 1; })
    // スタートから開いた黒い窓はすぐ閉じる → 読めるように 15 秒残す
    .finally(() => { if (repairing) setTimeout(() => process.exit(), 15_000); });
}
