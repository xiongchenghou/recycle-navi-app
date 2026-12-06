import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AxiosAdapter, InternalAxiosRequestConfig } from 'axios';
import client from './client';
import { DEFAULT_API_TIMEOUT_MS, LONG_API_TIMEOUT_MS, UPLOAD_API_TIMEOUT_MS } from './apiTimeouts';
import { COUNTER_POLL_TIMEOUT_MS } from './counterAgent';
import { fieldSharedWorkApi } from './fieldSharedWork';
import { scaleApi } from './scale';
import { yardArrivalApi } from './yardArrivals';
import { cashDailyApi } from './cashDaily';
import { cashApi } from './cashManagement';
import { legalLedgerApi } from './legalLedger';
import { priceCenterApi } from './priceCenter';
import { customerApi } from './customers';
import { salesInspectionApi } from './salesRecords';
import { slipApi } from './slips';
import { taxReportApi } from './taxReports';
import { productApi } from './products';
import { PRINT_PDF_TIMEOUT_MS } from '../utils/printPdf';

/**
 * axios の待ちの上限（大王 2026-11-13・5.3 方案）。
 *
 * <p>🔴 既定が無期限だと、応答が来ない（網が半分切れた）日に押した釦が灰色のまま戻らない。
 * 既定 30 秒で切れれば、各画面の catch/finally が既にある出口（toast・強制印刷）を出す。</p>
 *
 * <p>🔴 長ポーリング（後端が 25 秒抱える）は<b>自分で 35 秒を渡す</b>。渡し忘れると既定の 30 秒で
 * 後端より先に切れかねない —— 下の守衛がそれを止める。</p>
 */

let captured: InternalAxiosRequestConfig[] = [];
const capture: AxiosAdapter = async (config) => {
  captured.push(config);
  return { data: { token: 't' }, status: 200, statusText: 'OK', headers: {}, config };
};
const original = client.defaults.adapter;
function useCapture() {
  captured = [];
  client.defaults.adapter = capture;
}
beforeEach(() => {
  const mem = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v); },
    removeItem: (k: string) => { mem.delete(k); },
    clear: () => mem.clear(),
  });
});
afterEach(() => {
  client.defaults.adapter = original;
  vi.unstubAllGlobals();
});

describe('既定の上限', () => {
  it('🔴 client の既定は 30 秒（無期限 0 ではない）', () => {
    expect(DEFAULT_API_TIMEOUT_MS).toBe(30_000);
    expect(client.defaults.timeout).toBe(DEFAULT_API_TIMEOUT_MS);
  });

  it('何も渡さない要求は既定の 30 秒・個別に渡した値はそちらが勝つ', async () => {
    useCapture();
    await client.get('/anything');
    await client.get('/anything', { timeout: 45_000 });
    expect(captured.map((c) => c.timeout)).toEqual([30_000, 45_000]);
  });

  it('段は 既定 < 長い操作 < 上送 の順（長い操作は nginx の 60 秒に揃える）', () => {
    expect(LONG_API_TIMEOUT_MS).toBe(60_000);
    expect(UPLOAD_API_TIMEOUT_MS).toBe(120_000);
  });
});

describe('🔴 営業の長ポーリングは既定の 30 秒に巻き込まれない（35 秒以上を自分で持つ）', () => {
  const signal = new AbortController().signal;
  const CASES: [string, () => Promise<unknown>][] = [
    ['/shared-work/wait', () => fieldSharedWorkApi.wait(null, signal)],
    ['/scale/wait', () => scaleApi.wait(null, signal)],
    ['/yard/arrivals/wait', () => yardArrivalApi.wait(null, signal)],
  ];
  for (const [path, call] of CASES) {
    it(path, async () => {
      useCapture();
      await call();
      expect(captured).toHaveLength(1);
      expect(captured[0].url).toBe(path);
      expect(captured[0].timeout).toBeGreaterThanOrEqual(35_000);
    });
  }

  it('iPad の通路（counter-agent/poll・受付の跟随）は別の実例で 35 秒', () => {
    expect(COUNTER_POLL_TIMEOUT_MS).toBeGreaterThanOrEqual(35_000);
  });
});

describe('🔴 守衛: src/api の長ポーリング（/wait・/poll・/live/next）は timeout を必ず書く', () => {
  const sources = import.meta.glob(['./*.ts', '!./*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
  // client / agent / counterAgentClient の get/post で、路径が /wait・/poll・/live/next で終わる呼び出し。
  // 引数の範囲は「呼び出しの開き括弧から、括弧の深さが 0 に戻るまで」（次の呼び出しの timeout を拾って素通りしないため）
  const HEAD = /\b(client|agent|counterAgentClient)\.(?:get|post)(?:<[^>]*>)?\(\s*(['`])([^'`]*?\/(?:wait|poll|live\/next))\2/g;
  const argsOf = (src: string, open: number): string => {
    let depth = 0;
    for (let i = open; i < src.length; i++) {
      if (src[i] === '(') depth++;
      else if (src[i] === ')' && --depth === 0) return src.slice(open, i + 1);
    }
    return src.slice(open);
  };
  const found: { file: string; via: string; path: string; rest: string }[] = [];
  for (const [f, src] of Object.entries(sources)) {
    for (const m of src.matchAll(HEAD)) {
      const open = (m.index ?? 0) + m[0].indexOf('(');
      found.push({ file: f.replace('./', ''), via: m[1], path: m[3], rest: argsOf(src, open) });
    }
  }

  it('検索が効いている（api の源を 50 本以上読み、既知の 4 本が当たる）', () => {
    expect(Object.keys(sources).length).toBeGreaterThanOrEqual(50);
    const paths = found.map((x) => x.path);
    for (const p of ['/shared-work/wait', '/scale/wait', '/yard/arrivals/wait', '/counter-agent/poll']) expect(paths).toContain(p);
  });

  // 名前は /wait でも長ポーリングではない（すぐ返る普通の書き込み）。ここに足すときは理由を書く
  const NOT_LONG_POLL: Record<string, string> = {
    '/slip-drafts/wait': '「⏸ 第 N 回待ち」の印を付ける保存（V179）。後端は抱えない',
  };

  it('除外の一覧は実在する呼び出しだけ（消えた行を残して素通りさせない）', () => {
    const paths = found.map((x) => x.path);
    for (const p of Object.keys(NOT_LONG_POLL)) expect(paths).toContain(p);
  });

  it('当たった全部が timeout を書いている（iPad の実例 agent/counterAgentClient は実例の既定 35 秒で可）', () => {
    const missing = found.filter((x) => x.via === 'client' && !(x.path in NOT_LONG_POLL) && !/\btimeout\b/.test(x.rest));
    expect(found.filter((x) => x.via === 'client').length).toBeGreaterThanOrEqual(3);
    expect(missing.map((x) => `${x.file} ${x.path}`)).toEqual([]);
  });
});

describe('重い読み取り・書き出しは 60 秒、上送は 120 秒', () => {
  const CASES: [string, () => Promise<unknown>, number][] = [
    ['現金 1 日の状態 /cash/summary（日結）', () => cashDailyApi.getDaySummary('2026-11-13'), LONG_API_TIMEOUT_MS],
    ['現金 /cash/summary（区間）', () => cashApi.getDailySummary('2026-11-13'), LONG_API_TIMEOUT_MS],
    ['出納帳 /cash/ledger', () => cashApi.getLedgerEntries('2026-11-13'), LONG_API_TIMEOUT_MS],
    ['出納帳の束 /cash/ledger-bundles', () => cashApi.getLedgerBundles('2026-11-13'), LONG_API_TIMEOUT_MS],
    ['法定台帳 xlsx', () => legalLedgerApi.exportXlsx({}), LONG_API_TIMEOUT_MS],
    ['価格表 xlsx の取込（上送）', () => priceCenterApi.previewProductImportXlsx(new File(['x'], 'a.xlsx')), UPLOAD_API_TIMEOUT_MS],
    ['顧客写真（上送）', () => customerApi.updatePhoto(1, 'data:image/png;base64,AA=='), UPLOAD_API_TIMEOUT_MS],
    // 原本の差し替えは retire に新しい原本を載せて送る（5 MiB まで）—— 初回の追加と同じ上限（Codex #1656）
    ['売鉄原本の差し替え（上送）', () => salesInspectionApi.retireOriginal(1, { reason: 'x', replacement: { fileName: 'a.pdf', contentType: 'application/pdf', dataBase64: 'AA==' } as never }), UPLOAD_API_TIMEOUT_MS],
    ['売鉄原本の取り下げだけ（上送なし）', () => salesInspectionApi.retireOriginal(1, { reason: 'x' }), DEFAULT_API_TIMEOUT_MS],
    // 後端で多くの行を数え・書き換える長い処理（A 審 #1656 の非阻 2）
    ['税理士 預検 preflight', () => taxReportApi.runPreflight(2026, 10), LONG_API_TIMEOUT_MS],
    ['税理士 指定版レビュー', () => taxReportApi.getReview(2026, 10, 1), LONG_API_TIMEOUT_MS],
    ['税理士 レビューの業務行', () => taxReportApi.getReviewFileRows(2026, 10, 'purchase' as never, 1), LONG_API_TIMEOUT_MS],
    ['法定台帳 backfill', () => legalLedgerApi.backfill(), LONG_API_TIMEOUT_MS],
    ['顧客 一括取込 import', () => customerApi.bulkImport([]), LONG_API_TIMEOUT_MS],
    ['顧客統合 プレビュー', () => customerApi.mergePreview(1, 2), LONG_API_TIMEOUT_MS],
    ['顧客統合 実行', () => customerApi.merge(1, { sourceId: 2 } as never), LONG_API_TIMEOUT_MS],
    ['価格 batch-price', () => productApi.batchUpdatePrices({} as never), LONG_API_TIMEOUT_MS],
    ['価格表 まとめて保存', () => productApi.savePriceGrid([]), LONG_API_TIMEOUT_MS],
    ['伝票写真（上送）', () => slipApi.addPhoto(1, { mime: 'image/jpeg', imageBase64: 'AA==', thumbMime: 'image/jpeg', thumbBase64: 'AA==' }), UPLOAD_API_TIMEOUT_MS],
    // 変異検査 11-18: 束の PDF は取り口が 45 秒を渡す（#1621）。源の文字列の守衛は、api 側で後から上書きしても緑だった
    ['束の印刷 PDF（取り口が渡す 45 秒が実際の要求に乗る）', () => slipApi.printPdfGroup(1, false, PRINT_PDF_TIMEOUT_MS), PRINT_PDF_TIMEOUT_MS],
  ];
  for (const [name, call, ms] of CASES) {
    it(name, async () => {
      useCapture();
      await call();
      expect(captured[0].timeout).toBe(ms);
    });
  }
});
