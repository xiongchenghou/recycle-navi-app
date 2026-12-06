import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { analyzeDay, safeIdent, EXPECTED_DEAD_CLICK_TARGETS } from './analyzeDay.mjs';

const fixture = JSON.parse(readFileSync(new URL('./fixtures/day-sample.json', import.meta.url), 'utf8'));
const clone = (o) => JSON.parse(JSON.stringify(o));

describe('analyzeDay', () => {
  const r = analyzeDay(fixture);

  it('trace 数: テスト trace（旗が trace 側／1 行だけ isTest）は数から外し testTraceCount へ', () => {
    // fixture 手数: T1,T2,T5 = 3 / T3（trace 旗）,T4（1 行だけ isTest）= 2
    expect(r.day).toBe('2026-10-22');
    expect(r.traceCount).toBe(3);
    expect(r.testTraceCount).toBe(2);
  });

  it('テスト trace の数字はどの統計にも入らない', () => {
    expect(r.printedCount).toBe(2);
    expect(JSON.stringify(r)).not.toContain('test-dead');
    expect(r.slowest.map((s) => s.slipId)).toEqual([1002, 1001, 1003]);
  });

  it('跨午夜の trace は max(clientTs)-min(clientTs) で 300 秒・平均は 195 秒', () => {
    // activeSeconds: 間隔 20+180+80+20 秒のうち 30 秒超を 30 秒に頭打ち → 20+30+30+20 = 100
    expect(r.slowest[0]).toEqual({ traceId: 'aaaaaaaa-0002-0000-0000-000000000002', slipId: 1002, seconds: 300, activeSeconds: 100 });
    expect(r.avgSecondsPerSlip).toBe(195);
    expect(r.medianSecondsPerSlip).toBe(90); // 最近秩法: n=2 の p50 は小さい側
  });

  it('步骤は隣り合う MILESTONE の間（欠けた段は飛ばす）', () => {
    const by = Object.fromEntries(r.steps.map((s) => [s.name, s]));
    expect(by['TRACE_START→CUSTOMER_PICKED']).toEqual({ name: 'TRACE_START→CUSTOMER_PICKED', medianMs: 10000, p90Ms: 20000, n: 2 });
    expect(by['CUSTOMER_PICKED→PRODUCT_PICKED'].medianMs).toBe(50000);
    expect(by['CUSTOMER_PICKED→SAVED'].medianMs).toBe(180000); // T2 は PRODUCT_PICKED が無い
    expect(by['SAVED→PRINT_START'].n).toBe(2);
    expect(by['PRINT_START→PRINT_END'].p90Ms).toBe(20000);
  });

  it('死点击・怒点・検証ブロック・慢接口・エラー・布局', () => {
    expect(r.deadClicks).toEqual([
      { target: '(text)', count: 2, sampleSlipIds: [1001] },
      { target: 'label-x', count: 2, sampleSlipIds: [1001, 1003] },
    ]);
    expect(r.rageClicks).toEqual([
      { target: 'plate-btn', count: 2, sampleSlipIds: [1001] },
      { target: '(text)', count: 1, sampleSlipIds: [1001] },
    ]);
    expect(r.validationBlocks).toEqual([{ target: 'save-guard', field: 'phone', count: 1, sampleSlipIds: [1001] }]);
    expect(r.slowApis).toEqual([{ path: '/api/slips/:id', method: 'GET', count: 1, p90Ms: 2500 }]);
    expect(r.errors).toEqual([{ message: 'TypeError: x is undefined', count: 1 }]);
    expect(r.layoutClipped).toEqual([{ block: 'summary', roundCount: 2 }, { block: 'footer', roundCount: 1 }]);
  });

  it('死点击は押した位置を 3×3 の区（TL…BR）で数える・位置の無い旧記録は zones を持たない（UX-001 観察）', () => {
    expect(r.deadClicks.every((d) => !('zones' in d))).toBe(true);
    const doc = clone(fixture);
    const t = doc.traces[0];
    const base = t.events[t.events.length - 1];
    const click = (uid, meta) => ({ ...base, id: 99100 + t.events.length, eventUid: uid, eventType: 'CLICK', target: 'pay-label', field: null, meta });
    t.events.push(click('z1', { interactive: false, rx: 10, ry: 50 }));
    t.events.push(click('z2', { interactive: false, rx: 20, ry: 60 }));
    t.events.push(click('z3', { interactive: false, rx: 90, ry: 0 }));
    t.events.push(click('z4', { interactive: false, rx: '山田', ry: 500 })); // 数字でない・範囲外は区に入れない
    const g = analyzeDay(doc).deadClicks.find((d) => d.target === 'pay-label');
    expect(g.count).toBe(4);
    expect(g.zones).toEqual({ ML: 2, TR: 1 });
    expect(JSON.stringify(g)).not.toContain('山田');
  });

  it('🔴「kg」字样・明細の格（td）の死点击は問題に数えず deadClicksExpected へ（#1605 が焦点を格へ送る・只読格は設計どおり・大王 11-16 卡）', () => {
    expect(r.deadClicksExpected).toEqual([]);
    const doc = clone(fixture);
    const t = doc.traces[0];
    const base = t.events[t.events.length - 1];
    const click = (uid, target, meta) => ({ ...base, id: 99300 + t.events.length, eventUid: uid, eventType: 'CLICK', target, field: null, meta });
    t.events.push(click('e1', 'kg', { interactive: false, rx: 10, ry: 10 }));
    t.events.push(click('e2', 'kg', { interactive: false }));
    t.events.push(click('e3', 'td', { interactive: false }));
    t.events.push(click('e4', 'kg', { interactive: true })); // 押せる物の上は元から死点击ではない
    t.events.push(click('e5', 'kg', { interactive: false, rage: true })); // 怒点は従来どおり数える
    const a = analyzeDay(doc);
    expect(a.deadClicks.map((d) => d.target)).not.toContain('kg');
    expect(a.deadClicks.map((d) => d.target)).not.toContain('td');
    expect(a.deadClicks.find((d) => d.target === 'label-x').count).toBe(2); // 他の死点击は不変
    expect(a.deadClicksExpected).toEqual([
      { target: 'kg', count: 3, reason: EXPECTED_DEAD_CLICK_TARGETS.kg },
      { target: 'td', count: 1, reason: EXPECTED_DEAD_CLICK_TARGETS.td },
    ]);
    expect(a.rageClicks.find((d) => d.target === 'kg').count).toBe(1);
  });

  // 変異検査 11-18: hasOwn を `in` に替えても緑だった —— 原型の名前（constructor 等）の要素が問題の死点击から消える
  it('🔴 原型にある名前（constructor・toString）を target に持つ死点击は、予期されたものに化けず問題に数える', () => {
    const doc = clone(fixture);
    const t = doc.traces[0];
    const base = t.events[t.events.length - 1];
    for (const [i, target] of ['constructor', 'toString'].entries()) {
      t.events.push({ ...base, id: 99400 + i, eventUid: `p${i}`, eventType: 'CLICK', target, field: null, meta: { interactive: false } });
    }
    const a = analyzeDay(doc);
    expect(a.deadClicks.map((d) => d.target)).toEqual(expect.arrayContaining(['constructor', 'toString']));
    expect(a.deadClicksExpected.map((d) => d.target)).not.toContain('constructor');
  });

  it('予期された死点击の対象は kg と td だけ（広げるときは理由を書いて足す）', () => {
    expect(Object.keys(EXPECTED_DEAD_CLICK_TARGETS).sort()).toEqual(['kg', 'td']);
  });

  it('布局は出た辺ごとに回数と最大 px を持つ・overflow の無い旧記録は sides を持たない（UX-002 観察）', () => {
    expect(r.layoutClipped.every((b) => !('sides' in b))).toBe(true);
    const doc = clone(fixture);
    const t = doc.traces[0];
    const base = t.events[t.events.length - 1];
    const lay = (uid, overflow) => ({ ...base, id: 99200 + t.events.length, eventUid: uid, eventType: 'LAYOUT', target: null, field: null,
      meta: { clipped: ['footer'], overflow } });
    t.events.push(lay('l1', [{ region: 'footer', side: 'bottom', px: 12 }, { region: 'footer', side: 'right', px: 3 }]));
    t.events.push(lay('l2', [{ region: 'footer', side: 'bottom', px: 40 }, { region: 'footer', side: 'up', px: 9 }, { region: 'footer', side: 'top', px: 'x' }]));
    const f = analyzeDay(doc).layoutClipped.find((b) => b.block === 'footer');
    expect(f.sides).toEqual({ bottom: { roundCount: 2, maxPx: 40 }, right: { roundCount: 1, maxPx: 3 } });
  });

  it('長ポーリング（/shared-work/wait）は待つのが仕事なので慢接口に数えない', () => {
    const doc = clone(fixture);
    const t = doc.traces[0];
    const base = t.events[t.events.length - 1];
    t.events.push({ ...base, id: 99001, eventUid: 'lp-1', eventType: 'API', target: null, field: null,
      meta: { ms: 26000, path: '/api/shared-work/wait', method: 'POST', status: 200 } });
    const out = analyzeDay(doc);
    expect(out.slowApis).toEqual([{ path: '/api/slips/:id', method: 'GET', count: 1, p90Ms: 2500 }]);
  });

  it('他の長ポーリング（/scale/wait・/field-agent/shared-work/wait・/counter/screen/live/next）も慢接口に数えない', () => {
    const doc = clone(fixture);
    const t = doc.traces[0];
    const base = t.events[t.events.length - 1];
    ['/api/scale/wait', '/api/field-agent/shared-work/wait', '/api/counter/screen/live/next'].forEach((path, i) => {
      t.events.push({ ...base, id: 99010 + i, eventUid: `lp-${10 + i}`, eventType: 'API', target: null, field: null,
        meta: { ms: 26000, path, method: 'POST', status: 200 } });
    });
    expect(analyzeDay(doc).slowApis).toEqual([{ path: '/api/slips/:id', method: 'GET', count: 1, p90Ms: 2500 }]);
  });

  it('名前が /wait で終わるだけの普通の保存（第2回待ち）は慢接口に数える', () => {
    const doc = clone(fixture);
    const t = doc.traces[0];
    const base = t.events[t.events.length - 1];
    t.events.push({ ...base, id: 99030, eventUid: 'draft-wait-1', eventType: 'API', target: null, field: null,
      meta: { ms: 3000, path: '/api/slip-drafts/wait', method: 'POST', status: 200 } });
    expect(analyzeDay(doc).slowApis).toContainEqual({ path: '/api/slip-drafts/wait', method: 'POST', count: 1, p90Ms: 3000 });
  });

  it('60 秒以上は計測の外れ値（PC の休止の跨ぎ）として慢接口に数えない', () => {
    const doc = clone(fixture);
    const t = doc.traces[0];
    const base = t.events[t.events.length - 1];
    t.events.push({ ...base, id: 99020, eventUid: 'sleep-1', eventType: 'API', target: null, field: null,
      meta: { ms: 3600000, path: '/api/counter/shifts', method: 'GET', status: 200 } });
    t.events.push({ ...base, id: 99021, eventUid: 'near-1', eventType: 'API', target: null, field: null,
      meta: { ms: 59999, path: '/api/cash/ledger', method: 'GET', status: 200 } });
    expect(analyzeDay(doc).slowApis).toEqual([
      { path: '/api/cash/ledger', method: 'GET', count: 1, p90Ms: 59999 },
      { path: '/api/slips/:id', method: 'GET', count: 1, p90Ms: 2500 },
    ]);
  });

  it('後端の srvMs が付いた便はサーバーの p90 と占める割合を足す（付かない便は割る数に入れない）', () => {
    const doc = clone(fixture);
    const t = doc.traces[0];
    const base = t.events[t.events.length - 1];
    const push = (id, ms, srvMs) => t.events.push({ ...base, id, eventUid: `srv-${id}`, eventType: 'API', target: null, field: null,
      meta: { ms, path: '/api/slips/print', method: 'POST', status: 200, ...(srvMs === undefined ? {} : { srvMs }) } });
    push(99040, 2000, 1500);
    push(99041, 4000, 1000);
    push(99042, 3000); // 頭が無い（旧い前端）
    push(99043, 1200, 5000); // 全体より長いサーバー時間は計測の食い違い。数えない
    const g = analyzeDay(doc).slowApis.find((x) => x.path === '/api/slips/print');
    expect(g).toEqual({ path: '/api/slips/print', method: 'POST', count: 4, p90Ms: 4000,
      serverP90Ms: 1500, serverSharePct: 42, withServerMs: 2 });
    // 付かない口は形を変えない（旧い日の出力と同じ）
    expect(analyzeDay(doc).slowApis.find((x) => x.path === '/api/slips/:id')).toEqual({ path: '/api/slips/:id', method: 'GET', count: 1, p90Ms: 2500 });
  });

  it('平板の接口（V220 API 行）: 接口ごとの件数・p90・1 秒以上・失敗・サーバーの占める割合／テスト受付は数えない', () => {
    const doc = clone(fixture);
    doc.counterSessions = [...(doc.counterSessions ?? []), { id: 'sess-test', isTest: true }, { id: 'sess-live', isTest: false }];
    const api = (control, dwellMs, serverMs, httpStatus, sessionId = 'sess-live') => ({
      id: 1, eventUid: `u-${control}-${dwellMs}`, deviceId: 'd', sessionId, eventType: 'API', page: 'p09', control, dwellMs,
      serverMs, httpStatus, appVersion: 'v1', clientTs: 0,
    });
    doc.counterUx = [
      ...(doc.counterUx ?? []),
      api('api:confirm', 800, 200, 200), api('api:confirm', 1600, 1200, 200), api('api:confirm', 400, null, 0),
      api('api:postal.code', 90, 20, 200),
      api('api:postal.code', 70, 100, 200),       // サーバーが全体より長い＝食い違い。割合に入れない
      api('api:confirm', 9000, 10, 200, 'sess-test'),   // テスト受付
      { ...api('api:confirm', 5, 1, 200), eventType: 'TAP' },   // API でない行
      api('confirm', 5, 1, 200),                  // 形の違う名前
    ];
    expect(analyzeDay(doc).tabletApis).toEqual([
      { api: 'confirm', count: 3, medianMs: 800, p90Ms: 1600, slowCount: 1, failCount: 1, serverP90Ms: 1200, serverSharePct: 58, withServerMs: 2 },
      { api: 'postal.code', count: 2, medianMs: 70, p90Ms: 90, slowCount: 0, failCount: 0, serverP90Ms: 20, serverSharePct: 22, withServerMs: 1 },
    ]);
    // API 行が無い日は空（PC の数は変わらない）
    expect(analyzeDay(clone(fixture)).tabletApis).toEqual([]);
    expect(analyzeDay(doc).slowApis).toEqual(analyzeDay(clone(fixture)).slowApis);
  });

  it('PC 等 OCR／OCR 等 PC', () => {
    expect(r.pcWaitsOcrMs).toEqual({ medianMs: 30000, p90Ms: 30000, n: 1 });
    expect(r.ocrWaitsPcMs).toEqual({ medianMs: 3000, p90Ms: 3000, n: 1 });
  });

  it('版ごと', () => {
    expect(r.byVersion).toEqual([
      { appVersion: 'v1.0.1', traceCount: 2, medianSecondsPerSlip: 90 },
      { appVersion: 'v1.0.2', traceCount: 1, medianSecondsPerSlip: null },
    ]);
  });

  it('秤の AUTO・選んだ PICKED は入った印なので、3 行入れても「何度も直した」に出さない（打った分だけ数える）', () => {
    const d = clone(fixture);
    const t = d.traces[0];
    const base = t.events.find((e) => e.eventType === 'FIELD');
    const fill = (id, field, valueSource, row) => t.events.push({ ...base, id, eventUid: `fill-${id}`, eventType: 'FIELD', field, valueSource,
      valueBefore: undefined, valueAfter: undefined, target: null, meta: { row } });
    [1, 2, 3].forEach((row) => fill(99100 + row, 'grossWeight', 'AUTO', row));
    [1, 2, 3].forEach((row) => fill(99110 + row, 'productName', 'PICKED', row));
    const fields = analyzeDay(d).fieldsEditedMany.map((x) => x.field);
    expect(fields).not.toContain('grossWeight');
    expect(fields).not.toContain('productName');
    // 同じ形でも TYPED（人が打った）なら 3 回で出る —— 門が全部を捨てていないことの陽性対照
    [1, 2, 3].forEach((row) => fill(99120 + row, 'tareWeight', 'TYPED', row));
    expect(analyzeDay(d).fieldsEditedMany.map((x) => x.field)).toContain('tareWeight');
  });

  it('同一 trace で unitPrice を 3 回 → 出る／2 回（T5）→ 出ない／OCR 充填は数えない', () => {
    expect(r.fieldsEditedMany).toEqual([
      { field: '(text)', traceCount: 1, sampleSlipIds: [1001] },
      { field: 'unitPrice', traceCount: 1, sampleSlipIds: [1001] },
    ]);
    const d = clone(fixture);
    const t1 = d.traces[0];
    t1.events = t1.events.filter((e, i) => !(e.eventType === 'FIELD' && e.field === 'unitPrice' && i > 0 && e.clientTs === t1.startTs + 52000));
    expect(analyzeDay(d).fieldsEditedMany.map((x) => x.field)).toEqual(['(text)']);
  });

  it('空文書は全部 0／null／空配列で、抛げない', () => {
    const e = analyzeDay({ day: '2026-10-21', traces: [], counterUx: [], counterSessions: [] });
    expect(e.traceCount).toBe(0);
    expect(e.testTraceCount).toBe(0);
    expect(e.printedCount).toBe(0);
    expect(e.avgSecondsPerSlip).toBeNull();
    expect(e.medianSecondsPerSlip).toBeNull();
    for (const k of ['steps', 'slowest', 'deadClicks', 'deadClicksExpected', 'rageClicks', 'fieldsEditedMany', 'validationBlocks', 'slowApis', 'tabletApis', 'errors', 'layoutClipped', 'byVersion']) {
      expect(e[k]).toEqual([]);
    }
    expect(e.pcWaitsOcrMs).toEqual({ medianMs: null, p90Ms: null, n: 0 });
    expect(e.vs7Days).toBeNull();
  });

  it('history 無し → vs7Days は null／7 日あり → 手計算の deltaPct', () => {
    expect(r.vs7Days).toBeNull();
    const history = [50, 60, 70, 80, 90, 100, 110].map((m, i) => ({ day: `2026-10-1${i}`, medianSecondsPerSlip: m }));
    // 基準 = 平均 80、今日 90 → (90-80)/80 = +12.5%
    expect(analyzeDay(fixture, { history }).vs7Days).toEqual({ medianSecondsPerSlip: 80, deltaPct: 12.5 });
  });

  it('時計のずれで逆順になった節目の段は飛ばし、負の値を出さない', () => {
    const mkEv = (off, target) => ({ eventType: 'MILESTONE', target, clientTs: 1000000 + off, appVersion: 'v' });
    const doc = { day: 'd', traces: [{ traceId: 't', isTest: false, events: [
      { eventType: 'TRACE_START', clientTs: 1000000, appVersion: 'v' },
      mkEv(20000, 'PRODUCT_PICKED'), mkEv(10000, 'SAVED'), mkEv(30000, 'PRINT_END'),
    ] }], counterUx: [], counterSessions: [] };
    const out = analyzeDay(doc);
    expect(out.steps.every((s) => s.medianMs >= 0 && s.p90Ms >= 0)).toBe(true);
    expect(out.steps.map((s) => s.name)).not.toContain('PRODUCT_PICKED→SAVED');
  });

  it('節目が既定の順でない（品目を先に選び、客は OCR の後）単: 実際の時刻順で隣り合う節目の間を測る', () => {
    const mkEv = (off, target) => ({ eventType: 'MILESTONE', target, clientTs: 1000000 + off, appVersion: 'v' });
    const doc = { day: 'd', traces: [{ traceId: 't', isTest: false, events: [
      { eventType: 'TRACE_START', clientTs: 1000000, appVersion: 'v' },
      mkEv(50000, 'PRODUCT_PICKED'), mkEv(100000, 'CUSTOMER_PICKED'), mkEv(150000, 'SAVED'),
    ] }], counterUx: [], counterSessions: [] };
    const by = Object.fromEntries(analyzeDay(doc).steps.map((s) => [s.name, s]));
    expect(Object.keys(by)).toEqual(['TRACE_START→PRODUCT_PICKED', 'CUSTOMER_PICKED→SAVED', 'PRODUCT_PICKED→CUSTOMER_PICKED']);
    expect(by['TRACE_START→PRODUCT_PICKED'].medianMs).toBe(50000);
    expect(by['PRODUCT_PICKED→CUSTOMER_PICKED'].medianMs).toBe(50000);
    expect(by['CUSTOMER_PICKED→SAVED'].medianMs).toBe(50000);
    // 品目を選んだ節目を落とさない・「開単→客」に品目の時間を混ぜない
    expect(by['TRACE_START→CUSTOMER_PICKED']).toBeUndefined();
  });

  it('eventCount・firstAt・lastAt（JST HH:MM・テスト trace は除く）', () => {
    const at = (hhmm) => Date.parse(`2026-10-22T${hhmm}:00+09:00`);
    const doc = { day: '2026-10-22', traces: [
      { traceId: 'a', isTest: false, events: [{ eventType: 'TRACE_START', clientTs: at('07:57') }, { eventType: 'CLICK', clientTs: at('08:10') }] },
      { traceId: 'b', isTest: false, events: [{ eventType: 'TRACE_START', clientTs: at('21:43') }] },
      { traceId: 'c', isTest: true, events: [{ eventType: 'TRACE_START', clientTs: at('23:59') }, { eventType: 'CLICK', clientTs: at('23:59') }] },
    ], counterUx: [], counterSessions: [] };
    const out = analyzeDay(doc);
    expect(out).toMatchObject({ eventCount: 3, firstAt: '07:57', lastAt: '21:43' });
    const empty = analyzeDay({ day: 'd', traces: [] });
    expect(empty).toMatchObject({ eventCount: 0, firstAt: null, lastAt: null });
  });

  it('印刷済みの単の秒数は PRINT_END まで（印刷後のクリック・布局快照で伸ばさない）', () => {
    const doc = { day: 'd', traces: [{ traceId: 't', isTest: false, events: [
      { eventType: 'TRACE_START', clientTs: 0, appVersion: 'v' },
      { eventType: 'MILESTONE', target: 'PRINT_END', clientTs: 60000, appVersion: 'v' },
      { eventType: 'CLICK', clientTs: 600000, appVersion: 'v' },
    ] }] };
    const out = analyzeDay(doc);
    expect(out.medianSecondsPerSlip).toBe(60);
    expect(out.slowest[0].seconds).toBe(60);
  });

  it('秒数は小数 1 桁へ丸める（中央値・版ごと）', () => {
    const doc = { day: 'd', traces: [{ traceId: 't', isTest: false, events: [
      { eventType: 'TRACE_START', clientTs: 0, appVersion: 'v' },
      { eventType: 'MILESTONE', target: 'PRINT_END', clientTs: 246622, appVersion: 'v' },
    ] }] };
    const out = analyzeDay(doc);
    expect(out.medianSecondsPerSlip).toBe(246.6);
    expect(out.byVersion[0].medianSecondsPerSlip).toBe(246.6);
  });

  it('slowApis の method も safeIdent を通す', () => {
    const doc = { day: 'd', traces: [{ traceId: 't', isTest: false, events: [
      { eventType: 'API', clientTs: 0, meta: { ms: 2000, path: '/api/x', method: 'get 090-1234-5678' } },
    ] }] };
    expect(analyzeDay(doc).slowApis[0].method).toBe('(text)');
  });

  it('events が空の trace は traceCount にも slowest にも入れない', () => {
    const doc = clone(fixture);
    doc.traces.push({ traceId: 'empty', isTest: false, startTs: 0, events: [] });
    const out = analyzeDay(doc);
    expect(out.traceCount).toBe(3);
    expect(out.slowest.map((x) => x.traceId)).not.toContain('empty');
  });

  it('history は末尾 7 件だけを基準にする', () => {
    const history = [1000, 50, 60, 70, 80, 90, 100, 110].map((m) => ({ medianSecondsPerSlip: m }));
    expect(analyzeDay(fixture, { history }).vs7Days).toEqual({ medianSecondsPerSlip: 80, deltaPct: 12.5 });
  });

  it('客の文字（名前・電話）が target／field に入っていても出力へ出さず (text) にする', () => {
    const json = JSON.stringify(r);
    expect(json).not.toContain('虚構太郎');
    expect(json).not.toContain('090-0000-0000');
    expect(json).toContain('(text)');
    expect(JSON.stringify(fixture)).toContain('"target":"虚構太郎"');
    expect(safeIdent('save-btn')).toBe('save-btn');
    expect(safeIdent('btn 1')).toBe('(text)');
    expect(safeIdent('id12345')).toBe('(text)');
  });

  it('長いエラー文は 120 字で切る', () => {
    const d = clone(fixture);
    d.traces[0].events.find((e) => e.eventType === 'ERROR').meta.message = 'x'.repeat(300);
    const msg = analyzeDay(d).errors[0].message;
    expect(msg.length).toBe(120);
  });

  describe('資料守卫', () => {
    const FORBIDDEN = ['valueBefore', 'valueAfter', 'meta', 'value_before', 'value_after', 'stack'];
    const keysOf = (o, acc = new Set()) => {
      if (Array.isArray(o)) o.forEach((x) => keysOf(x, acc));
      else if (o && typeof o === 'object') for (const [k, v] of Object.entries(o)) { acc.add(k); keysOf(v, acc); }
      return acc;
    };
    it('出力の全キーに原文欄が無く、哨兵串・stack も出ない', () => {
      const keys = keysOf(r);
      for (const k of FORBIDDEN) expect(keys.has(k)).toBe(false);
      const json = JSON.stringify(r);
      expect(json).not.toContain('虚構太郎');
      expect(json).not.toContain('090-0000-0000');
      expect(json).not.toContain('secret.js');
      // 母数: fixture 側には確かに哨兵串が入っている（守衛が空振りでない証明）
      const raw = JSON.stringify(fixture);
      expect(raw).toContain('虚構太郎');
      expect(raw).toContain('090-0000-0000');
      expect(raw).toContain('valueAfter');
    });
  });
});
