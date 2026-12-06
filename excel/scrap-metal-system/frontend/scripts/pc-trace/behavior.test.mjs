// behavior.mjs（操作の読み方）の守り。データは全部架空（客の名前・車番は入れない）。
import { describe, it, expect } from 'vitest';
import { analyzeDay } from './analyzeDay.mjs';
import { jstToMs, IDLE_GAP_MS, browserLabel } from './behavior.mjs';
import { checkString } from './piiGuard.mjs';
import sample from './fixtures/day-sample.json' with { type: 'json' };

const T0 = jstToMs('2026-10-24T10:00:00');
const s = (sec) => T0 + sec * 1000;
let uid = 0;
const ev = (traceId, sec, eventType, extra = {}) => ({
  id: ++uid, traceId, clientTs: s(sec), eventType, appVersion: 'v1', isTest: false,
  operatorLoginCode: 'opA', browserId: 'b1aaaaaa-0000', pcTabKey: 'tab1', ...extra,
});
const trace = (traceId, events) => ({ traceId, isTest: false, startTs: events[0].clientTs, events });

// W1: 老客の受付と繋がる・印刷まで。plate→name→plate（回头改 1）・保存の前に 100 秒止まる
const W1 = 'w1000000-0000-0000-0000-000000000001';
const w1 = trace(W1, [
  ev(W1, 0, 'TRACE_START', { counterSessionId: 'sess-old' }),
  ev(W1, 2, 'FIELD', { field: 'plateNo', valueSource: 'TYPED' }),
  ev(W1, 5, 'FIELD', { field: 'customerName', valueSource: 'TYPED' }),
  ev(W1, 8, 'FIELD', { field: 'plateNo', valueSource: 'TYPED' }),
  ev(W1, 9, 'FIELD', { field: 'plateNo', valueSource: 'TYPED' }), // 同じ格を続けて直すのは回头改に数えない
  ev(W1, 10, 'MILESTONE', { target: 'CUSTOMER_PICKED' }),
  ev(W1, 12, 'KEY', { meta: { key: 'Enter' } }),
  ev(W1, 14, 'DIALOG_OPEN', { target: 'product-picker' }),
  ev(W1, 20, 'DIALOG_CLOSE', { target: 'product-picker', dwellMs: 6000 }),
  ev(W1, 21, 'MILESTONE', { target: 'PRODUCT_PICKED' }),
  ev(W1, 121, 'MILESTONE', { target: 'SAVED', slipId: 501 }),
  ev(W1, 125, 'MILESTONE', { target: 'PRINT_START', slipId: 501 }),
  ev(W1, 130, 'MILESTONE', { target: 'PRINT_END', slipId: 501 }),
]);
// O1: 印刷後に同じ标签へ戻った単号なしの trace（再印刷を押しただけ）→ W1 の印后に繋ぐ
const O1 = 'o1000000-0000-0000-0000-000000000001';
const o1 = trace(O1, [
  ev(O1, 200, 'TRACE_START'),
  ev(O1, 202, 'CLICK', { target: 'reprint-btn', meta: { interactive: true } }),
  ev(O1, 203, 'MILESTONE', { target: 'PRINT_START' }),
]);
// I1: 标签を開けたまま 3 時間（手が無い）→ 1 単に数えない
const I1 = 'i1000000-0000-0000-0000-000000000001';
const i1 = trace(I1, [
  ev(I1, 300, 'TRACE_START', { pcTabKey: 'tab2' }),
  ev(I1, 330, 'IDLE', { pcTabKey: 'tab2', dwellMs: 30000 }),
  ev(I1, 300 + 3 * 3600, 'PAGE_HIDE', { pcTabKey: 'tab2' }),
]);
// W2: 新客・別の操作員と別の PC・受付は送信まで 90 秒
const W2 = 'w2000000-0000-0000-0000-000000000002';
const w2 = trace(W2, [
  ev(W2, 400, 'TRACE_START', { counterSessionId: 'sess-new', operatorLoginCode: 'opB', browserId: 'b2bbbbbb-0000', pcTabKey: 'tab3' }),
  ev(W2, 402, 'FIELD', { field: 'plateNo', valueSource: 'TYPED', operatorLoginCode: 'opB', browserId: 'b2bbbbbb-0000', pcTabKey: 'tab3' }),
  ev(W2, 410, 'MILESTONE', { target: 'PRINT_END', slipId: 502, operatorLoginCode: 'opB', browserId: 'b2bbbbbb-0000', pcTabKey: 'tab3' }),
]);

const doc = {
  day: '2026-10-24',
  traces: [w1, o1, i1, w2],
  counterSessions: [
    { id: 'sess-old', isTest: false, status: 'COLLECTED', createdAt: '2026-10-23T23:59:00', submittedAt: '2026-10-24T00:01:00',
      hadIdDocBefore: true, scannedThisTime: false, identityOutcome: 'ONE', cancelReason: null },
    { id: 'sess-new', isTest: false, status: 'COLLECTED', createdAt: '2026-10-24T10:05:00', submittedAt: '2026-10-24T10:06:30',
      hadIdDocBefore: false, scannedThisTime: true, identityOutcome: 'NOT_FOUND', cancelReason: null },
    { id: 'sess-test', isTest: true, status: 'CANCELLED', createdAt: '2026-10-24T11:00:00', hadIdDocBefore: true },
  ],
  counterUx: [
    { sessionId: 'sess-old', eventType: 'PAGE_LEAVE', page: 'p03', dwellMs: 4000 },
    { sessionId: 'sess-new', eventType: 'PAGE_LEAVE', page: 'p03', dwellMs: 40000 },
    { sessionId: 'sess-new', eventType: 'CALL_STAFF', page: 'p05' },
    { sessionId: 'sess-test', eventType: 'CALL_STAFF', page: 'p05' },
  ],
  slipPrints: [
    { id: 1, slipId: 501, printType: 'FIRST', result: 'SUCCESS' },
    { id: 2, slipId: 501, printType: 'REPRINT', result: 'FAILED' },
    { id: 3, slipId: 999, printType: 'REPRINT', result: 'SUCCESS' },
  ],
  slipAudits: [
    { id: 10, slipId: 502, action: 'UPDATE' },
    { id: 11, slipId: 502, action: 'PRINT' },
    { id: 12, slipId: 502, action: 'VOID' },
  ],
};

const r = analyzeDay(doc);
const b = r.behavior;

describe('behavior: 1 単に数える trace', () => {
  it('印后孤儿と闲置は traceCount・slowest に入れない', () => {
    expect(r.traceCount).toBe(2);
    expect(r.slowest.map((x) => x.slipId)).toEqual([501, 502]);
    expect(b.idleTraceCount).toBe(1);
    expect(b.postPrint.orphanTracesMerged).toBe(1);
    expect(b.postPrint.orphanActions).toEqual({ CLICK: 1, PRINT_START: 1 });
  });

  it('byVersion も印后孤儿・闲置を数えない（同じ版の 4 trace のうち 2 単）', () => {
    expect(r.byVersion).toEqual([{ appVersion: 'v1', traceCount: 2, medianSecondsPerSlip: 10 }]);
  });

  it('slowest は墙钟ではなく活动時間で並べる（長く放置した単が上に来ない）', () => {
    const A = 'a0000000-0000-0000-0000-00000000000a';
    const Z = 'z0000000-0000-0000-0000-00000000000z';
    const mk = (id, slipId, secs, tab) => trace(id, secs.map((sec, i) => ev(id, sec,
      i === secs.length - 1 ? 'MILESTONE' : 'FIELD',
      i === secs.length - 1 ? { target: 'PRINT_END', slipId, pcTabKey: tab } : { field: 'plateNo', valueSource: 'TYPED', pcTabKey: tab })));
    // A: 墙钟 600 秒・ほぼ放置（活动 0+30+...）＝ 32 秒 / Z: 墙钟 80 秒・ずっと手が動く（10 秒おき）＝ 80 秒
    const ta = mk(A, 701, [0, 1, 2, 600], 'tA');
    const tz = mk(Z, 702, [0, 10, 20, 30, 40, 50, 60, 70, 80], 'tZ');
    const out = analyzeDay({ day: '2026-10-24', traces: [ta, tz] });
    expect(out.slowest.map((x) => x.slipId)).toEqual([702, 701]);
    expect(out.slowest.map((x) => x.seconds)).toEqual([80, 600]);
  });

  it('空闲は 30 秒で頭打ち: W1 は 130 秒のうち 100 秒の停顿を 30 秒に → 60 秒', () => {
    expect(IDLE_GAP_MS).toBe(30_000);
    const w = r.slowest.find((x) => x.slipId === 501);
    expect(w.seconds).toBe(130);
    expect(w.activeSeconds).toBe(60);
    expect(r.medianActiveSecondsPerSlip).toBe(10); // W2=10 秒・W1=60 秒（最近秩法の小さい側）
  });
});

describe('behavior: 操作の読み方', () => {
  it('停顿は止まった区間で数える（品目→保存の間）', () => {
    expect(b.pauses).toEqual([{ segment: 'PRODUCT_PICKED→SAVED', count: 1, traceCount: 1, medianMs: 100000, sampleSlipIds: [501] }]);
  });

  it('栏位顺序と回头改', () => {
    expect(b.fieldOrders).toEqual([
      { pattern: 'plateNo', count: 1, sampleSlipIds: [502] },
      { pattern: 'plateNo→customerName', count: 1, sampleSlipIds: [501] },
    ]);
    expect(b.backtracks).toEqual([{ field: 'plateNo', count: 1, traceCount: 1, sampleSlipIds: [501] }]);
  });

  it('操作員・PC・新客老客で分けた中央値', () => {
    expect(b.byOperator.map((x) => [x.key, x.medianActiveSecondsPerSlip])).toEqual([['opA', 60], ['opB', 10]]);
    expect(b.byBrowser.map((x) => x.key)).toEqual(['pc-bhaaaaaa', 'pc-bibbbbbb']);
    expect(b.byCustomerKind.map((x) => x.key).sort()).toEqual(['new', 'old']);
  });

  it('KEY・DIALOG・IDLE の数（闲置 trace の IDLE は数えない）', () => {
    expect(b.interactions.KEY).toEqual({ count: 1, traceCount: 1 });
    expect(b.interactions.IDLE).toEqual({ count: 0, traceCount: 0 });
    expect(b.keys).toEqual([{ key: 'Enter', count: 1 }]);
    expect(b.dialogs).toEqual([{ target: 'product-picker', count: 1, medianMs: 6000 }]);
  });
});

describe('behavior: PC の見分け札', () => {
  it('数字始まり・数字の多い UUID でも別々の PC は別の札（safeIdent で潰さない）', () => {
    expect(browserLabel('12345678-aaaa-4bbb-8ccc-000000000000')).toBe('pc-hijklmno');
    expect(browserLabel('98765432-aaaa-4bbb-8ccc-000000000000')).toBe('pc-ponmlkji');
    expect(browserLabel('')).toBe('unknown');
    expect(browserLabel(null)).toBe('unknown');
    expect(browserLabel('山田 太郎')).toBe('(text)');
    const P = 'p0000000-0000-0000-0000-000000000001';
    const Q = 'q0000000-0000-0000-0000-000000000002';
    const one = (id, slipId, browserId, tab) => trace(id, [
      ev(id, 0, 'TRACE_START', { browserId, pcTabKey: tab }),
      ev(id, 5, 'MILESTONE', { target: 'PRINT_END', slipId, browserId, pcTabKey: tab }),
    ]);
    const out = analyzeDay({ day: '2026-10-24', traces: [
      one(P, 801, '12345678-aaaa-4bbb-8ccc-000000000000', 'tP'),
      one(Q, 802, '98765432-aaaa-4bbb-8ccc-000000000000', 'tQ'),
    ] });
    expect(out.behavior.byBrowser.map((x) => x.key)).toEqual(['pc-hijklmno', 'pc-ponmlkji']);
    for (const x of out.behavior.byBrowser) checkString(x.key, 'byBrowser');
  });
});

describe('behavior: 平板と印后', () => {
  it('受付は新客／老客で数え、テスト受付は除く', () => {
    expect(b.tabletSessions.count).toBe(2);
    expect(b.tabletSessions.byKind).toEqual({ old: 1, new: 1 });
    expect(b.tabletSessions.identityOutcome).toEqual({ ONE: 1, NOT_FOUND: 1 });
    expect(b.tablet.pages).toEqual([{ page: 'p03', old: { medianMs: 4000, n: 1 }, new: { medianMs: 40000, n: 1 } }]);
    expect(b.tablet.trouble).toEqual([{ page: 'p05', eventType: 'CALL_STAFF', count: 1, byKind: { new: 1 } }]);
  });

  it('一人一本: 平板の時間と、受付開始から印刷完了まで（跨午夜の受付も JST で読む）', () => {
    expect(b.customerJourney.new).toEqual({ n: 1, tabletMedianSec: 90, pcActiveMedianSec: 10, totalMedianSec: 110 }); // 受付 10:05:00 → 印刷完了 10:06:50
    expect(b.customerJourney.old.tabletMedianSec).toBe(120);
    expect(b.customerJourney.old.totalMedianSec).toBe(60 + 10 * 3600 + 130);
  });

  it('再印刷・失敗・印刷後の作廃を伝票へ繋ぐ（当日の単だけ・印刷前の UPDATE は数えない）', () => {
    expect(b.postPrint).toMatchObject({
      reprintCount: 1, reprintSlipCount: 1, reprintSampleSlipIds: [501],
      failedPrintCount: 1, voidedAfterPrintSlipCount: 1, voidedAfterPrintSampleSlipIds: [502],
      editedAfterPrintSlipCount: 0,
    });
  });

  it('提交される behavior の文字列は全部 piiGuard を通る（架空の 1 日分・既存の見本日）', () => {
    const strings = [];
    const walk = (v) => {
      if (typeof v === 'string') strings.push(v);
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { strings.push(k); walk(x); }
    };
    walk(analyzeDay(doc).behavior);
    walk(analyzeDay(sample).behavior);
    expect(strings.length).toBeGreaterThan(30); // 空振りで緑にならない母数
    for (const v of strings) checkString(v, 'behavior');
  });

  it('出力に名前らしい物を出さない（safeIdent を通す）', () => {
    const d2 = JSON.parse(JSON.stringify(doc));
    d2.traces[0].events[1].field = '山田 太郎';
    d2.counterSessions[0].cancelReason = '090-1234-5678';
    const out = JSON.stringify(analyzeDay(d2).behavior);
    expect(out).not.toContain('山田');
    expect(out).not.toContain('090');
  });
});
