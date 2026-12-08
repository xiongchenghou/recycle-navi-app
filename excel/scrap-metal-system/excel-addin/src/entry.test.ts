import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUTO_OPEN_MS, SERVER_DOWN, reachable, sharedRuntime } from './entry';
import { openSlipWindow } from './channel';
import { ENTRY_HINT, ENTRY_HINT_HOSTED, entryHint } from './excelBook';

// 大王 11-19 草稿 GBVx6REfHqGVhnCNWnWRtx: 共有ランタイム・タブ「開単」（大＋小 3）・近道・自動で開く・開けないときの出口
const read = (p: string) => readFileSync(resolve(__dirname, p), 'utf8');
const xml = read('../manifest.xml');
const ts = read('main.ts');
const at = (s: string) => { const i = xml.indexOf(s); expect(i, s).toBeGreaterThan(-1); return i; };

describe('manifest: 入口の形', () => {
  it('Id は変えない（変えると店の Excel が別の加载项として二重に出る）', () => {
    expect(xml).toContain('<Id>6f0f4c2e-6d1e-4f43-9a8a-3b7f2e51c4a1</Id>');
  });
  it('共有ランタイム: Host の最初に Runtimes（long）・FunctionFile も同じ URL・上の Requirements には入れない', () => {
    const host = at('<Host xsi:type="Workbook">');
    expect(at('<Runtimes>')).toBeGreaterThan(host);
    expect(at('<Runtimes>')).toBeLessThan(at('<DesktopFormFactor>'));
    expect(xml).toContain('<Runtime resid="RN.PaneUrl" lifetime="long" />');
    expect(xml).toContain('<FunctionFile resid="RN.PaneUrl" />');
    expect(at('<FunctionFile')).toBeLessThan(at('<ExtensionPoint'));
    expect(xml.slice(at('<Requirements>'), at('</Requirements>'))).not.toContain('SharedRuntime'); // 入れると古い Excel で加载项ごと消える
  });
  it('自前タブ「開単」: 大ボタン 1・小ボタン 3。タブの Label はグループの後', () => {
    const tab = xml.slice(at('<CustomTab id="RN.Tab">'), at('</CustomTab>'));
    expect(tab.lastIndexOf('</Group>')).toBeLessThan(tab.indexOf('<Label resid="RN.TabLabel" />'));
    expect([...tab.matchAll(/<Control xsi:type="Button" id="([\w.]+)"/g)].map((m) => m[1])).toEqual(['RN.OpenBig', 'RN.FixSelected', 'RN.ShowSync', 'RN.ShowSettings']);
    expect(xml).not.toContain('<OfficeTab'); // ホームの小さいボタンは無くした
    // Runtimes があるのに TaskpaneId 無しの ShowTaskpane があると Excel が manifest ごと拒否（11-19 e 版、Win・Mac とも加载项が出なかった）
    const panes = [...xml.matchAll(/<Action xsi:type="ShowTaskpane">([\s\S]*?)<\/Action>/g)].map((m) => m[1]);
    expect(panes.length).toBeGreaterThan(0);
    for (const a of panes) expect(a).toContain('<TaskpaneId>RNPane</TaskpaneId>'); // 全部同じ id ＝ 同じ面板
    for (const [id, text] of [['RN.TabLabel', '開単'], ['RN.OpenBigLabel', '開単'], ['RN.FixLabel', '台帳で選んだ伝票を直す'], ['RN.SyncLabel', '同期の状態'], ['RN.SettingsLabel', '設定']]) {
      expect(xml).toContain(`<bt:String id="${id}" DefaultValue="${text}" />`);
    }
  });
  it('ExecuteFunction の名前は main.ts で必ず受ける（受けないとボタンが固まる）', () => {
    const fns = [...xml.matchAll(/<FunctionName>(\w+)<\/FunctionName>/g)].map((m) => m[1]);
    expect(fns).toEqual(['openBig', 'fixSelected']);
    for (const f of fns) {
      expect(ts).toContain(`associate?.('${f}'`);
      expect(ts).toContain(`g.${f} = `);
    }
    expect(ts).toMatch(/finally\(\(\) => event\?\.completed\?\.\(\)\)/);
  });
  it('近道 Ctrl+Alt+Shift+K: ExtendedOverrides は VersionOverrides の後・JSON の action は openBig', () => {
    expect(at('<ExtendedOverrides Url="https://localhost:3100/shortcuts.json" />')).toBeGreaterThan(at('</VersionOverrides>'));
    const j = JSON.parse(read('../public/shortcuts.json'));
    expect(j.actions).toEqual([
      { id: 'openBig', type: 'ExecuteFunction', name: expect.any(String) },
      { id: 'sendSale', type: 'ExecuteFunction', name: '売鉄を送る' },
    ]);
    // 売鉄を送るは既定キーなし（裁定 234: 本人が面板で録る）
    expect(j.shortcuts).toEqual([{ action: 'openBig', key: { default: 'Ctrl+Alt+Shift+K', mac: 'Command+Alt+Shift+K' } }]);
    const panel = read('salePanel.ts');
    expect(panel).toContain("SEND_ACTION = 'sendSale'");
    expect(panel).toContain('associate?.(SEND_ACTION, run)');
    expect(panel).toContain('g.sendSale = run');
  });
  it('URL・画像の resid はすべて Resources にある', () => {
    const used = new Set([...xml.matchAll(/resid="([\w.]+)"/g)].map((m) => m[1]));
    expect(used.size).toBeGreaterThan(10);
    for (const id of used) expect(xml, id).toMatch(new RegExp(`id="${id.replace(/\./g, '\\.')}"`));
  });
});

describe('入口の動き（main.ts）', () => {
  it('売鉄記録のブックでは開単の物を起こさない（openBook は伝票台帳などのシートを作る・裁定 307）', () => {
    const body = (name: string) => { const i = ts.indexOf(name); return ts.slice(i, ts.indexOf('\n}\n', i)); };
    const sale = body('function startSale()');
    expect(sale.length).toBeGreaterThan(200);
    for (const bad of ['openBook(', 'online(', 'setInterval(', 'wireEntry(', 'sendInit(']) expect(sale, bad).not.toContain(bad);
    expect(sale).not.toMatch(/(^|[^.\w])wire\(\)/); // 開単の wire（sale.wire は売鉄の物）
    const boot = body('async function boot()');
    expect(boot.indexOf('return startSale()')).toBeGreaterThan(-1);
    expect(boot.indexOf('return startSale()')).toBeLessThan(boot.indexOf('start();'));
    expect(ts).toContain('O.onReady(() => void boot())');
    // ログインし直しても開単へ行かない
    const login = body('async function doLogin(');
    expect(login.indexOf('if (sale) { sale.afterLogin(); return null; }')).toBeGreaterThan(-1);
    expect(login.indexOf('if (sale)')).toBeLessThan(login.indexOf('sendInit()'));
    expect(login.indexOf('if (sale)')).toBeLessThan(login.indexOf("online('login')"));
  });
  it('共有ランタイムの判定: 無い・投げる Office は false', () => {
    expect(sharedRuntime({ context: { requirements: { isSetSupported: (n: string, v: string) => n === 'SharedRuntime' && v === '1.1' } } })).toBe(true);
    expect(sharedRuntime({ context: { requirements: { isSetSupported: () => false } } })).toBe(false);
    expect(sharedRuntime(undefined)).toBe(false);
    expect(sharedRuntime({ context: { requirements: { isSetSupported: () => { throw new Error('x'); } } } })).toBe(false);
  });
  it('開単が重なっても 1 枚: 開いている途中は同じ約束を返す', () => {
    const open = ts.slice(ts.indexOf('function openBig()'), ts.indexOf('\n}\n', ts.indexOf('function openBig()')));
    expect(open).toMatch(/if \(child\) return Promise\.resolve\(\);\s+if \(opening\) return opening;/);
    expect(open).toContain('.finally(() => { opening = undefined; })');
  });
  // 11-23 Mac 実測: 自動で開いた窓が幅 0 のまま残り、child があるので「開単」を何度押しても何も出なかった
  it('中身が来ないまま残った窓は、開単で閉じて開き直す（中身が来た窓には触らない）', () => {
    const open = ts.slice(ts.indexOf('function openBig()'), ts.indexOf('\n}\n', ts.indexOf('function openBig()')));
    const stuck = open.indexOf('if (child && !childLoaded && Date.now() - childOpenedAt > STUCK_MS)');
    expect(stuck).toBeGreaterThan(-1);
    expect(stuck).toBeLessThan(open.indexOf('if (child) return Promise.resolve();')); // 早く返す前に見る
    expect(open).toMatch(/> STUCK_MS\) dropStuckChild\(\);/);
    expect(ts).toMatch(/const STUCK_MS = \d+_000;/);
    expect(Number(/const STUCK_MS = (\d+)_000;/.exec(ts)![1])).toBeGreaterThanOrEqual(5); // 普通の読み込み中（数秒）は閉じない
    // 中身から ready が来たら「読めた」（ログイン前でも）。閉じたら戻す
    const r0 = ts.indexOf("case 'ready': {") + "case 'ready': {".length;
    const ready = ts.slice(r0, ts.indexOf('return;', r0));
    expect(ready.trimStart().startsWith('childLoaded = true;')).toBe(true);
    const closed = ts.slice(ts.indexOf('function onChildClosed()'), ts.indexOf('\n}\n', ts.indexOf('function onChildClosed()')));
    expect(closed).toContain('childLoaded = false;');
    // 開いた時刻を残す・古い窓の後から来る「閉じた」「便り」は新しい窓を消さない（世代で見分ける）
    expect(open).toMatch(/const gen = \+\+childGen;\s+child = await openSlipWindow\(\(m\) => \{ if \(gen === childGen\) void onChild\(m\); \}, \(\) => \{ if \(gen === childGen\) onChildClosed\(\); \}\);\s+childOpenedAt = Date\.now\(\);/);
    const drop = ts.slice(ts.indexOf('function dropStuckChild()'), ts.indexOf('\n}\n', ts.indexOf('function dropStuckChild()')));
    expect(drop.indexOf('childGen++')).toBeGreaterThan(-1);
    expect(drop.indexOf('childGen++')).toBeLessThan(drop.indexOf('close()')); // 先に世代を進めてから閉じる
    expect(drop).toMatch(/try \{ old\?\.close\(\); \} catch \{[^}]*\}/); // 壊れた窓の close が投げても
    expect(drop.indexOf('onChildClosed()')).toBeGreaterThan(drop.indexOf('close()')); // 自分で片付ける
  });
  it('自動で開く: 共有ランタイムのときだけ・次から裏で読み込む・直す操作が来たら取り消す', () => {
    const w = ts.slice(ts.indexOf('function wireEntry()'), ts.indexOf('\n}\n', ts.indexOf('function wireEntry()')));
    expect(w.indexOf('if (!sharedRuntime(O))')).toBeLessThan(w.indexOf('setTimeout'));
    expect(w).toContain('setStartupBehavior?.(O?.StartupBehavior?.load)');
    expect(w).toMatch(/setTimeout\(\(\) => \{ autoTimer = undefined; void openBig\(\); \}, AUTO_OPEN_MS\)/);
    expect(w).toMatch(/fix = command\(async \(\) => \{ cancelAutoOpen\(\);/);
    expect(AUTO_OPEN_MS).toBeLessThanOrEqual(1000);
    expect(ts).toMatch(/wire\(\);\s+wireEntry\(\);/);
  });
  it('古い Excel: 面板に「この Excel では自動で開けません」', () => {
    expect(ts).toContain("showFallback('この Excel では自動で開けません。下の「開単」を押してください')");
    const html = read('../taskpane.html');
    expect(html).toMatch(/id="lc-fallback"[^>]*hidden/);
    expect(html.indexOf('id="lc-fallback"')).toBeLessThan(html.indexOf('id="lc-open"')); // 案内のすぐ下にボタン
  });
  it('台帳 1 行目（D1）の出口: 修復の名前と近道', () => {
    expect(ENTRY_HINT).toBe('開単できないとき：スタート →「Excel パネル修復」→ Excel を開き直す ／ 近道 Ctrl+Alt+Shift+K');
    expect(read('excelBook.ts')).toMatch(/getRange\('D1'\);\s+hint\.values = \[\[entryHint\(HOSTED\)\]\];/);
    expect(entryHint(false)).toBe(ENTRY_HINT); // 本機版（外出 Mac）は修復の案内のまま
    expect(read('../local-host/install.mjs')).toContain('Excel パネル修復.lnk'); // 書いてある名前のショートカットを本当に作る
  });
});

describe('正式版（網上）の出口（大王 11-20・jinwa-pc 実測: 届かないと Excel 自身の言葉が出る）', () => {
  it('Excel の言葉「リソースをダウンロードできません」を見たら表に直接・修復や近道は書かない（正式版には修復が無い）', () => {
    expect(entryHint(true)).toBe(ENTRY_HINT_HOSTED);
    expect(ENTRY_HINT_HOSTED).toContain('リソースをダウンロードできません');
    expect(ENTRY_HINT_HOSTED).toContain('この表に直接入力');
    expect(ENTRY_HINT_HOSTED).not.toContain('修復');
  });
  it('どちらを出すかは構築時の VITE_HOSTED だけで決まる', () => {
    expect(read('excelBook.ts')).toContain("const HOSTED: boolean = import.meta.env.VITE_HOSTED === '1';");
  });
});

describe('初めて・ログインしていない: 大窓の中でログイン（11-19 草稿）', () => {
  const dlg = read('dialog.ts');
  it('面板は ready にログイン無しなら needLogin を返し、ログインが通ったら init を送る', () => {
    expect(ts).toMatch(/if \(!session\) \{ childAwaitLogin = true; child\.send\(\{ t: 'needLogin'/);
    expect(ts).toMatch(/if \(child && childAwaitLogin\) \{ childAwaitLogin = false; await sendInit\(\); \}/);
  });
  it('大窓の needLogin: ログインの箱を出し、「Excel に戻る」は閉じるだけ（残した標签を空で上書きしない）', () => {
    const c = dlg.slice(dlg.indexOf("case 'needLogin'"), dlg.indexOf('case ', dlg.indexOf("case 'needLogin'") + 5));
    expect(c).toContain('firstLogin = true');
    expect(c).toContain('showRelogin()');
    expect(c).toContain('Excel に戻る');
    const later = dlg.slice(dlg.indexOf('function reloginLater'), dlg.indexOf('\n}\n', dlg.indexOf('function reloginLater')));
    expect(later).toContain("if (firstLogin) link.send({ t: 'close' }); else hideRelogin();");
    expect(later.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')).not.toMatch(/sendTabs|stash/);
  });
});

describe('配信役が止まっている・窓が Excel とつながらない（11-19 f 版 jinwa-pc D9）', () => {
  it('開く前に確かめる: 返事が ok だけ true。エラー・止まったまま（時間切れ）は false', async () => {
    expect(await reachable('u', (async () => ({ ok: true })) as any)).toBe(true);
    expect(await reachable('u', (async () => ({ ok: false })) as any)).toBe(false);
    expect(await reachable('u', (async () => { throw new Error('refused'); }) as any)).toBe(false);
    const hang = ((_u: string, o: any) => new Promise((_r, j) => o.signal.addEventListener('abort', () => j(new Error('abort'))))) as any;
    expect(await reachable('u', hang, 20)).toBe(false);
  });
  it('openBig は大窓を開く前に確かめ、だめなら面板の大きい字（理由＋修復）', () => {
    const body = ts.slice(ts.indexOf('function openBig()'), ts.indexOf('/* ---------- 入口'));
    expect(body.indexOf('reachable(')).toBeGreaterThan(-1);
    expect(body.indexOf('reachable(')).toBeLessThan(body.indexOf('openSlipWindow('));
    expect(body).toContain('showFallback(SERVER_DOWN)');
    expect(SERVER_DOWN).toContain('Excel パネル修復');
  });
  it('Office が「閉じた」と言った後の窓: 面板は相手にしないが、「閉じる」だけは聞いて本当に閉じる', async () => {
    const h: Record<string, (a: any) => void> = {};
    let closed = 0;
    const dlg = { addEventHandler: (t: string, f: any) => { h[t] = f; }, messageChild: () => undefined, close: () => { closed++; } };
    (globalThis as any).Office = { EventType: { DialogMessageReceived: 'msg', DialogEventReceived: 'evt' }, context: { ui: { displayDialogAsync: (_u: string, _o: any, cb: any) => cb({ status: 'succeeded', value: dlg }) } } };
    const got: any[] = []; let gone = 0;
    try {
      await openSlipWindow((m) => got.push(m), () => { gone++; });
      h.msg({ message: JSON.stringify({ t: 'ready' }) });
      expect(got).toEqual([{ t: 'ready' }]);
      h.evt({ error: 12002 }); // 読み込めなかった
      expect(gone).toBe(1);
      h.msg({ message: JSON.stringify({ t: 'ready' }) }); // 「再試行」で中身だけ出た
      expect(got).toHaveLength(1);
      h.msg({ message: JSON.stringify({ t: 'close' }) });
      expect(closed).toBe(1);
    } finally { delete (globalThis as any).Office; }
  });
  it('つながらない窓の画面: 大きい字・今の入口（タブの「開単」・近道）・閉じるボタン。古い「右の面板」は言わない', () => {
    const dlg = read('dialog.ts');
    const lost = dlg.slice(dlg.indexOf('const LOST_TITLE'), dlg.indexOf('function start()'));
    expect(lost).toContain('「開単」タブの「開単」');
    expect(lost).toContain('Ctrl+Alt+Shift+K');
    expect(lost).toContain('この窓を閉じる');
    expect(lost).toContain("link.send({ t: 'close' })");
    expect(dlg).not.toContain('右の面板');
    expect(read('dialog.css')).toMatch(/\.lost-t\{font-size:28px/);
  });
});
