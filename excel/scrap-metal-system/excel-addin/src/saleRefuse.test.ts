import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCommands } from './commands';
import { createSalePanel } from './salePanel';
import { readForSend } from './saleLedgerBook';

vi.mock('./saleLedgerBook', async (o) => ({ ...(await o() as object), readForSend: vi.fn(), readBookId: vi.fn(async () => 'B1') }));
vi.mock('./metrics', () => ({ report: vi.fn() })); // 計測の送り先は試験に無い

const read = (f: string) => readFileSync(resolve(__dirname, f), 'utf8');
const REASON = 'このファイルは売鉄記録です。開単は開単のファイルで';
const g = globalThis as any;
const $ = (id: string) => document.getElementById(id)!;

/** 面板（隠れている）と Office の偽物。show・dialog を差し替えて失敗を作る */
function setup(over: { show?: any; dialog?: any; shared?: boolean; loggedIn?: boolean; sync?: any } = {}) {
  document.body.innerHTML = /<body>([\s\S]*)<\/body>/.exec(read('../taskpane.html'))![1].replace(/<script[\s\S]*?<\/script>/g, '');
  const cmds: Record<string, (e?: any) => void> = {};
  const closed: Array<() => void> = [];
  const show = 'show' in over ? over.show : vi.fn(async () => undefined);
  const dialog = 'dialog' in over ? over.dialog : vi.fn((_u: string, _o: any, cb: any) => cb({ status: 'succeeded', value: { addEventHandler: (_t: string, f: () => void) => closed.push(f) } }));
  g.Office = {
    actions: { associate: (n: string, f: any) => { cmds[n] = f; } },
    addin: { showAsTaskpane: show },
    EventType: { DialogEventReceived: 'evt' },
    context: { requirements: { isSetSupported: () => over.shared !== false }, ui: { displayDialogAsync: dialog } },
  };
  const toLogin = () => { $('login').hidden = false; $('sale').hidden = true; };
  const panel = createSalePanel({ api: { saleLedgerSync: over.sync } as any, toLogin, operatorName: () => 'テスト' });
  panel.wire();
  const c = createCommands(async () => undefined);
  c.register(g.Office, g); c.ready(panel.commands);
  $('login').hidden = over.loggedIn !== false;
  $('sale').hidden = over.loggedIn === false;
  return { cmds, show, dialog, closed, panel };
}
const press = (f: (e?: any) => void) => new Promise<void>((ok) => { f({ completed: ok }); });

describe('売鉄記録のブックで「開単」「台帳で選んだ伝票を直す」を押したとき', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); delete g.Office; delete g.openBig; delete g.fixSelected; document.body.innerHTML = ''; });

  it.each(['openBig', 'fixSelected'])('%s: 隠れている面板を前に出し、断る理由を見せる・小窓は出さない', async (name) => {
    const { cmds, show, dialog } = setup();
    await press(cmds[name]);
    expect(show).toHaveBeenCalledTimes(1);
    expect($('sl-res').hidden).toBe(false);
    expect($('sl-res-p').textContent).toBe(REASON);
    expect(dialog).not.toHaveBeenCalled();
  });

  it('ログイン前は売鉄の画面が隠れているので、ログインの箱に理由を出す', async () => {
    const { cmds } = setup({ loggedIn: false });
    await press(cmds.openBig);
    expect($('lg-err').textContent).toBe(REASON);
  });

  it.each([
    ['失敗を返す', async () => { throw new Error('x'); }],
    ['その場で投げる', () => { throw new Error('x'); }],
    ['無い（古い Excel）', undefined],
  ])('面板を出せない（%s）→ 理由を書いた小窓を出す', async (_n, show) => {
    const { cmds, dialog } = setup({ show });
    await press(cmds.openBig);
    expect(dialog).toHaveBeenCalledTimes(1);
    expect(dialog.mock.calls[0][0]).toMatch(/\/notice\.html$/);
  });

  it('面板の返事が来ないまま → 3 秒で小窓・ボタンは固まらない', async () => {
    const { cmds, dialog } = setup({ show: () => new Promise(() => undefined) });
    const done = press(cmds.openBig);
    await vi.advanceTimersByTimeAsync(2900);
    expect(dialog).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(200);
    expect(dialog).toHaveBeenCalledTimes(1);
    await done;
  });

  it('小窓も出せない・返事が無くても completed は必ず呼ぶ', async () => {
    const bad = () => { throw new Error('x'); };
    await press(setup({ show: bad, dialog: bad }).cmds.openBig);
    const done = press(setup({ show: bad, dialog: () => undefined }).cmds.openBig);
    await vi.advanceTimersByTimeAsync(11_000);
    await done;
  });

  it('共有ランタイムの無い Excel: completed で小窓ごと消えるので、小窓が閉じてから completed', async () => {
    const { cmds, closed } = setup({ show: undefined, shared: false });
    const completed = vi.fn();
    cmds.openBig({ completed });
    await vi.advanceTimersByTimeAsync(1000);
    expect(completed).not.toHaveBeenCalled();
    closed[0]();
    await vi.advanceTimersByTimeAsync(0);
    expect(completed).toHaveBeenCalledTimes(1);
  });

  it('小窓のページ: 同じ理由・構築の入口に入っている・script が無くても読める', () => {
    const html = read('../notice.html');
    expect(html).toContain(REASON);
    expect(html).not.toContain('<script');
    expect(read('../vite.config.ts')).toContain("new URL('notice.html', import.meta.url)");
  });
});

describe('送信の状態が出ているときに「開単」を押しても、状態とボタンを消さない（大王 12-22）', () => {
  const err = (status: number) => Object.assign(new Error('x'), { status });
  const flush = () => vi.advanceTimersByTimeAsync(60_000);
  beforeEach(() => {
    vi.useFakeTimers();
    const mem = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) });
    vi.mocked(readForSend).mockResolvedValue({ workbookId: 'B1', workbookName: 'x', built: { scope: {}, rows: [{ clientId: 'r1', excelRow: 5 }] } } as any);
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); delete g.Office; delete g.openBig; delete g.fixSelected; document.body.innerHTML = ''; });
  const res = () => $('sl-res').innerHTML;

  it('送っている途中: 状態はそのまま・送るボタンも押せないまま・断る理由は別の行に出す', async () => {
    const { cmds, show } = setup({ sync: () => new Promise(() => undefined) });
    $('sl-send').click(); await vi.advanceTimersByTimeAsync(0);
    const before = res();
    await press(cmds.openBig);
    expect(show).toHaveBeenCalledTimes(1);
    expect(res()).toBe(before);
    expect(($('sl-send') as HTMLButtonElement).disabled).toBe(true);
    expect($('sl-no').textContent).toBe(REASON);
  });

  it('網が切れて止まった: 「もう一度送る」が残り、押せば同じ番号で送り、断りの行は消える', async () => {
    const sync = vi.fn(async (_b: any) => { throw new TypeError('Failed to fetch'); });
    const { cmds } = setup({ sync });
    $('sl-send').click(); await flush();
    const n = sync.mock.calls.length;
    await press(cmds.openBig);
    const btn = $('sl-res-btn');
    expect(btn.hidden).toBe(false);
    expect(btn.dataset.act).toBe('resend');
    btn.click(); await flush();
    expect(sync.mock.calls.length).toBeGreaterThan(n);
    expect(new Set(sync.mock.calls.map((c) => c[0].snapshotId)).size).toBe(1);
    expect($('sl-no').textContent).toBe('');
  });

  it('送り終わった結果も残る。もう一度押しても断りは 1 行のまま', async () => {
    const { cmds } = setup({ sync: async () => ({ counts: { accepted: 1, unchanged: 0, changed: 0, added: 1, suspectDeleted: 0, ignoredBlank: 0 }, rejected: [], groups: [], review: [] }) });
    $('sl-send').click(); await flush();
    const before = res();
    expect(before).toContain('送りました');
    await press(cmds.openBig); await press(cmds.fixSelected);
    expect(res()).toBe(before);
    expect($('sl-no').textContent).toBe(REASON);
  });

  it('断りの行は初めから場所を取り、出ても消えても下の結果とボタンを動かさない（裁定 111）', async () => {
    const { cmds } = setup({ sync: async () => { throw new TypeError('Failed to fetch'); } });
    const no = $('sl-no');
    const shape = () => [no.hidden, no.className, no.getAttribute('style')];
    const first = shape();
    expect(no.hidden).toBe(false);
    $('sl-send').click(); await flush();
    await press(cmds.openBig);
    expect(no.textContent).toBe(REASON);
    expect(shape()).toEqual(first); // 変わるのは文字だけ
    // 一番狭い面板で 2 行に折れる → いつも 2 行ぶん
    const css = /\.sl-no\{([^}]*)\}/.exec(read('style.css'))?.[1] ?? '';
    const lh = Number(/line-height:([\d.]+)/.exec(css)?.[1]);
    expect(Number(/min-height:([\d.]+)em/.exec(css)?.[1])).toBeGreaterThanOrEqual(lh * 2);
  });

  it('ログイン切れで止まった: 開単を押した後でも、ログインし直せば自動で送る', async () => {
    const sync = vi.fn(async (_b: any) => { throw err(401); });
    const { cmds, panel } = setup({ sync });
    $('sl-send').click(); await flush();
    await press(cmds.openBig);
    expect($('lg-err').textContent).toBe(REASON);
    const n = sync.mock.calls.length;
    panel.afterLogin(); await flush();
    expect(sync.mock.calls.length).toBeGreaterThan(n);
    expect(new Set(sync.mock.calls.map((c) => c[0].snapshotId)).size).toBe(1);
  });

  // 12-22 店: 面板の「売鉄を送る」に焦点が入っていて、Enter・空白で送れてしまう状態だった
  describe('焦点は送るボタンに自動で入らない（Enter・空白の押し間違いで送らない）', () => {
    const SEND = ['sl-send', 'sl-res-btn'];
    const focused = () => (document.activeElement as HTMLElement | null)?.id ?? '';
    const ok = async () => ({ counts: { accepted: 1, unchanged: 0, changed: 0, added: 1, suspectDeleted: 0, ignoredBlank: 0 }, rejected: [], groups: [], review: [] });

    it('面板を出したとき・ログインし直したとき・開単を断ったとき', async () => {
      const { panel, cmds } = setup();
      panel.show(); expect(SEND).not.toContain(focused());
      panel.afterLogin(); expect(SEND).not.toContain(focused());
      await press(cmds.openBig); expect(SEND).not.toContain(focused());
    });

    it.each([['送り終わった', ok], ['網が切れた', async () => { throw new TypeError('Failed to fetch'); }]])('送るを押した後（%s）も残らない・押せば送れる', async (_n, sync) => {
      const spy = vi.fn(sync as any);
      setup({ sync: spy });
      $('sl-send').focus(); $('sl-send').click(); await flush();
      expect(spy).toHaveBeenCalled();
      expect(SEND).not.toContain(focused());
    });

    it('「もう一度送る」を押した後も残らない', async () => {
      const spy = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
      setup({ sync: spy });
      $('sl-send').click(); await flush();
      const n = spy.mock.calls.length;
      $('sl-res-btn').focus(); $('sl-res-btn').click(); await flush();
      expect(spy.mock.calls.length).toBeGreaterThan(n);
      expect(SEND).not.toContain(focused());
    });
  });
});
