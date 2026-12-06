import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

/**
 * 面包屑（2026-09-25 本番の固まり調査）の 3 つの約束を固定する:
 *  ① 記録の失敗で保存・印刷を止めない（何があっても投げない）
 *  ② 環形 200 件（古い物から捨てる）
 *  ③ 1 秒を超える longtask だけを同じ記録へ残す
 *
 * node 環境なので localStorage を自前で置く（`slipEditLogStorage.test.ts` と同じ手口）。
 * setItem / getItem を任意に投げさせられるようにして、①の経路を実際に踏む。
 */
const store = new Map<string, string>();
let setItemThrows = false;
let getItemThrows = false;

(globalThis as unknown as { localStorage: Storage }).localStorage = {
  getItem: (k: string) => {
    if (getItemThrows) throw new Error('storage unavailable');
    return store.has(k) ? store.get(k)! : null;
  },
  setItem: (k: string, v: string) => {
    if (setItemThrows) {
      const e = new Error('The quota has been exceeded.');
      e.name = 'QuotaExceededError';
      throw e;
    }
    store.set(k, String(v));
  },
  removeItem: (k: string) => { store.delete(k); },
  clear: () => { store.clear(); },
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
} as Storage;

const { crumb, readBreadcrumbs, startLongTaskBreadcrumbs, BREADCRUMB_KEY, BREADCRUMB_MAX } =
  await import('./printBreadcrumbs');

beforeEach(() => {
  store.clear();
  setItemThrows = false;
  getItemThrows = false;
});

describe('crumb — 段の名前・時刻・タブ id・伝票 id だけを残す', () => {
  it('壁時計と performance.now の両方と、id だけが入る（個人情報の欄は無い）', () => {
    crumb('save.request.begin', { tabId: 'muf6grhve67zz', slipId: 61254 });
    const [e] = readBreadcrumbs();
    expect(e.s).toBe('save.request.begin');
    expect(typeof e.t).toBe('number');
    expect(typeof e.p).toBe('number');
    expect(e.tab).toBe('muf6grhve67zz');
    expect(e.slip).toBe(61254);
    expect(Object.keys(e).sort()).toEqual(['p', 's', 'slip', 't', 'tab']);
  });

  it('id が無ければ欄ごと省く', () => {
    crumb('exec.start');
    expect(Object.keys(readBreadcrumbs()[0]).sort()).toEqual(['p', 's', 't']);
  });
});

describe('① 記録の失敗で保存を止めない', () => {
  it('setItem が投げても（容量超過）crumb は投げない', () => {
    setItemThrows = true;
    expect(() => crumb('save.start', { tabId: 'x' })).not.toThrow();
  });

  it('getItem が投げても crumb も readBreadcrumbs も投げない', () => {
    getItemThrows = true;
    expect(() => crumb('save.start')).not.toThrow();
    expect(readBreadcrumbs()).toEqual([]);
  });

  it('壊れた記録は捨てて書き直す（固まった後の読み出しを壊さない）', () => {
    store.set(BREADCRUMB_KEY, '{not json');
    crumb('print.start');
    expect(readBreadcrumbs().map((e) => e.s)).toEqual(['print.start']);
  });

  it('呼び出し側の保存処理は、記録が投げる環境でも最後まで進む', async () => {
    setItemThrows = true;
    const steps: string[] = [];
    // SlipForm の performSave と同じ置き方（await の前後で同期に呼ぶ）を模す
    const save = async () => {
      crumb('save.start');
      steps.push('validated');
      crumb('save.request.begin');
      await Promise.resolve();
      steps.push('saved');
      crumb('save.request.end', { slipId: 1 });
      return 'ok';
    };
    await expect(save()).resolves.toBe('ok');
    expect(steps).toEqual(['validated', 'saved']);
  });
});

describe('② 環形 200 件', () => {
  // ⚠️ 期待値は定数から作らない（A 独審 #283）: `BREADCRUMB_MAX` を 2000 に変えても
  //    定数で書いた期待値は一緒に動いて緑のまま —— 約束（200 件）を字面で固定する
  it('上限は 200 件（総指揮の要件）', () => {
    expect(BREADCRUMB_MAX).toBe(200);
  });

  it('205 件書くと 200 件に丸まり、古い 5 件が落ちる', () => {
    for (let i = 1; i <= 205; i++) crumb('save.start', { slipId: i });
    const list = readBreadcrumbs();
    expect(list).toHaveLength(200);
    expect(list[0].slip).toBe(6);
    expect(list[199].slip).toBe(205);
  });
});

describe('③ longtask は 1 秒を超えた物だけ', () => {
  type Callback = (list: { getEntries: () => Array<{ startTime: number; duration: number }> }) => void;
  let captured: Callback | null = null;
  const original = (globalThis as { PerformanceObserver?: unknown }).PerformanceObserver;

  beforeEach(() => {
    captured = null;
    class FakeObserver {
      static supportedEntryTypes = ['longtask'];
      constructor(cb: Callback) { captured = cb; }
      observe() { /* no-op */ }
    }
    (globalThis as { PerformanceObserver?: unknown }).PerformanceObserver = FakeObserver;
  });
  afterEach(() => {
    (globalThis as { PerformanceObserver?: unknown }).PerformanceObserver = original;
    vi.restoreAllMocks();
  });

  it('二度呼んでも観測者は 1 つだけ（同じ longtask を二重に記録しない）', async () => {
    // 🔴 `observing` の旗は module に 1 つ —— 前の it で既に立っているので、新しい module で数える
    vi.resetModules();
    let constructed = 0;
    class CountingObserver {
      static supportedEntryTypes = ['longtask'];
      constructor(cb: Callback) { constructed++; captured = cb; }
      observe() { /* no-op */ }
    }
    (globalThis as { PerformanceObserver?: unknown }).PerformanceObserver = CountingObserver;
    const fresh = await import('./printBreadcrumbs');
    fresh.startLongTaskBreadcrumbs();
    fresh.startLongTaskBreadcrumbs();
    expect(constructed).toBe(1);
  });

  it('500ms は残さず、1500ms は長さつきで残す', () => {
    startLongTaskBreadcrumbs();
    expect(captured).not.toBeNull();
    captured!({ getEntries: () => [{ startTime: 1000, duration: 500 }, { startTime: 2000, duration: 1500 }] });
    const list = readBreadcrumbs();
    expect(list).toHaveLength(1);
    expect(list[0].s).toBe('longtask');
    expect(list[0].dur).toBe(1500);
    expect(list[0].p).toBe(2000);
  });

  it('onLongTask: 1 秒を超えた長さだけを聞き手へ。投げる聞き手が居ても記録と他の聞き手は止まらない・外せば聞かない', async () => {
    vi.resetModules();
    const fresh = await import('./printBreadcrumbs');
    const heard: number[] = [];
    const offBad = fresh.onLongTask(() => { throw new Error('boom'); });
    const off = fresh.onLongTask((ms) => heard.push(ms));
    fresh.startLongTaskBreadcrumbs();
    captured!({ getEntries: () => [{ startTime: 1000, duration: 500 }, { startTime: 2000, duration: 1500 }] });
    expect(heard).toEqual([1500]);
    expect(fresh.readBreadcrumbs().filter((b) => b.s === 'longtask')).toHaveLength(1);
    off(); offBad();
    captured!({ getEntries: () => [{ startTime: 3000, duration: 2000 }] });
    expect(heard).toEqual([1500]);
  });
});
