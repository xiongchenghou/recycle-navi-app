import { describe, expect, it } from 'vitest';
import { staleRefBook } from './fixtures/staleRef.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { plan, pickNode, ensureCerts, macTrustArgs, launchAgentPlist, winLauncherVbs, winLauncherBytes, launchDetached, winRegArgs, winRepairShortcutArgs, currentApi, stopTargets, certDaysLeft, manifestId, serverEnv, CERT_DAYS, LABEL, RUN_NAME, excelOpenIn, EXCEL_OPEN_MSG, manifestVersion, bookRefVersion, fixBookVersion, fixBookRef, fixBookArgs, fixBook, PINNED_MANIFEST_VERSION } from './install.mjs';
import { execFileSync } from 'node:child_process';

// 公開証書だけの試験用（有効期限 2027-02-25 08:26:45Z。秘密鍵は捨てた）
const PEM = `-----BEGIN CERTIFICATE-----
MIICCDCCAa4CCQCUdNDqXcIUJzAKBggqhkjOPQQDAjASMRAwDgYDVQQDDAdmaXh0
dXJlMB4XDTI2MTExNzA4MjY0NVoXDTI3MDIyNTA4MjY0NVowEjEQMA4GA1UEAwwH
Zml4dHVyZTCCAUswggEDBgcqhkjOPQIBMIH3AgEBMCwGByqGSM49AQECIQD/////
AAAAAQAAAAAAAAAAAAAAAP///////////////zBbBCD/////AAAAAQAAAAAAAAAA
AAAAAP///////////////AQgWsY12Ko6k+ez671VdpiGvGUdBrDMU7D2O848PifS
YEsDFQDEnTYIhucEk2pmeOETnSa3gZ9+kARBBGsX0fLhLEJH+Lzm5WOkQPJ3A32B
LeszoPShOUXYmMKWT+NC4v4af5uO5+tKfA+eFivOM1drMV7Oy7ZAaDe/UfUCIQD/
////AAAAAP//////////vOb6racXnoTzucrC/GMlUQIBAQNCAATG7/Ca0zhYESWK
Us7frSB8Rej3eOQLtgSMXJNRBhbWL6MLXzgnLE6QqvPWy6InrHSeKHWqKR5f0lyb
nvx15ayPMAoGCCqGSM49BAMCA0gAMEUCIQCdtgyEJd9r2BIj5Krj0NS4ZRrcMQrQ
2KNd2m7/BSCErgIgfxxuurUuTQbyZDUUJyAbB08Y3xhXxTEleJYgMUEv0dM=
-----END CERTIFICATE-----`;

const mac = plan({ platform: 'darwin', home: '/Users/shop staff', uid: 501 });
const win = plan({ platform: 'win32', home: 'C:\\Users\\shop', localAppData: 'C:\\Users\\shop\\AppData\\Local' });

describe('置き場所', () => {
  it('Mac は自分のライブラリの中だけ（管理者不要）', () => {
    expect(mac.appDir).toBe('/Users/shop staff/Library/Application Support/RecycleNavi/ExcelPanel');
    expect(mac.plist).toBe(`/Users/shop staff/Library/LaunchAgents/${LABEL}.plist`);
    expect(mac.domain).toBe('gui/501');
    expect(mac.wefDir).toContain('com.microsoft.Excel/Data/Documents/wef');
  });
  it('Windows は LOCALAPPDATA の中だけ（管理者不要）', () => {
    expect(win.appDir).toBe('C:\\Users\\shop\\AppData\\Local\\RecycleNavi\\ExcelPanel');
    expect(win.node.endsWith('node.exe')).toBe(true);
    expect(win.launcher.endsWith('start-hidden.vbs')).toBe(true);
  });
  it('配信役へ渡す環境は本機の置き場を指す', () => {
    expect(serverEnv(mac)).toEqual({ RN_EXCEL_DIST: mac.dist, RN_EXCEL_CACHE: mac.cacheDir, RN_EXCEL_CERT_DIR: mac.certDir, PORT: '3100', API_PROXY: 'https://api.recycle-navi.co.jp' });
    expect(serverEnv(mac, 'http://localhost:8091').API_PROXY).toBe('http://localhost:8091');
  });
});

describe('Mac 自動起動', () => {
  const x = launchAgentPlist(plan({ platform: 'darwin', home: '/Users/a&b', uid: 501 }));
  it('ログイン時に起動・落ちたら起こし直す', () => {
    expect(x).toContain('<key>RunAtLoad</key><true/>');
    expect(x).toContain('<key>KeepAlive</key><true/>');
  });
  it('パスの & は XML として逃がす（壊れた plist を作らない）', () => {
    expect(x).toContain('/Users/a&amp;b/');
    expect(x).not.toMatch(/&(?!amp;|lt;|gt;)/);
  });
  it('node 本体の写しで server.mjs を動かす', () => {
    expect(x).toMatch(/<string>[^<]*ExcelPanel\/node<\/string><string>[^<]*local-host\/server\.mjs<\/string>/);
  });
});

describe('Windows 自動起動（未実測）', () => {
  const p = plan({ platform: 'win32', home: 'C:\\Users\\a"b', localAppData: 'C:\\Users\\a"b\\AppData\\Local' });
  const v = winLauncherVbs(p);
  it('黒い窓を出さない（Run の第 2 引数 0）で、落ちたら 10 秒後にまた起こす', () => {
    expect(v).toMatch(/sh\.Run .*, 0, True/);
    expect(v).toContain('WScript.Sleep 10000');
    expect(v).toMatch(/^Do$/m);
  });
  it('パスの " は VBScript として二重にする', () => {
    expect(v).toContain('a""b');
    expect(v).not.toMatch(/[^"]"b\\/);
  });
  it('レジストリは HKCU だけ（HKLM は触らない）', () => {
    const r = winRegArgs(p, '6f0f4c2e-6d1e-4f43-9a8a-3b7f2e51c4a1');
    for (const a of Object.values(r)) expect(a[1].startsWith('HKCU\\')).toBe(true);
    expect(r.run).toEqual(['add', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', RUN_NAME, '/t', 'REG_SZ', '/d', `wscript.exe "${p.launcher}"`, '/f']);
    expect(r.wef.slice(1, 4)).toEqual(['HKCU\\Software\\Microsoft\\Office\\16.0\\WEF\\Developer', '/v', '6f0f4c2e-6d1e-4f43-9a8a-3b7f2e51c4a1']);
    expect(r.wef[7]).toBe(p.manifest);
  });
});

describe('Windows 起動役の書き方と起こし方（実機で落ちる 2 件）', () => {
  const p = plan({ platform: 'win32', home: 'C:\\Users\\店', localAppData: 'C:\\Users\\店\\AppData\\Local' });
  it('.vbs は BOM 付き UTF-16LE（BOM が無いと日本語版 Windows は cp932 で読んで化ける）', () => {
    const b = winLauncherBytes(p);
    expect([b[0], b[1]]).toEqual([0xff, 0xfe]);
    expect(b.subarray(2).toString('utf16le')).toBe(winLauncherVbs(p));
    expect(b.subarray(2).toString('utf16le')).toContain('C:\\Users\\店');
  });
  it('起動役は切り離して起こし、終わるのを待たない（無限ループなので待つと安装が止まる）', () => {
    const calls = [];
    let unref = 0;
    launchDetached('C:\\x\\start-hidden.vbs', { spawnFn: (cmd, args, opts) => { calls.push({ cmd, args, opts }); return { unref: () => { unref++; } }; } });
    expect(calls).toEqual([{ cmd: 'wscript.exe', args: ['C:\\x\\start-hidden.vbs'], opts: expect.objectContaining({ detached: true, stdio: 'ignore' }) }]);
    expect(unref).toBe(1);
  });
  it('安装の中で wscript を execFileSync（待つ呼び方）で起こさない', () => {
    const src = fs.readFileSync(path.resolve('local-host', 'install.mjs'), 'utf8');
    expect(src).not.toMatch(/execFileSync\(\s*'wscript/);
  });
});

describe('証書', () => {
  it('Apple の上限 825 日より短い', () => { expect(CERT_DAYS).toBeLessThanOrEqual(825); expect(CERT_DAYS).toBeGreaterThan(365); });
  it('残り日数を読む', () => {
    expect(certDaysLeft(PEM, Date.parse('2027-02-15T08:26:45Z'))).toBe(10);
    expect(certDaysLeft(PEM, Date.parse('2027-03-01T00:00:00Z'))).toBeLessThan(0);
  });
  it('読めない証書は -1（あると思い込まない）', () => { expect(certDaysLeft('garbage')).toBe(-1); });
});

describe('manifest', () => {
  it('本物の manifest.xml から Id を読む', () => {
    expect(manifestId(fs.readFileSync('manifest.xml', 'utf8'))).toMatch(/^[0-9a-f-]{36}$/);
  });
  it('Id が無ければ止める', () => { expect(() => manifestId('<x/>')).toThrow(); });
});

describe('node の選び方', () => {
  const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-node-')); const src = path.join(d, 'src-node'); fs.writeFileSync(src, 'x'); return { d, src, p: { win: false, node: path.join(d, 'node') } }; };
  it('写しが動けば写しを使う', () => {
    const { src, p } = tmp();
    expect(pickNode(p, () => {}, { exec: src, tryRun: (b) => b === p.node })).toBe(p.node);
    expect(fs.existsSync(p.node)).toBe(true);
  });
  it('写しが動かなければ消して、変わらない場所の node を使う（言う）', () => {
    const { src, p } = tmp(); const said = [];
    const got = pickNode(p, (m) => said.push(m), { exec: src, stable: ['/opt/homebrew/bin/node'], exists: () => true, tryRun: (b) => b === '/opt/homebrew/bin/node' });
    expect(got).toBe('/opt/homebrew/bin/node');
    expect(fs.existsSync(p.node)).toBe(false);
    expect(said.join('')).toContain('⚠️');
  });
  it('どれも動かなければ止める（動かない自動起動を登録しない）', () => {
    const { src, p } = tmp();
    expect(() => pickNode(p, () => {}, { exec: src, stable: [], tryRun: () => false })).toThrow();
  });
});

describe('証書の作り直し（今の証書を壊さない）', () => {
  const setup = (withOld) => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rn-cert-'));
    const p = { win: false, certDir: path.join(home, '.office-addin-dev-certs') };
    if (withOld) { fs.mkdirSync(p.certDir); fs.writeFileSync(path.join(p.certDir, 'ca.crt'), 'OLD'); fs.writeFileSync(path.join(p.certDir, 'localhost.crt'), 'OLD'); }
    const dc = { generateCertificates: async (ca, crt, key) => { for (const f of [ca, crt]) fs.writeFileSync(f, PEM); fs.writeFileSync(key, 'k'); } };
    return { home, p, dc };
  };
  it('Mac の信頼登録は sudo なし・ログインキーチェーン', () => {
    const a = macTrustArgs('/x/ca.crt', '/Users/s');
    expect(a).toEqual(['add-trusted-cert', '-r', 'trustRoot', '-k', '/Users/s/Library/Keychains/login.keychain-db', '/x/ca.crt']);
    expect(a).not.toContain('sudo');
  });
  it('信頼登録に失敗したら、今の証書には一切触らない', async () => {
    const { home, p, dc } = setup(true);
    await expect(ensureCerts(p, () => {}, { dc, run: () => { throw new Error('canceled'); } })).rejects.toThrow('今の証書はそのまま');
    expect(fs.readFileSync(path.join(p.certDir, 'localhost.crt'), 'utf8')).toBe('OLD');
    expect(fs.readdirSync(home)).toEqual(['.office-addin-dev-certs']);
  });
  it('成功したら差し替え、古いのは old- に残す', async () => {
    const { home, p, dc } = setup(true); const calls = [];
    await ensureCerts(p, () => {}, { dc, run: (c, a) => calls.push([c, a[0]]) });
    expect(fs.readFileSync(path.join(p.certDir, 'localhost.crt'), 'utf8')).toBe(PEM);
    expect(fs.readdirSync(home).some((n) => n.startsWith('.office-addin-dev-certs-old-'))).toBe(true);
    expect(calls[0]).toEqual(['security', 'add-trusted-cert']);
  });
});

describe('修復（スタート「Excel パネル修復」）', () => {
  it('ショートカットは置き場の install.mjs を --repair で呼ぶ（引用符を壊さない）', () => {
    const p = { ...plan({ platform: 'win32', home: "C:\\Users\\o'neil", localAppData: "C:\\Users\\o'neil\\AppData\\Local" }), node: 'C:\\Program Files\\nodejs\\node.exe' };
    expect(p.repairLnk).toMatch(/Start Menu\\Programs\\Excel パネル修復\.lnk$/);
    expect(p.installer.endsWith('local-host\\install.mjs')).toBe(true);
    const [a, b, cmd] = winRepairShortcutArgs(p);
    expect([a, b]).toEqual(['-NoProfile', '-Command']);
    expect(cmd).toContain(`$s.TargetPath = 'C:\\Program Files\\nodejs\\node.exe'`);
    expect(cmd).toContain(`--repair'`);
    expect(cmd).toContain("o''neil"); // ' は '' に
    expect(cmd.trim().endsWith('$s.Save()')).toBe(true);
  });

  it('修復は今の転送先を引き継ぐ（試験機を黙って本番へ向けない）', () => {
    const api = 'http://localhost:8196/api';
    const w = { ...win, node: 'C:\\node.exe' };
    expect(currentApi(w, { read: () => winLauncherBytes(w, api) })).toBe(api);
    const m = { ...mac, node: '/usr/local/bin/node' };
    expect(currentApi(m, { read: () => launchAgentPlist(m, api) })).toBe(api);
    expect(currentApi(m, { read: () => { throw new Error('無い'); } })).toBeUndefined();
  });

  it('止めるのは配信役（server.mjs）と起動役だけ。修復している自分（同じ node.exe・install.mjs --repair）は止めない（11-19 f 版 jinwa-pc: 自分を殺して exit=-1、配信役が消えた）', () => {
    const p = { ...win, node: win.node };
    const procs = [
      { ProcessId: 10, Name: 'node.exe', ExecutablePath: p.node, CommandLine: `"${p.node}" "${p.installer}" --repair` }, // 自分
      { ProcessId: 11, Name: 'node.exe', ExecutablePath: p.node, CommandLine: `"${p.node}" "${p.server.toUpperCase()}"` }, // 配信役（大文字小文字は違っても同じ所）
      { ProcessId: 12, Name: 'wscript.exe', ExecutablePath: 'C:\\Windows\\System32\\wscript.exe', CommandLine: `wscript.exe "${p.launcher}"` },
      { ProcessId: 13, Name: 'node.exe', ExecutablePath: 'C:\\Program Files\\nodejs\\node.exe', CommandLine: 'node C:\\work\\other.js' }, // 他人の node
      { ProcessId: 14, Name: 'wscript.exe', ExecutablePath: 'C:\\Windows\\System32\\wscript.exe', CommandLine: 'wscript.exe C:\\x\\other.vbs' },
    ];
    expect(stopTargets(procs, p, 10)).toEqual([11, 12]);
    expect(stopTargets(procs, p, 999)).not.toContain(10); // 自分の番号が分からなくても install.mjs は止めない
    expect(stopTargets([], p, 10)).toEqual([]);
  });

  it('修復は置き場の node.exe 自身で走る → 自分の上へ写さない（Windows は動いている exe を上書きできず止まる）', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pick-'));
    const self = path.join(dir, 'node.exe');
    fs.writeFileSync(self, 'running');
    let copied = 0;
    const orig = fs.copyFileSync;
    fs.copyFileSync = (...a) => { copied++; return orig(...a); };
    try {
      const said = [];
      expect(pickNode({ win: true, node: self }, (m) => said.push(m), { exec: self.toUpperCase() === self ? self : self.replace(/node\.exe$/, 'NODE.EXE'), tryRun: () => true, exists: () => false })).toBe(self);
      expect(copied).toBe(0);
    } finally { fs.copyFileSync = orig; fs.rmSync(dir, { recursive: true, force: true }); }
  });

  it('修復は写し直さない・証書に触らない', () => {
    const src = fs.readFileSync(path.join(__dirname, 'install.mjs'), 'utf8');
    const body = src.slice(src.indexOf('export async function repair('), src.indexOf('export function uninstall('));
    expect(body).not.toMatch(/copyDir|cpSync|ensureCerts|trust/);
    expect(body).toContain('currentApi(p)');
  });
});

// 11-19 Mac 実測: ブックに残る面板の版（<we:reference version>）が入っている manifest と 1 つでも違うと、開くたびに「アドイン エラー」。
// 低い版（0.1.0.0・0.2.0.0）も高い版（0.3.0.0）も同じ。キャッシュ（Wef）を古いまま戻しても新しいブックは正しい版を書いた → 原因はキャッシュではなく
// 「版を上げた時に Excel が開いたまま」。手で面板を読み込んでも保存しても、ブックの版は直らない。
describe('Excel が開いていたら何もしない（夫人の未保存を守る・強制終了しない）', () => {
  it('Windows: tasklist に EXCEL.EXE があれば開いている', () => {
    expect(excelOpenIn('win32', 'EXCEL.EXE                    8812 Console                    1    210,332 K')).toBe(true);
    expect(excelOpenIn('win32', 'INFO: No tasks are running which match the specified criteria.')).toBe(false);
    expect(excelOpenIn('win32', '情報: 指定された条件に一致するタスクは実行されていません。')).toBe(false);
  });
  it('Mac: pgrep が pid を返せば開いている', () => {
    expect(excelOpenIn('darwin', '69577\n')).toBe(true);
    expect(excelOpenIn('darwin', '')).toBe(false);
  });
  it('案内は大きく 1 行（「Excel を全部閉じてから、もう一度」）', () => expect(EXCEL_OPEN_MSG).toContain('Excel を全部閉じてから、もう一度'));
  it('入れる・ブック修理は、何かを変える前に確かめる（証書・写し・登録より先）', () => {
    const src = fs.readFileSync(path.join(__dirname, 'install.mjs'), 'utf8');
    const body = (name) => src.slice(src.indexOf(`export async function ${name}`), src.indexOf('\n}\n', src.indexOf(`export async function ${name}`)));
    const ins = body('install');
    expect(ins.indexOf('excelOpen(')).toBeGreaterThan(0);
    for (const later of ['ensureCerts(', 'stopAutostart(', 'copyTree(', 'copyFileSync(']) expect(ins.indexOf('excelOpen(')).toBeLessThan(ins.indexOf(later));
    const fix = body('fixBook');
    expect(fix).toContain('isExcelOpen = excelOpen }'); // 既定は本物の判定（差し替えは試験だけ）
    expect(fix.indexOf('if (isExcelOpen())')).toBeGreaterThan(0);
    for (const later of ['copyFileSync(', 'writeFileSync(']) expect(fix.indexOf('if (isExcelOpen())')).toBeLessThan(fix.indexOf(later));
    expect(src).not.toMatch(/taskkill|Stop-Process[^\n]*EXCEL|pkill|killall/i);
  });
});

describe('manifest の版は固定（上げると、面板を使った全部のブックが開くたびにエラー）', () => {
  it('manifest.xml の <Version> は PINNED_MANIFEST_VERSION と同じ（上げるなら店のブックを --fix-book で直す段取りとセットで）', () => {
    const xml = fs.readFileSync(path.join(__dirname, '..', 'manifest.xml'), 'utf8');
    expect(manifestVersion(xml)).toBe(PINNED_MANIFEST_VERSION);
    expect(PINNED_MANIFEST_VERSION).toBe('0.2.0.1');
  });
});

describe('古い版を持つブックの修理（--fix-book）', () => {
  const ID = '6f0f4c2e-6d1e-4f43-9a8a-3b7f2e51c4a1';
  const fixture = staleRefBook();
  it('ブックの版を読む（fixture は 11-19 Mac Excel が書いた 0.1.0.0・名前は消した）', () => {
    expect(bookRefVersion(fixture, ID)).toBe('0.1.0.0');
  });
  it('版だけ書き換え、他の中身は 1 バイトも変えない', async () => {
    const { buf, from } = fixBookVersion(fixture, ID, '0.2.0.1');
    expect(from).toBe('0.1.0.0');
    expect(bookRefVersion(buf, ID)).toBe('0.2.0.1');
    // 別の実装（unzip）で開けて、全部の部品の中身が同じ（webextension1.xml は版の所だけ違う）
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fixbook-'));
    const a = path.join(dir, 'a.xlsx'), b = path.join(dir, 'b.xlsx');
    fs.writeFileSync(a, fixture); fs.writeFileSync(b, buf);
    const list = (f) => execFileSync('unzip', ['-Z1', f], { encoding: 'utf8' }).trim().split('\n');
    expect(list(b)).toEqual(list(a));
    execFileSync('unzip', ['-tq', b]); // CRC が合っている
    for (const n of list(a)) {
      const g = n.replace(/[[\]*?]/g, '\\$&'); // unzip は名前を glob として読む
      const x = execFileSync('unzip', ['-p', a, g]), y = execFileSync('unzip', ['-p', b, g]);
      if (n === 'xl/webextensions/webextension1.xml') expect(y.toString()).toBe(x.toString().replace('version="0.1.0.0"', 'version="0.2.0.1"'));
      else expect(y.equals(x)).toBe(true);
    }
  });
  it('もう合っているなら何も変えない・面板の印が無いブックは触らない', () => {
    const { buf } = fixBookVersion(fixture, ID, '0.2.0.1');
    expect(fixBookVersion(buf, ID, '0.2.0.1').changed).toBe(false);
    expect(fixBookVersion(fixture, '00000000-0000-0000-0000-000000000000', '0.2.0.1').changed).toBe(false);
  });
  it('xlsx でない物は止める', () => expect(() => fixBookVersion(Buffer.from('not a zip'), ID, '0.2.0.1')).toThrow());
});

describe('本機版 → 正式版へ付け替える（--fix-book --manifest manifest.prod.xml --from-id・大王 11-20）', () => {
  const ID = '6f0f4c2e-6d1e-4f43-9a8a-3b7f2e51c4a1';
  const PROD = manifestId(fs.readFileSync(path.join(__dirname, '..', 'manifest.prod.xml'), 'utf8'));
  const PV = manifestVersion(fs.readFileSync(path.join(__dirname, '..', 'manifest.prod.xml'), 'utf8'));
  const fixture = staleRefBook();
  it('Id と版を付け替え、他の部品は 1 バイトも変えない', () => {
    expect(PROD).not.toBe(ID);
    const { buf, from, changed } = fixBookRef(fixture, ID, PROD, PV);
    expect([from, changed]).toEqual(['0.1.0.0', true]);
    expect(bookRefVersion(buf, PROD)).toBe(PV);
    expect(bookRefVersion(buf, ID)).toBeUndefined();
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fixref-'));
    const a = path.join(dir, 'a.xlsx'), b = path.join(dir, 'b.xlsx');
    fs.writeFileSync(a, fixture); fs.writeFileSync(b, buf);
    execFileSync('unzip', ['-tq', b]);
    const list = (f) => execFileSync('unzip', ['-Z1', f], { encoding: 'utf8' }).trim().split('\n');
    for (const n of list(a)) {
      const g = n.replace(/[[\]*?]/g, '\\$&');
      const x = execFileSync('unzip', ['-p', a, g]), y = execFileSync('unzip', ['-p', b, g]);
      if (n === 'xl/webextensions/webextension1.xml') {
        expect(y.toString()).toBe(x.toString().replace(`id="${ID}" version="0.1.0.0"`, `id="${PROD}" version="${PV}"`));
        expect(y.toString()).toContain('store="developer" storeType="Registry"'); // store は触らない（未実測）
      } else expect(y.equals(x)).toBe(true);
    }
  });
  it('付け替え済みなら何も変えない・別の Id の印は触らない', () => {
    const { buf } = fixBookRef(fixture, ID, PROD, PV);
    expect(fixBookRef(buf, ID, PROD, PV)).toMatchObject({ changed: false, from: undefined });
    expect(fixBookRef(buf, PROD, PROD, PV).changed).toBe(false);
  });
  it('fixBookVersion は同じ Id の版だけ（前と同じ）', () => {
    expect(bookRefVersion(fixBookVersion(fixture, ID, '0.2.0.1').buf, ID)).toBe('0.2.0.1');
  });
  it('引数: --manifest と --from-id を読む・無ければ前と同じ（版だけ）', () => {
    expect(fixBookArgs(['--fix-book', 'x.xlsx'])).toEqual({});
    const r = fixBookArgs(['--fix-book', 'x.xlsx', '--manifest', 'manifest.prod.xml', '--from-id', ID]);
    expect(r.fromId).toBe(ID);
    expect(path.isAbsolute(r.manifestPath)).toBe(true);
    expect(r.manifestPath.endsWith('manifest.prod.xml')).toBe(true);
  });
  it('--from-id が GUID でなければ何も書かずに止める', async () => {
    const said = [];
    expect(await fixBook('nothing.xlsx', { say: (m) => said.push(m), fromId: 'abc', manifestPath: path.join(__dirname, '..', 'manifest.prod.xml') })).toBe(false);
    expect(said.join('')).toMatch(/GUID/);
  });
  it('B1: 書き換える前に元のブックを .bak-日時 へ写す（元と 1 バイトも違わない）', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fixbak-'));
    const f = path.join(dir, 'book.xlsx');
    fs.writeFileSync(f, fixture);
    const ok = await fixBook(f, { say: () => {}, fromId: ID, manifestPath: path.join(__dirname, '..', 'manifest.prod.xml'), isExcelOpen: () => false });
    expect(ok).toBe(true);
    const baks = fs.readdirSync(dir).filter((n) => /^book\.xlsx\.bak-\d{8}T\d{6}$/.test(n));
    expect(baks).toHaveLength(1);
    expect(fs.readFileSync(path.join(dir, baks[0])).equals(fixture)).toBe(true);
    expect(bookRefVersion(fs.readFileSync(f), PROD)).toBe(PV);
  });
  it('B2: 版が同じでも Id が違えば付け替える（版だけ見て「合っている」としない）', () => {
    const { buf, changed } = fixBookRef(fixture, ID, PROD, '0.1.0.0'); // fixture と同じ版
    expect(changed).toBe(true);
    expect(bookRefVersion(buf, PROD)).toBe('0.1.0.0');
    expect(bookRefVersion(buf, ID)).toBeUndefined();
  });
});
