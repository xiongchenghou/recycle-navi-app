import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryBook } from './book';

/**
 * 面板がまだ読み込まれていないときに押された「開単」（12-22 店の売鉄記録で、押しても何も起きなかった）。
 * main.ts を丸ごと動かす。Office の偽物は本物の office.js と同じく、登録の無い命令は待たせずに捨てる。
 */
const h = vi.hoisted(() => ({
  kind: undefined as undefined | ((sale: boolean) => void),
  say: undefined as undefined | ((why: string) => void),
  open: vi.fn(),
  book: undefined as any,
}));
vi.mock('./excel', () => ({ inExcel: () => true }));
vi.mock('./metrics', () => ({ report: vi.fn() }));
vi.mock('./autoSave', () => ({ withAutoSave: (b: unknown) => b }));
vi.mock('./excelBook', async (o) => ({ ...(await o() as object), ExcelBook: class { constructor() { return h.book(); } } }));
vi.mock('./channel', async (o) => ({ ...(await o() as object), openSlipWindow: h.open }));
vi.mock('./saleLedgerBook', async (o) => ({
  ...(await o() as object),
  waitSaleBook: (say: (why: string) => void) => new Promise<boolean>((ok) => { h.say = say; h.kind = ok; }),
  readBookId: async () => 'B1',
  readForSend: vi.fn(async () => { throw new Error('送ってはいけない'); }),
}));

const REASON = 'このファイルは売鉄記録です。開単は開単のファイルで';
const g = globalThis as any;
const $ = (id: string) => document.getElementById(id)!;
const html = readFileSync(resolve(__dirname, '../taskpane.html'), 'utf8');
const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);

async function load(o: { online?: boolean; loggedIn?: boolean; lateActions?: boolean } = {}) {
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(html)![1].replace(/<script[\s\S]*?<\/script>/g, '');
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
  if (o.loggedIn !== false) mem.set('xl.session', JSON.stringify({ token: 't', operatorId: 1, operatorName: 'テスト', loginCode: 'x' }));
  // 配信役（本機）はいつも返事をする。後端だけ online で切り替える
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (u: string) => {
    calls.push(String(u));
    if (String(u).includes('dialog.html')) return new Response('', { status: 200 });
    if (o.online === false) throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify({ code: 200, data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }));
  const reads = vi.fn();
  h.book = () => { const b = new MemoryBook() as any; b.activeLedgerRow = async () => { reads(); return undefined; }; return b; };
  h.open.mockReset().mockImplementation(async () => ({ send: vi.fn(), close: vi.fn() }));
  const map: Record<string, (e: any) => void> = {};
  let onReady: () => void = () => undefined;
  const show = vi.fn(async () => undefined);
  g.Office = {
    onReady: (f: () => void) => { onReady = f; },
    actions: { associate: (n: string, f: any) => { map[n] = f; } },
    addin: { showAsTaskpane: show, setStartupBehavior: vi.fn(async () => undefined) },
    StartupBehavior: { load: 'load' },
    context: { requirements: { isSetSupported: () => true }, document: { url: '' } },
  };
  const actions = g.Office.actions;
  if (o.lateActions) delete g.Office.actions;
  vi.resetModules();
  await import('./main');
  g.Office.actions = actions;
  const press = (name: string) => {
    const completed = vi.fn();
    if (map[name]) map[name]({ completed }); // 登録が無ければ捨てる（office.js の ooeInvalidCallback）
    return completed;
  };
  return { press, show, calls, reads, ready: () => onReady(), sent: () => calls.filter((u) => u.includes('sale-ledger')) };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals();
  delete g.Office; delete g.openBig; delete g.fixSelected; document.body.innerHTML = '';
});

describe('売鉄記録のブック: 面板が読み込まれる前に押した', () => {
  it.each(['openBig', 'fixSelected'])('%s: Office の準備より前でも受けておき、ブックの種類が判ったら 1 回だけ断る・送らない', async (name) => {
    const p = await load();
    const completed = p.press(name);
    p.ready(); await tick(500);
    expect(completed).not.toHaveBeenCalled();
    h.kind!(true); await tick(10);
    expect($('sl-res').hidden).toBe(false);
    expect($('sl-res-p').textContent).toBe(REASON);
    expect(p.show).toHaveBeenCalledTimes(1);
    expect(completed).toHaveBeenCalledTimes(1);
    await tick(60_000);
    expect(p.show).toHaveBeenCalledTimes(1);
    expect(p.sent()).toEqual([]);
    expect(h.open).not.toHaveBeenCalled();
  });

  it('何度押しても・2 つのボタンを押しても断りは 1 回。Excel にはどの押下も終わりを返す', async () => {
    const p = await load();
    const all = [p.press('openBig'), p.press('openBig'), p.press('fixSelected')];
    p.ready(); await tick(); h.kind!(true); await tick(10);
    expect(p.show).toHaveBeenCalledTimes(1);
    for (const c of all) expect(c).toHaveBeenCalledTimes(1);
    expect(p.sent()).toEqual([]);
  });

  it('読み込んだ時に Office.actions がまだ無くても、準備ができたら登録される', async () => {
    const p = await load({ lateActions: true });
    p.ready(); await tick(); h.kind!(true); await tick(10);
    const completed = p.press('openBig'); await tick(10);
    expect(completed).toHaveBeenCalledTimes(1);
    expect($('sl-res-p').textContent).toBe(REASON);
  });

  it('ログイン前: 理由はログインの箱に出る', async () => {
    const p = await load({ loggedIn: false });
    p.press('openBig'); p.ready(); await tick(); h.kind!(true); await tick(10);
    expect($('login').hidden).toBe(false);
    expect($('lg-err').textContent).toBe(REASON);
  });
});

describe('開単のブック: 起動', () => {
  const start = async (o: { online?: boolean; press?: string[] } = {}) => {
    const p = await load(o);
    const done = (o.press ?? []).map((n) => p.press(n));
    p.ready(); await tick(); h.kind!(false); await tick(10);
    return { ...p, done };
  };

  it('読み込み前に押した「開単」: 自動を待たずに開き、自動と重なっても 1 枚', async () => {
    const p = await start({ press: ['openBig', 'openBig'] });
    expect(h.open).toHaveBeenCalledTimes(1);
    for (const c of p.done) expect(c).toHaveBeenCalledTimes(1);
    await tick(5_000);
    expect(h.open).toHaveBeenCalledTimes(1);
    expect(p.sent()).toEqual([]);
  });

  it('押していなければ、今までどおり少し待って自動で 1 枚開く', async () => {
    await start();
    expect(h.open).not.toHaveBeenCalled();
    await tick(1_000);
    expect(h.open).toHaveBeenCalledTimes(1);
  });

  it.each([[['openBig']], [[]]])('断網: 後端に届かなくても大窓は 1 枚開く（押した %j）', async (press) => {
    const p = await start({ online: false, press });
    await tick(5_000);
    expect(h.open).toHaveBeenCalledTimes(1);
    for (const c of p.done) expect(c).toHaveBeenCalledTimes(1);
  });

  it('読み込み前に押した「台帳で選んだ伝票を直す」: 直す処理が 1 回走り、自動の大窓は出さない', async () => {
    const p = await start({ press: ['fixSelected'] });
    await tick(5_000);
    expect(p.reads).toHaveBeenCalledTimes(1);
    expect(h.open).not.toHaveBeenCalled();
    expect($('lc-err').textContent).not.toBe('');
    expect(p.done[0]).toHaveBeenCalledTimes(1);
  });

  it('起動した後に押した「開単」: 開いていれば 2 枚目は出さない', async () => {
    const p = await start();
    await tick(1_000);
    const c = p.press('openBig'); await tick(10);
    expect(c).toHaveBeenCalledTimes(1);
    expect(h.open).toHaveBeenCalledTimes(1);
  });
});

describe('ブックの種類がなかなか判らない（セル編集中など）', () => {
  it('10 秒で Excel のボタンを放し、面板に理由と押し直しを出す。後から勝手に動かない', async () => {
    const p = await load();
    const completed = p.press('openBig');
    p.ready(); await tick();
    h.say!('セルを編集中です');
    await tick(9_000);
    expect(completed).not.toHaveBeenCalled();
    await tick(1_500);
    expect(completed).toHaveBeenCalledTimes(1);
    expect(p.show).toHaveBeenCalledTimes(1);
    expect($('boot-wait').hidden).toBe(false);
    expect($('boot-wait').textContent).toContain('セルを編集中です');
    expect($('boot-wait').textContent).toContain('もう一度');
    h.say!('セルを編集中です'); // 1 秒ごとの言い直しで消えない
    expect($('boot-wait').textContent).toContain('もう一度');
    h.kind!(true); await tick(10);
    expect($('boot-wait').hidden).toBe(true);
    expect($('sl-res').hidden).toBe(true); // 捨てた押下は後から処理しない
    const again = p.press('openBig'); await tick(10);
    expect(again).toHaveBeenCalledTimes(1);
    expect($('sl-res-p').textContent).toBe(REASON);
  });

  it('Office の準備が来ないままでもボタンは固まらない', async () => {
    const p = await load();
    p.show.mockImplementation(() => { throw new Error('x'); });
    const completed = p.press('openBig');
    await tick(14_000);
    expect(completed).toHaveBeenCalledTimes(1);
  });
});
