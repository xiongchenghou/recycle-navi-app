import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const sent: unknown[] = [];
vi.mock('../../api/pcTrace', () => ({
  sendPcTrace: vi.fn(async (b: unknown) => { sent.push(b); }),
  getPcTraceSettings: vi.fn(async () => ({ enabled: true })),
}));
const milestone = vi.fn();
let handle: { milestone: typeof milestone; markFilled?: (...a: unknown[]) => void } | null = null;
const getArgs: Array<string | undefined> = [];
vi.mock('../../hooks/usePcTrace', () => ({ getPcTrace: (k?: string) => { getArgs.push(k); return handle; } }));

import { endUsagePage, resetUsageTraceForTest, traceTakeResult, traceUsage } from './usageTrace';

describe('traceUsage（大王 11-09 使い方の記録）', () => {
  beforeEach(() => { sent.length = 0; getArgs.length = 0; try { localStorage.removeItem('pcTrace.browserId'); } catch { /* なし */ } milestone.mockReset(); handle = null; resetUsageTraceForTest(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('開単頁が出ていれば今のタブの軌跡へ MILESTONE で載せる', () => {
    handle = { milestone };
    traceUsage('SCALE_PRESS', { via: 'F8' });
    expect(milestone).toHaveBeenCalledWith('SCALE_PRESS', { via: 'F8' });
    expect(sent).toHaveLength(0);
  });

  it('開単頁が無い（メニューの大秤履歴）ときは頁の軌跡を 1 本作って 5 秒で送る', async () => {
    traceUsage('SCALE_HISTORY_OPEN', { from: 'menu' }, false);
    traceUsage('SCALE_HISTORY_QUERY', { kinds: ['plate'] }, false);
    expect(sent).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sent).toHaveLength(1);
    const b = sent[0] as { events: Array<{ traceId: string; type: string; target: string; pcTabKey: string }> };
    expect(b.events.map((e) => e.target)).toEqual(['SCALE_HISTORY_OPEN', 'SCALE_HISTORY_QUERY']);
    expect(new Set(b.events.map((e) => e.traceId)).size).toBe(1);
    expect(b.events.every((e) => e.type === 'MILESTONE' && e.pcTabKey === 'page:scale-history')).toBe(true);
  });

  it('全頁の知らせ（BUILD_BANNER_*）は頁の軌跡の札を page:app にする（大秤履歴の札に混ぜない）', async () => {
    traceUsage('BUILD_BANNER_SHOWN', { page: 'cash', unsaved: false }, true, 'page:app');
    traceUsage('SCALE_HISTORY_OPEN', { from: 'menu' }, false);
    await vi.advanceTimersByTimeAsync(5000);
    const b = sent[0] as { events: Array<{ target: string; pcTabKey: string }> };
    expect(b.events.map((e) => [e.target, e.pcTabKey])).toEqual([['BUILD_BANNER_SHOWN', 'page:app'], ['SCALE_HISTORY_OPEN', 'page:scale-history']]);
  });

  it('inSlip=false なら開単頁が出ていても頁の軌跡へ回す。閉じたら次は別の軌跡', async () => {
    handle = { milestone };
    traceUsage('SCALE_HISTORY_OPEN', { from: 'menu' }, false);
    endUsagePage();
    traceUsage('SCALE_HISTORY_OPEN', { from: 'menu' }, false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(milestone).not.toHaveBeenCalled();
    const ids = (sent as Array<{ events: Array<{ traceId: string }> }>).flatMap((b) => b.events.map((e) => e.traceId));
    expect(new Set(ids).size).toBe(2);
  });

  it('軌跡の鍵を渡すとその鍵の軌跡へ（押した後にタブを替えられても元の伝票へ・Codex P2）', () => {
    handle = { milestone };
    traceUsage('SCALE_TAKE', { ok: true }, 'tabA#123');
    traceUsage('SCALE_PRESS', { via: 'F8' });
    expect(getArgs).toEqual(['tabA#123', undefined]);
  });

  const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  it('開単頁を一度も開いていないブラウザでも browserId は UUID で、次からも同じ（後端は UUID 以外を束ごと断る・Codex P2）', async () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } });
    try {
      traceUsage('SCALE_HISTORY_OPEN', { from: 'menu' }, false);
      await vi.advanceTimersByTimeAsync(5000);
      const b = sent[0] as { browserId: string };
      expect(b.browserId).toMatch(UUID);
      expect(store.get('pcTrace.browserId')).toBe(b.browserId);
    } finally { vi.unstubAllGlobals(); }
  });

  it('localStorage が使えないブラウザでも browserId は UUID（頁の間は同じ）', async () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('blocked'); }, removeItem: () => undefined });
    try {
      traceUsage('SCALE_HISTORY_OPEN', { from: 'menu' }, false);
      await vi.advanceTimersByTimeAsync(5000);
      endUsagePage();
      traceUsage('SCALE_HISTORY_OPEN', { from: 'menu' }, false);
      await vi.advanceTimersByTimeAsync(5000);
      const ids = (sent as Array<{ browserId: string }>).map((b) => b.browserId);
      expect(ids).toHaveLength(2);
      expect(ids[0]).toMatch(UUID);
      expect(ids[1]).toBe(ids[0]);
    } finally { vi.unstubAllGlobals(); }
  });

  it('🔴 取り入れの結果は押した時の鍵の軌跡へ（応答の間にタブを替えても今のタブへ載せない・A #1471 M8）', async () => {
    handle = { milestone };
    let done!: (v: number | null) => void;
    const p = new Promise<number | null>((r) => { done = r; });
    const back = traceTakeResult(p, { via: 'F8', source: 'truck', row: 0, col: 1 }, 'tabA#1');
    expect(back).toBe(p);
    expect(getArgs).toEqual([]); // まだ記録しない
    traceUsage('SCALE_PRESS', { via: 'F8' }); // 応答待ちの間に別のタブで押した
    done(42);
    await p; await Promise.resolve();
    // 2 回目の tabA#1 は秤が入れた欄の AUTO 印（同じ鍵の軌跡へ）
    expect(getArgs).toEqual([undefined, 'tabA#1', 'tabA#1']);
    expect(milestone).toHaveBeenLastCalledWith('SCALE_TAKE', { via: 'F8', source: 'truck', row: 0, col: 1, ok: true });
  });

  it('入った取り入れは、その欄に AUTO の印（総重量＝列 1・皮重＝列 2・値は渡さない）。入らなければ印なし', async () => {
    const markFilled = vi.fn();
    handle = { milestone, markFilled };
    await traceTakeResult(Promise.resolve(7), { via: 'F8', source: 'truck', row: 2, col: 1 }, 'k#1');
    await traceTakeResult(Promise.resolve(8), { via: 'F9', source: 'truck', row: 3, col: 2 }, 'k#1');
    await traceTakeResult(Promise.resolve(null), { via: 'F9', source: 'truck', row: 4, col: 2 }, 'k#1');
    await traceTakeResult(Promise.resolve(9), { via: 'x', source: 'truck', row: 5, col: 4 }, 'k#1');
    await Promise.resolve(); await Promise.resolve();
    expect(markFilled.mock.calls).toEqual([['grossWeight', 'AUTO', { row: 2 }], ['emptyWeight', 'AUTO', { row: 3 }]]);
  });

  it('入らなかった（null）・拒否も同じ鍵で ok:false を 1 件ずつ', async () => {
    handle = { milestone };
    await traceTakeResult(Promise.resolve(null), { via: 'F9' }, 'tabB#2');
    await traceTakeResult(Promise.reject(new Error('x')), { via: 'band' }, 'tabB#2').catch(() => undefined);
    await Promise.resolve(); await Promise.resolve();
    expect(getArgs).toEqual(['tabB#2', 'tabB#2']);
    expect(milestone.mock.calls).toEqual([['SCALE_TAKE', { via: 'F9', ok: false }], ['SCALE_TAKE', { via: 'band', ok: false }]]);
  });

  it('🔴 開単の取り入れは押した時に鍵を決め、その鍵を traceTakeResult へ渡す（源の番・A #1471 M8）', () => {
    const src = readFileSync(resolve(__dirname, '../../components/ScaleEntryLayer.tsx'), 'utf8');
    const m = src.match(/const takeTraced = useCallback\(([\s\S]*?)\}, \[/);
    expect(m, 'takeTraced が見つからない').not.toBeNull();
    const body = m![1];
    const keyAt = body.indexOf('const key = traceKeyNow()');
    const takeAt = body.indexOf('take(source');
    expect(keyAt).toBeGreaterThanOrEqual(0);
    expect(takeAt).toBeGreaterThan(keyAt);
    // 直前・揺れの取り方（大秤データ活用 第 1・2 条）は 4 つ目の引数で渡すだけ。鍵の決め方は同じ
    expect(body).toMatch(/traceTakeResult\(take\(source, row, col(?:, recent)?\), \{[^}]*\}, key\)/);
    expect(body).not.toMatch(/\.then\(/);
  });

  it('記録の失敗は投げない', () => {
    handle = { milestone: vi.fn(() => { throw new Error('x'); }) };
    expect(() => traceUsage('SCALE_COPY')).not.toThrow();
  });
});

/**
 * 🔴 打った値・読んだ値を meta に載せない番（車号・伝票番号・重量・検索語）。
 * traceUsage( 〜 ) の引数に出てはいけない識別子を源から探す。
 */
describe('traceUsage の呼び出しに客の値を載せない', () => {
  // [ファイル, traceUsage の呼び出しの最少数]（母数の番: 正規表現が空振りして緑にならないように）
  const files: [string, number][] = [
    ['../../components/ScaleEntryLayer.tsx', 4], ['../../components/scaleHistory/ScaleHistoryView.tsx', 4],
    ['../../components/ProductSelector.tsx', 7], ['../../hooks/useProductSelectorTemplates.ts', 2], // 商品選択 ⑬
  ];
  const banned = /\b(q|debounced|parsed|plateNo|slipNo|value|grossWeight|emptyWeight|text|label|r\.id|reading)\b(?!\s*:)/;
  for (const [f, min] of files) {
    it(f, () => {
      const src = readFileSync(resolve(__dirname, f), 'utf8');
      // traceUsageAt(鍵, '名', …) も同じ呼び出しとして数える（⑬ は押した伝票の鍵を先に渡す）
      const calls = [...src.matchAll(/traceUsage(?:At\([^,()]+(?:\([^()]*\))?,\s*|\()'([A-Z_]+)'([\s\S]*?)\);/g)];
      expect(calls.length).toBeGreaterThanOrEqual(min);
      for (const [, name, args] of calls) {
        // 文字列の中身（'slip' 等の種類名）は除いて識別子だけを見る
        const code = args.replace(/'[^']*'/g, "''").replace(/`[^`]*`/g, '``');
        expect(banned.test(code), `${name}: ${args.trim()}`).toBe(false);
      }
    });
  }
});
