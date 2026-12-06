// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fieldCss from './field.css?raw';
import {
  FIELD_BUILD_IDLE_MS, FIELD_BUILD_TRIED_KEY, FIELD_BUSY_SELECTOR, countingDraftRows, fieldScreenBusy, shouldSwapFieldBuild, useFieldBuildSwap,
  type FieldBuildSwapInput,
} from './fieldBuildSwap';
import { localFieldDraftRows } from './fieldDraftRows';
import type { FieldRow } from './fieldModel';

const OLD = 'index-DcOy6j29.js';
const NEW = 'index-D9ypUb_n.js';
const T0 = Date.parse('2026-11-13T01:00:00Z');

const idle = (o: Partial<FieldBuildSwapInput> = {}): FieldBuildSwapInput => ({
  running: OLD, latest: NEW, now: T0 + FIELD_BUILD_IDLE_MS, lastInputAt: T0, overlayOpen: false, editing: false, draftRows: 0, triedLatest: null, ...o,
});

describe('🔴 外場の新版入れ替え：誰も触っていない間だけ（11-13 DT3 が 9 便取り残された）', () => {
  it('新版が在り・3 分触っておらず・何も開いていなければ入れ替える', () => {
    expect(shouldSwapFieldBuild(idle())).toBe(true);
  });
  it('同じ版・入口が判らない・取れないなら入れ替えない', () => {
    expect(shouldSwapFieldBuild(idle({ latest: OLD }))).toBe(false);
    expect(shouldSwapFieldBuild(idle({ running: null }))).toBe(false);
    expect(shouldSwapFieldBuild(idle({ latest: null }))).toBe(false);
  });
  it('🔴 品名待ちの重量行が在る間は入れ替えない（裁定 122・車は秤を降りている）', () => {
    expect(shouldSwapFieldBuild(idle({ draftRows: 1 }))).toBe(false);
  });
  it('🔴 鍵盤・層が開いている・字の欄に焦点がある間は入れ替えない', () => {
    expect(shouldSwapFieldBuild(idle({ overlayOpen: true }))).toBe(false);
    expect(shouldSwapFieldBuild(idle({ editing: true }))).toBe(false);
  });
  it('🔴 品名待ちの行を数えられない（端末に覚える所が無い）なら入れ替えない', () => {
    expect(shouldSwapFieldBuild(idle({ draftRows: null }))).toBe(false);
  });
  it('最後に触ってから 3 分経つまでは入れ替えない', () => {
    expect(shouldSwapFieldBuild(idle({ now: T0 + FIELD_BUILD_IDLE_MS - 1 }))).toBe(false);
  });
  it('試した新版ではもう試さない（読み込み直しても古いまま＝輪にしない）・もっと新しい版ならまた試す', () => {
    expect(shouldSwapFieldBuild(idle({ triedLatest: NEW }))).toBe(false);
    expect(shouldSwapFieldBuild(idle({ triedLatest: 'index-older.js' }))).toBe(true);
  });
});

describe('画面が「触っている最中」か（DOM）', () => {
  afterEach(() => { document.body.innerHTML = ''; });
  it.each([
    ['車番の鍵盤', '<div class="fm-kp"></div>'],
    ['重量鍵盤', '<div class="fm-wpad"></div>'],
    ['重量の格に焦点', '<div class="fm-app kpo"></div>'],
    ['層', '<div class="fm-mask"></div>'],
    ['幕', '<div class="fm-scrim"></div>'],
    ['履歴の面', '<div class="fm-hpanel"></div>'],
    ['⋯ 菜単', '<div class="fm-dropscrim"></div><div class="fm-drop"></div>'],
    ['確認框', '<div role="dialog"></div>'],
  ])('%s が開いていれば overlayOpen', (_n, html) => {
    document.body.innerHTML = `<div class="fm-app">${html}</div>`;
    expect(fieldScreenBusy(document).overlayOpen).toBe(true);
  });
  it('主画面だけなら何も開いていない', () => {
    document.body.innerHTML = '<div class="fm-app"><div class="fm-tabs"></div><button>＋ 新しい車</button></div>';
    expect(fieldScreenBusy(document)).toEqual({ overlayOpen: false, editing: false });
  });
  it('字の欄に焦点があれば editing', () => {
    document.body.innerHTML = '<div class="fm-app"><input data-testid="x" /></div>';
    (document.querySelector('input') as HTMLInputElement).focus();
    expect(fieldScreenBusy(document).editing).toBe(true);
  });
  it.each([
    ['複数行の欄', '<textarea></textarea>'],
    ['選択の欄', '<select><option>a</option></select>'],
  ])('%s に焦点があっても editing', (_n, html) => {
    document.body.innerHTML = `<div class="fm-app">${html}</div>`;
    (document.querySelector('textarea, select') as HTMLElement).focus();
    expect(fieldScreenBusy(document).editing).toBe(true);
  });
  it('contentEditable の欄に焦点があっても editing（jsdom は isContentEditable を持たないので偽の文書で）', () => {
    const doc = { querySelector: () => null, activeElement: { tagName: 'DIV', isContentEditable: true } } as unknown as Document;
    expect(fieldScreenBusy(doc)).toEqual({ overlayOpen: false, editing: true });
  });
  it('🔴 守卫：画面全体を覆う層（css の inset:0）は全部 FIELD_BUSY_SELECTOR に入っている（層を足したら入れ替えの門にも足す）', () => {
    const covers = [...fieldCss.matchAll(/(?:^|[\n}])[ \t]*\.(fm-[a-z-]+)\{position:(?:absolute|fixed);inset:0/g)].map((m) => m[1]);
    expect(covers.length).toBeGreaterThanOrEqual(3);   // fm-mask・fm-dropscrim・fm-scrim（数え方が壊れたら赤）
    for (const c of covers) expect(FIELD_BUSY_SELECTOR.split(',')).toContain(`.${c}`);
  });
});

describe('🔴 品名待ちの行は画面が渡した中身で数える（#1635 Codex P2：localStorage が満杯でも 0 と数えない）', () => {
  const row = (o: Partial<FieldRow> = {}): FieldRow => ({
    key: 'r1', readingId: null, lineId: null, productId: null, productName: '', gross: '1230', tare: '', dustRate: '0', deduction: '0', ...o,
  });
  const T = Date.parse('2026-11-13T03:00:00Z');
  it('🔴 端末に書けなくても（容量切れ）、画面が渡した品名待ちの重量行を数える', () => {
    const full = { getItem: () => null, setItem: () => { throw new DOMException('full', 'QuotaExceededError'); }, removeItem: () => {} };
    const d = countingDraftRows(localFieldDraftRows(full));
    d.save({ tabA: [row()], tabB: [row({ key: 'r2' }), row({ key: 'r3', readingId: 'rd-1' })] }, T);
    expect(d.load(T)).toEqual({});        // 端末からは読めない
    // load が 0 に戻しても、画面はまだ行を持っている —— 次の save で必ず数え直される
    d.save({ tabA: [row()], tabB: [row({ key: 'r2' })] }, T);
    expect(d.pending()).toBe(2);          // 後端に在る行（readingId あり）は数えない
  });
  it('画面が行を空にしたら 0', () => {
    const m = new Map<string, string>();
    const d = countingDraftRows(localFieldDraftRows({ getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) }));
    d.save({ tabA: [row()] }, T);
    expect(d.pending()).toBe(1);
    d.save({}, T);
    expect(d.pending()).toBe(0);
  });
  it('読み込み直した直後は端末に残っていた行を数える', () => {
    const m = new Map<string, string>();
    const st = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
    localFieldDraftRows(st).save({ tabA: [row()] }, T);
    const d = countingDraftRows(localFieldDraftRows(st));
    expect(d.pending()).toBe(0);
    d.load(T);
    expect(d.pending()).toBe(1);
  });
});

describe('useFieldBuildSwap（刻みで見に行き、空いていれば読み込み直す）', () => {
  let clock = T0;
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
  beforeEach(() => {
    vi.useFakeTimers();
    clock = T0;
    store.clear();
    document.head.innerHTML = `<script type="module" src="/assets/${OLD}"></script>`;
    document.body.innerHTML = '<div class="fm-app"></div>';
  });
  afterEach(() => { vi.useRealTimers(); document.head.innerHTML = ''; document.body.innerHTML = ''; });

  const run = (draftRows: () => number | null = () => 0, latest = NEW) => {
    const reload = vi.fn();
    renderHook(() => useFieldBuildSwap({ draftRows, fetchLatest: async () => latest, reload, now: () => clock, storage, lookMs: 60_000 }));
    return reload;
  };
  const tick = async (ms: number) => { clock += ms; await act(async () => { await vi.advanceTimersByTimeAsync(ms); }); };

  it('誰も触らずに 3 分 → 新版へ読み込み直す（試した名前を残す）', async () => {
    const reload = run();
    await tick(120_000);
    expect(reload).not.toHaveBeenCalled();
    await tick(60_000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(store.get(FIELD_BUILD_TRIED_KEY)).toBe(NEW);
  });
  it('🔴 触るたびに 3 分を数え直す', async () => {
    const reload = run();
    await tick(120_000);
    window.dispatchEvent(new Event('pointerdown'));
    await tick(120_000);
    expect(reload).not.toHaveBeenCalled();
    await tick(60_000);
    expect(reload).toHaveBeenCalledTimes(1);
  });
  it('🔴 鍵盤が開いたままなら何分経っても読み込み直さない', async () => {
    document.body.innerHTML = '<div class="fm-app kpo"><div class="fm-wpad"></div></div>';
    const reload = run();
    await tick(600_000);
    expect(reload).not.toHaveBeenCalled();
  });
  it('🔴 品名待ちの重量行が在る間は読み込み直さない', async () => {
    const reload = run(() => 2);
    await tick(600_000);
    expect(reload).not.toHaveBeenCalled();
  });
  it('🔴 品名待ちの行を数えられない端末では読み込み直さない', async () => {
    const reload = run(() => null);
    await tick(600_000);
    expect(reload).not.toHaveBeenCalled();
  });
  it('同じ版なら読み込み直さない', async () => {
    const reload = run(() => 0, OLD);
    await tick(600_000);
    expect(reload).not.toHaveBeenCalled();
  });
  it('前に試した新版では読み込み直さない（読み込み直しても古いまま＝輪にしない）', async () => {
    store.set(FIELD_BUILD_TRIED_KEY, NEW);
    const reload = run();
    await tick(600_000);
    expect(reload).not.toHaveBeenCalled();
  });
  it('🔴 試した名前を残せない端末（書くと例外・覚える所が無い）では読み込み直さない（輪にしない）', async () => {
    const throwing = { getItem: () => null, setItem: () => { throw new Error('QuotaExceededError'); } };
    const reload = vi.fn();
    renderHook(() => useFieldBuildSwap({ draftRows: () => 0, fetchLatest: async () => NEW, reload, now: () => clock, storage: throwing, lookMs: 60_000 }));
    const reloadNull = vi.fn();
    renderHook(() => useFieldBuildSwap({ draftRows: () => 0, fetchLatest: async () => NEW, reload: reloadNull, now: () => clock, storage: null, lookMs: 60_000 }));
    await tick(600_000);
    expect(reload).not.toHaveBeenCalled();
    expect(reloadNull).not.toHaveBeenCalled();
  });
  it('頁を離れた後に届いた版では読み込み直さない', async () => {
    let resolve: (v: string) => void = () => {};
    const fetchLatest = vi.fn(() => new Promise<string>((r) => { resolve = r; }));
    const reload = vi.fn();
    const h = renderHook(() => useFieldBuildSwap({ draftRows: () => 0, fetchLatest, reload, now: () => clock, storage, lookMs: 60_000 }));
    await tick(180_000);
    expect(fetchLatest).toHaveBeenCalled();
    h.unmount();
    await act(async () => { resolve(NEW); await Promise.resolve(); });
    expect(reload).not.toHaveBeenCalled();
  });
  it('開発サーバー（入口が判らない）では見に行かない', async () => {
    document.head.innerHTML = '';
    const fetchLatest = vi.fn(async () => NEW);
    const reload = vi.fn();
    renderHook(() => useFieldBuildSwap({ draftRows: () => 0, fetchLatest, reload, now: () => clock, storage, lookMs: 60_000 }));
    await tick(600_000);
    expect(fetchLatest).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });
});
