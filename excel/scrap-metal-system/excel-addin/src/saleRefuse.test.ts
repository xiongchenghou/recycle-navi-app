import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSalePanel } from './salePanel';

vi.mock('./metrics', () => ({ report: vi.fn() })); // 計測の送り先は試験に無い

const read = (f: string) => readFileSync(resolve(__dirname, f), 'utf8');
const REASON = 'このファイルは売鉄記録です。開単は開単のファイルで';
const g = globalThis as any;
const $ = (id: string) => document.getElementById(id)!;

/** 面板（隠れている）と Office の偽物。show・dialog を差し替えて失敗を作る */
function setup(over: { show?: any; dialog?: any; shared?: boolean; loggedIn?: boolean } = {}) {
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
  createSalePanel({ api: {} as any, toLogin: () => undefined, operatorName: () => 'テスト' }).wire();
  $('login').hidden = over.loggedIn !== false;
  $('sale').hidden = over.loggedIn === false;
  return { cmds, show, dialog, closed };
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
