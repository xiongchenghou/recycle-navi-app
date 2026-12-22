/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyLine, newDraft, type Draft } from './model';

/** 大窓をまるごと jsdom で動かす（面板は偽物・後端は偽の fetch） */
const html = readFileSync(resolve(__dirname, '..', 'dialog.html'), 'utf8');
const body = html.slice(html.indexOf('<body>') + 6, html.indexOf('<script type="module" src="/src/dialog.ts"'));
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const input = (id: string) => $<HTMLInputElement>(id);
let cleanup: (() => void)[] = [];
let sent: any[] = [];
let calls: { url: string; body?: any }[] = [];
let takeSeq = 7;
let offline = false;
let slowDiscard: Promise<unknown> | undefined;
let slowTake: Promise<unknown> | undefined;
let truck: Record<string, unknown> = {};
let pushScale: () => void = () => undefined;
const from = (m: unknown) => window.dispatchEvent(new MessageEvent('message', { data: m, origin: location.origin, source: window }));
const key = (k: string, o: KeyboardEventInit = {}) => (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...o }));
const type = (id: string, v: string) => { input(id).value = v; input(id).dispatchEvent(new InputEvent('input', { bubbles: true })); };
const flush = () => vi.advanceTimersByTimeAsync(20);
const slip = (o: Partial<Draft> = {}): Draft => ({ ...newDraft('orig'), customerName: 'テスト商事', plateNo: '1234', remarks: 'めも', slipType: 'SALE',
  lines: [{ ...emptyLine(), productId: 1, productName: '鉄スクラップ', gross: 4560, unitPrice: 40 }, { ...emptyLine(), productId: 2, productName: 'アルミ', gross: 80, unitPrice: 100 }], ...o });
const tabCount = () => document.querySelectorAll('#tabs .tab').length;
const lastTabs = () => sent.filter((m) => m.t === 'tabs').at(-1);
const open = async (d = slip()) => { from({ t: 'open', draft: d, note: '' }); await flush(); };
const clear = () => $('b-clear').click();
const undo = () => $('undo-go').click();

beforeEach(async () => {
  vi.resetModules();
  vi.useFakeTimers();
  document.body.innerHTML = body;
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
  // 前の試験の大窓が同じ窓・文書に残した受け口を、終わりに外す
  for (const target of [window, document]) {
    const add = target.addEventListener.bind(target);
    vi.spyOn(target, 'addEventListener').mockImplementation(((n: string, f: EventListener, o?: AddEventListenerOptions) => { add(n, f, o); cleanup.push(() => target.removeEventListener(n, f, o)); }) as never);
  }
  sent = []; calls = []; offline = false; slowDiscard = slowTake = undefined; truck = { enabled: false, connected: false, value: null, stable: false, seq: null, taken: false, step: null };
  vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const b = typeof init?.body === 'string' ? JSON.parse(init.body) : undefined;
    calls.push({ url: String(url), body: b });
    const json = (x: unknown) => new Response(JSON.stringify(x), { status: 200, headers: { 'Content-Type': 'application/json' } });
    if (slowDiscard && String(url).includes('discard')) await slowDiscard;
    if (offline) throw new TypeError('Failed to fetch');
    if (slowTake && String(url).includes('/scale/take')) await slowTake;
    if (String(url).includes('/scale/take')) return json({ ok: true, value: 9000, seq: takeSeq });
    if (String(url).includes('/scale/wait')) return new Promise<Response>((ok) => { pushScale = () => ok(json({ token: 't2', small: truck, truck })); });
    if (String(url).includes('/scale/status')) return json({ token: 't', small: truck, truck });
    return json({});
  }));
  vi.spyOn(window, 'postMessage').mockImplementation(((m: unknown) => { sent.push(JSON.parse(JSON.stringify(m))); }) as never);
  vi.stubGlobal('requestIdleCallback', () => 0);
});
afterEach(() => { cleanup.splice(0).forEach((f) => f()); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
async function start() {
  await import('./dialog');
  from({ t: 'init', session: { token: 'x', operatorName: 'テスト' }, products: [], online: true, restore: [] });
  await flush();
}

describe('「この伝票をクリア」（大窓）', () => {
  it('全部空・買取現金・光標は車号・何を消したか出る → 元に戻すで同じ伝票（同じ clientId）', async () => {
    await start(); await open();
    expect(input('f-customer').value).toBe('テスト商事');
    const total = $('t-total').textContent;
    clear();
    expect([input('f-customer').value, input('f-plate').value, input('f-remarks').value]).toEqual(['', '', '']);
    expect($('kind-badge').textContent).toBe('買取');
    expect(document.activeElement?.id).toBe('f-plate');
    expect($('undo').hidden).toBe(false);
    expect($('undo-p').textContent).toBe('テスト商事・1234・明細 2 行（鉄スクラップ 4,560 kg ほか）');
    expect(tabCount()).toBe(1);
    undo();
    expect([input('f-customer').value, input('f-plate').value, input('f-remarks').value]).toEqual(['テスト商事', '1234', 'めも']);
    expect($('t-total').textContent).toBe(total);
    expect($('undo-t').textContent).toBe('元に戻しました');
    expect(tabCount()).toBe(1);
    expect(lastTabs().kept[0].draft.clientId).toBe('orig');
  });
  it('8 秒で消えて、もう戻らない', async () => {
    await start(); await open(); clear();
    await vi.advanceTimersByTimeAsync(7900); expect($('undo').hidden).toBe(false);
    await vi.advanceTimersByTimeAsync(200); expect($('undo').hidden).toBe(true);
    undo(); expect(input('f-customer').value).toBe('');
  });
  it('打った後に戻すと両方残る（元は右の新しいタブ）', async () => {
    await start(); await open(); clear();
    type('f-customer', 'つぎの客'); undo();
    expect(tabCount()).toBe(2);
    expect(input('f-customer').value).toBe('テスト商事');
    expect([...document.querySelectorAll('#tabs .tab')].map((t) => t.classList.contains('on'))).toEqual([false, true]);
    expect(document.querySelector('#tabs .tab')!.textContent).toContain('つぎの客');
    expect($('undo-t').textContent).toContain('左のタブ');
  });
  it('5 枚いっぱいなら止まって待ち、1 枚閉じたら戻せる', async () => {
    await start();
    for (const id of ['a', 'b', 'c', 'd', 'e']) await open(slip({ clientId: id, customerName: `客${id}` }));
    expect(tabCount()).toBe(5);
    clear(); type('f-customer', 'つぎの客'); undo();
    expect($('undo-p').textContent).toContain('いっぱい');
    await vi.advanceTimersByTimeAsync(20_000);
    expect($('undo').hidden).toBe(false);
    expect(input('f-customer').value).toBe('つぎの客');
    // 1 枚台帳へ入って閉じた → また 8 秒数える・戻せる
    document.querySelector<HTMLElement>('#tabs .tab .tab-go')!.click();
    from({ t: 'kept', slipNo: 'T-1', check: false, note: '' });
    document.querySelectorAll<HTMLElement>('#tabs .tab .tab-go')[4].click();
    expect(tabCount()).toBe(4);
    expect($('undo-p').textContent).toContain('客e');
    undo();
    expect(tabCount()).toBe(5);
    expect(input('f-customer').value).toBe('客e');
  });
  it('別の標签へ移ってから戻すと、元の標签へ戻って元の伝票が出る（移った先は触らない）', async () => {
    await start(); await open(); await open(slip({ clientId: 'next', customerName: 'となりの客' }));
    const go = (i: number) => document.querySelectorAll<HTMLElement>('#tabs .tab .tab-go')[i].click();
    go(0); clear(); go(1);
    expect(input('f-customer').value).toBe('となりの客');
    expect($('undo').hidden).toBe(false);
    undo();
    expect(tabCount()).toBe(2);
    expect([...document.querySelectorAll('#tabs .tab')].map((x) => x.classList.contains('on'))).toEqual([true, false]);
    expect(input('f-customer').value).toBe('テスト商事');
    go(1);
    expect(input('f-customer').value).toBe('となりの客');
  });
  it('空の伝票は押しても何も出ない', async () => {
    await start(); clear(); expect($('undo').hidden).toBe(true);
  });
  it('仮番・正式番号・直し中・Web で作廃／完了: 釦は席だけ、キーも右クリックも効かない', async () => {
    await start();
    const cases: [Draft, string?][] = [
      [slip({ clientId: 'k', provisionalNo: 'T-1' })], [slip({ clientId: 'n', slipNo: 6 })], [slip({ clientId: 'e', edit: { slipNo: 5, baseVersion: 1, date: '2026-01-01' } })],
      [slip({ clientId: 'v', slipNo: 7 }), 'VOID'], [slip({ clientId: 'd', slipNo: 8 }), 'LEDGER_CONFIRMED'],
    ];
    for (const [d, status] of cases) {
      await open(d);
      if (status) { from({ t: 'web', at: '10:00', slips: [{ slip: { id: 1, slipNo: d.slipNo, version: 2, status }, who: 'Web' }] }); await flush(); }
      expect($('b-clear').classList.contains('off')).toBe(true);
      expect($('b-clear').hidden).toBe(false);
      key('Backspace', { ctrlKey: true, shiftKey: true });
      expect(input('f-customer').value).toBe('テスト商事');
      document.querySelector('#tabs .tab.on')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
      expect($<HTMLButtonElement>('tm-clear').disabled).toBe(true);
      expect($('tm-note').textContent).toContain('クリアできません');
    }
  });
  it('保存中は灰色で押せず、失敗で戻ったらまた押せる', async () => {
    await start(); await open(); $('b-save').click();
    expect(sent.some((m) => m.t === 'save')).toBe(true);
    expect($<HTMLButtonElement>('b-clear').disabled).toBe(true);
    expect($('b-clear').classList.contains('off')).toBe(false);
    key('Backspace', { ctrlKey: true, shiftKey: true });
    expect(input('f-customer').value).toBe('テスト商事');
    from({ t: 'failed', message: 'x' });
    expect($<HTMLButtonElement>('b-clear').disabled).toBe(false);
  });
  it('Ctrl+Shift+Backspace と、標签の右クリック（別の標签は前に出してから消す）', async () => {
    await start(); await open(); key('Backspace', { ctrlKey: true, shiftKey: true });
    expect(input('f-customer').value).toBe(''); undo();
    $('tab-new').click(); expect(tabCount()).toBe(2);
    document.querySelector('#tabs .tab')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    expect($('tmenu').hidden).toBe(false);
    $('tm-clear').click();
    expect($('tmenu').hidden).toBe(true);
    expect($('undo-p').textContent).toContain('テスト商事');
  });
  it('右クリックの菜单が出ている間の Esc は菜单だけ閉じる（窓は閉じない）', async () => {
    await start();
    document.querySelector('#tabs .tab')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }));
    key('Escape');
    expect($('tmenu').hidden).toBe(true);
    expect(sent.some((m) => m.t === 'close')).toBe(false);
  });
});

describe('クリアと大秤の読み', () => {
  const discards = () => calls.filter((c) => c.url.includes('discard'));
  const takesN = () => calls.filter((c) => c.url.includes('/scale/take') && !c.url.includes('discard'));
  beforeEach(async () => {
    takeSeq = 7;
    truck = { enabled: true, connected: true, value: 9000, stable: true, seq: 7, taken: false, step: 10 };
    await start();
    key('F8'); await flush();
    truck.taken = true; // 後端は「入れた」と返してくる
    pushScale(); await flush();
  });
  it('8 秒の間は返さず面板へは預け続け、過ぎたら返す', async () => {
    expect(takesN()).toHaveLength(1);
    clear();
    expect(discards()).toHaveLength(0);
    expect(lastTabs().takeSeqs).toEqual([7]);
    await vi.advanceTimersByTimeAsync(8100);
    expect(discards()).toHaveLength(1);
    expect(lastTabs().takeSeqs).toEqual([]);
  });
  it('元に戻せば返さない・読みの印も戻る', async () => {
    const cell = () => document.querySelector('#rows input[data-r="0"][data-c="gross"]')!;
    expect(cell().closest('.from-scale')).not.toBeNull();
    clear();
    expect(cell().closest('.from-scale')).toBeNull();
    undo();
    expect(cell().closest('.from-scale')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(9000);
    expect(discards()).toHaveLength(0);
    expect(lastTabs().takeSeqs).toEqual([7]);
  });
  it('消してすぐ F8: 先に返してから取り直す。8 秒過ぎても二度返さない・元に戻しても重さは残る', async () => {
    const kind = () => $('scale').dataset.kind;
    expect(kind()).toBe('taken');
    clear();
    expect(kind()).toBe('ready');
    key('F8'); await flush();
    expect(discards()).toHaveLength(1);
    expect(takesN()).toHaveLength(2);
    const order = calls.filter((c) => c.url.includes('/scale/')).map((c) => (c.url.includes('discard') ? 'd' : c.url.includes('/take') ? 't' : '')).join('');
    expect(order).toBe('tdt');
    undo();
    expect(tabCount()).toBe(2);
    expect(document.querySelector<HTMLInputElement>('#rows input[data-r="0"][data-c="gross"]')!.value.replace(',', '')).toBe('9000');
    await vi.advanceTimersByTimeAsync(9000);
    expect(discards()).toHaveLength(1);
    expect(lastTabs().takeSeqs).toEqual([7]);
  });
  it('取り直した読みは 1 枚の伝票だけが持つ（元の伝票を後でクリアしても、期限が来ても、その読みを返さない）', async () => {
    clear(); key('F8'); await flush(); undo();
    clear(); // 元の伝票をもう一度クリア（この伝票はもう読みを持たない）
    await vi.advanceTimersByTimeAsync(9000);
    expect(discards()).toHaveLength(1); // 取り直す前に返した 1 回だけ
    expect(lastTabs().takeSeqs).toEqual([7]);
  });
  it('返却が 8 秒を過ぎてから失敗しても、その読みを忘れない（面板へ預け続け、次の F8 で返して取り直せる）', async () => {
    let fail!: (e: Error) => void;
    slowDiscard = new Promise((_, no) => { fail = no; });
    clear(); key('F8'); await flush();
    await vi.advanceTimersByTimeAsync(8100);
    expect(discards()).toHaveLength(1);
    fail(new TypeError('Failed to fetch')); await flush();
    expect(takesN()).toHaveLength(1);
    expect(lastTabs().takeSeqs).toEqual([7]);
    expect($('scale').dataset.kind).toBe('ready');
    slowDiscard = undefined;
    key('F8'); await flush();
    expect(discards()).toHaveLength(2);
    expect(takesN()).toHaveLength(2);
    expect(lastTabs().takeSeqs).toEqual([7]);
  });
  it('期限の返却が失敗した読みも、次の F8 で返して取り直せる', async () => {
    offline = true; clear();
    await vi.advanceTimersByTimeAsync(8100);
    expect(lastTabs().takeSeqs).toEqual([7]);
    offline = false;
    key('F8'); await flush();
    expect(discards()).toHaveLength(2);
    expect(takesN()).toHaveLength(2);
    expect(lastTabs().takeSeqs).toEqual([7]);
  });
  const band = async (taken: boolean) => { truck.taken = taken; pushScale(); await flush(); };
  /** 期限の返却が宙に浮いたまま、秤は「取れる」に戻り、同じ読みを 1 行目に取り直したところ */
  const retakeWhileReturning = async () => {
    let fail!: (e: Error) => void;
    slowDiscard = new Promise((_, no) => { fail = no; });
    clear();
    await vi.advanceTimersByTimeAsync(8100);
    slowDiscard = undefined;
    await band(false);
    key('F8'); await flush();
    await band(true);
    return fail;
  };
  it('期限の返却が、取り直した後で失敗しても、使っている読みを「取れる」に戻さない（同じ重さを 2 行に入れない）', async () => {
    const fail = await retakeWhileReturning();
    expect(takesN()).toHaveLength(2);
    fail(new TypeError('Failed to fetch')); await flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(lastTabs().takeSeqs).toEqual([7]);
    expect($('scale').dataset.kind).not.toBe('ready');
    key('F8'); await flush();
    expect(takesN()).toHaveLength(2);
  });
  it('期限の返却が、取り直しの返事を待つ間に失敗しても同じ', async () => {
    let fail!: (e: Error) => void, taken!: (v?: unknown) => void;
    slowDiscard = new Promise((_, no) => { fail = no; });
    clear();
    await vi.advanceTimersByTimeAsync(8100);
    await band(false);
    slowTake = new Promise((ok) => { taken = ok; });
    key('F8'); await flush();
    fail(new TypeError('Failed to fetch')); await flush();
    taken(); await flush();
    await band(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(lastTabs().takeSeqs).toEqual([7]);
    expect($('scale').dataset.kind).not.toBe('ready');
  });
  it('取り直した読みをもう一度クリアして返した後に、古い返却が失敗しても、返し終えた読みを預け直さない', async () => {
    const fail = await retakeWhileReturning();
    clear();
    let done!: (v?: unknown) => void;
    slowDiscard = new Promise((ok) => { done = ok; });
    await vi.advanceTimersByTimeAsync(8100);
    fail(new TypeError('Failed to fetch')); await flush();
    done(); await flush();
    await vi.advanceTimersByTimeAsync(1000);
    expect(lastTabs().takeSeqs).toEqual([]);
  });
  it('断網: クリアも元に戻すも同じ。期限の返却が届かなくても止まらない', async () => {
    offline = true; from({ t: 'status', online: false, pending: '' });
    clear();
    expect($('undo').hidden).toBe(false);
    undo();
    expect(document.querySelector<HTMLInputElement>('#rows input[data-r="0"][data-c="gross"]')!.value.replace(',', '')).toBe('9000');
    clear();
    await vi.advanceTimersByTimeAsync(9000);
    expect($('undo').hidden).toBe(true);
    type('f-customer', 'つぎの客');
    expect(input('f-customer').value).toBe('つぎの客');
    expect($<HTMLButtonElement>('b-clear').disabled).toBe(false);
  });
});

describe('大窓を動かさない（裁定 111）', () => {
  const css = readFileSync(resolve(__dirname, 'dialog.css'), 'utf8');
  const rule = (sel: string) => { const i = css.indexOf(`\n${sel}{`); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)); };
  it('使えない伝票では席を残す・提示と菜单は浮き層で印刷の幕より下', () => {
    expect(rule('.clr.off')).toMatch(/visibility:hidden/);
    for (const s of ['.undo', '.tmenu']) { expect(rule(s)).toMatch(/position:fixed/); expect(rule(s)).toMatch(/z-index:9/); }
  });
  it('釦は伝票番号のすぐ左・Tab では止まらない', () => {
    expect(html).toMatch(/id="b-clear"[^>]*tabindex="-1"[\s\S]*?<\/button>\s*<div class="slipno">/);
  });
});
