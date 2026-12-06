/**
 * 開単軌跡の「操作の読み方」（純関数・I/O なし）。analyzeDay.mjs から呼ばれ、結果は stats.behavior に入る。
 * 大王 2026-11-20 問答卡（无感监控・第 1 步）: 操作員が「言えない使いにくさ」を数で拾う。
 *
 * 🔴 出力には数・safeIdent を通した名前・単号だけ。valueBefore / valueAfter / meta 原文は返さない（analyzeDay と同じ守り）。
 *
 * 用語:
 *   活動時間 activeMs : 隣り合う事象の間隔を IDLE_GAP_MS で頭打ちにして足した時間（席を外した分を 1 単の時間に入れない）。
 *                       記録側 IDLE（pcTraceDom の IDLE_MS）と同じ 30 秒。
 *   停顿 pause        : 隣り合う事象の間隔が IDLE_GAP_MS を超えた所。どの節目の間で止まったかで数える。
 *   栏位顺序          : 1 単の中で非 OCR の FIELD が初めて出た順（先頭 FIELD_ORDER_MAX 個）。
 *   回头改 backtrack  : 別の栏位へ移った後で、前に触った栏位へ戻って直した回数。
 *   印后孤儿 trace    : 印刷後に同じ标签へ戻ると単号の無い新しい trace が始まる（第 3 步で直すまで）。
 *                       同じ pcTabKey・単号なし・客/品目/保存の節目なし・その标签の印刷完了より後に始まった物を
 *                       直前の印刷済み trace へ繋ぎ、1 単として数えない。
 *   闲置 trace        : FIELD・CLICK・MILESTONE が 1 つも無い trace（标签を開けたまま置いた分）。1 単として数えない。
 *   新客／老客        : 平板の受付（counterSessions）で、受付の前にその客の証件が保存済み＝old、
 *                       保存は無く今回スキャンした＝new、どちらでもない＝noDoc（大王 11-20 問答卡「按证件分」）。
 *                       受付と繋がらない PC の単は noSession。
 */

import { percentile, safeIdent } from './analyzeDay.mjs';

/**
 * PC（ブラウザ）の見分け札。browserId は usePcTrace の UUID なので、先頭 8 桁の 16 進を
 * 数字なしの文字へ写して「pc-xxxxxxxx」にする（0〜9 → g〜p・a〜f はそのまま）。
 * 🔴 safeIdent に通さない: 英字始まり・4 桁連続数字なしを要求するので、数字始まりや数字の多い UUID が
 *    全部「(text)」に潰れ、別々の PC が 1 台に合算される。写した札は数字を含まず piiGuard も通る。
 * UUID でない値は「(text)」、無ければ「unknown」。
 */
export function browserLabel(id) {
  if (id == null || id === '') return 'unknown';
  const m = /^([0-9a-f]{8})/i.exec(String(id));
  if (!m) return '(text)';
  return 'pc-' + m[1].toLowerCase().replace(/[0-9]/g, (d) => String.fromCharCode(103 + Number(d)));
}

/** 席を外したとみなす間隔（ms）。記録側 IDLE_MS と同じ */
export const IDLE_GAP_MS = 30_000;
const FIELD_ORDER_MAX = 4;
const TOP_MAX = 8;
const SAMPLE_MAX = 3;
/** 1 単を作る手の節目（これが 1 つでもあれば印后孤儿ではない） */
const WORK_MILESTONES = new Set(['CUSTOMER_PICKED', 'PRODUCT_PICKED', 'SAVED']);
/** 節目の間で止まった位置を言うための並び（analyzeDay の STEP_ORDER と同じ） */
const SEGMENT_MILESTONES = ['CUSTOMER_PICKED', 'PRODUCT_PICKED', 'SAVED', 'PRINT_START', 'PRINT_END'];
const INTERACTION_TYPES = ['KEY', 'SCROLL', 'TAB_SWITCH', 'DIALOG_OPEN', 'PAGE_HIDE', 'IDLE'];
const TABLET_TROUBLE = new Set(['BACK', 'CALL_STAFF', 'VALIDATION_BLOCK', 'TIMEOUT', 'CANCEL']);
const KINDS = ['old', 'new', 'noDoc'];

const round1 = (x) => Math.round(x * 10) / 10;
const median = (v) => percentile(v, 0.5);
const medSec = (msList) => { const m = median(msList); return m === null ? null : round1(m / 1000); };
const addSample = (arr, id) => { if (arr.length < SAMPLE_MAX && !arr.includes(id)) arr.push(id); };
const traceLabel = (t) => t.slipId ?? String(t.traceId).slice(0, 8);
const isNonOcrField = (e) => e.eventType === 'FIELD' && e.field && e.valueSource !== 'OCR';

/** DB の時刻（時区なしの JST 壁時計 "2026-10-24T10:00:00"）→ epoch ms。読めなければ null */
export function jstToMs(s) {
  if (typeof s !== 'string' || s === '') return null;
  const iso = s.replace(' ', 'T');
  const ms = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(iso) ? iso : `${iso}+09:00`);
  return Number.isFinite(ms) ? ms : null;
}

/** 事象列 [first, end] の活動時間と停顿（ms）。停顿は直前の節目→次の節目の区間名つき */
export function activeAndPauses(events, endTs) {
  let active = 0;
  const pauses = [];
  let prevMilestone = 'TRACE_START';
  const reached = new Set();
  for (let i = 1; i < events.length; i++) {
    const prev = events[i - 1];
    const cur = events[i];
    if (prev.eventType === 'MILESTONE' && SEGMENT_MILESTONES.includes(prev.target) && !reached.has(prev.target)) {
      reached.add(prev.target);
      prevMilestone = prev.target;
    }
    if (prev.clientTs >= endTs) break;
    const gap = Math.max(0, Math.min(cur.clientTs, endTs) - prev.clientTs);
    active += Math.min(gap, IDLE_GAP_MS);
    if (gap > IDLE_GAP_MS) {
      // 止まった区間の終わりの節目: この後で最初に来る、まだ通っていない節目
      const next = events.slice(i).find((e) => e.eventType === 'MILESTONE' && SEGMENT_MILESTONES.includes(e.target) && !reached.has(e.target));
      pauses.push({ segment: `${prevMilestone}→${next ? next.target : 'END'}`, ms: gap });
    }
  }
  return { activeMs: active, pauses };
}

/** 印后孤儿と闲置を分ける。返すのは { work, orphans: [{trace, parent}], idle } */
export function classifyTraces(traces) {
  const printedByTab = new Map();
  for (const t of traces) {
    const tab = t.pcTabKey;
    if (!t.printed || !tab) continue;
    if (!printedByTab.has(tab)) printedByTab.set(tab, []);
    printedByTab.get(tab).push(t);
  }
  const work = [], orphans = [], idle = [];
  for (const t of traces) {
    const hasHand = t.events.some((e) => e.eventType === 'FIELD' || e.eventType === 'CLICK' || e.eventType === 'MILESTONE');
    if (!hasHand) { idle.push(t); continue; }
    const didWork = t.events.some((e) => e.eventType === 'MILESTONE' && WORK_MILESTONES.has(e.target));
    if (t.slipId == null && !didWork && t.pcTabKey && printedByTab.has(t.pcTabKey)) {
      const parent = printedByTab.get(t.pcTabKey)
        .filter((p) => p.milestones.get('PRINT_END') <= t.first)
        .sort((a, b) => b.milestones.get('PRINT_END') - a.milestones.get('PRINT_END'))[0];
      if (parent) { orphans.push({ trace: t, parent }); continue; }
    }
    work.push(t);
  }
  return { work, orphans, idle };
}

/** 栏位顺序・回头改・同一格の手数（1 trace） */
function fieldPath(t) {
  const order = [];
  const back = new Map();
  let prev = null;
  for (const e of t.events) {
    if (!isNonOcrField(e)) continue;
    const f = safeIdent(e.field);
    if (f !== prev && order.includes(f)) back.set(f, (back.get(f) ?? 0) + 1);
    if (!order.includes(f)) order.push(f);
    prev = f;
  }
  return { order, back };
}

function groupMedian(traces, keyOf, secondsOf) {
  const g = new Map();
  for (const t of traces) {
    const k = keyOf(t);
    if (!g.has(k)) g.set(k, { key: k, traceCount: 0, printedCount: 0, secs: [], active: [] });
    const x = g.get(k);
    x.traceCount += 1;
    if (t.printed) { x.printedCount += 1; x.secs.push(secondsOf(t) * 1000); x.active.push(t.activeMs); }
  }
  return [...g.values()]
    .map((x) => ({
      key: x.key, traceCount: x.traceCount, printedCount: x.printedCount,
      medianSecondsPerSlip: medSec(x.secs), medianActiveSecondsPerSlip: medSec(x.active),
    }))
    .sort((a, b) => b.traceCount - a.traceCount || String(a.key).localeCompare(String(b.key)));
}

function sessionKind(s) {
  if (s.hadIdDocBefore === true) return 'old';
  if (s.scannedThisTime === true) return 'new';
  return 'noDoc';
}

function countInto(obj, key) { obj[key] = (obj[key] ?? 0) + 1; }

/** 印刷後の再印刷・作廃（print_logs / slip_audit_log）と印后孤儿の手 */
function postPrint(work, orphans, doc) {
  const slipIds = new Set(work.filter((t) => t.slipId != null).map((t) => t.slipId));
  const prints = (doc?.slipPrints ?? []).filter((p) => slipIds.has(p.slipId));
  const audits = (doc?.slipAudits ?? []).filter((a) => slipIds.has(a.slipId));
  const reprintSlips = new Set(), failedSlips = new Set(), voidSlips = new Set(), editSlips = new Set();
  let reprintCount = 0, failedCount = 0;
  for (const p of prints) {
    if (p.printType === 'REPRINT') { reprintCount += 1; reprintSlips.add(p.slipId); }
    if (p.result && p.result !== 'SUCCESS') { failedCount += 1; failedSlips.add(p.slipId); }
  }
  // 監査の時刻列は UTC/JST が混ざり得るので、id の順で「最初の PRINT の後」を見る
  const firstPrintId = new Map();
  for (const a of audits) if (a.action === 'PRINT' && !firstPrintId.has(a.slipId)) firstPrintId.set(a.slipId, a.id);
  for (const a of audits) {
    const fp = firstPrintId.get(a.slipId);
    if (fp === undefined || a.id <= fp) continue;
    if (a.action === 'VOID') voidSlips.add(a.slipId);
    else if (a.action === 'UPDATE') editSlips.add(a.slipId);
  }
  const orphanActions = {};
  for (const { trace } of orphans) {
    for (const e of trace.events) {
      if (e.eventType === 'MILESTONE' && e.target) countInto(orphanActions, safeIdent(e.target));
      else if (e.eventType === 'CLICK') countInto(orphanActions, 'CLICK');
    }
  }
  const samples = (set) => [...set].slice(0, SAMPLE_MAX);
  return {
    orphanTracesMerged: orphans.length,
    orphanActions,
    reprintCount, reprintSlipCount: reprintSlips.size, reprintSampleSlipIds: samples(reprintSlips),
    failedPrintCount: failedCount, failedPrintSampleSlipIds: samples(failedSlips),
    voidedAfterPrintSlipCount: voidSlips.size, voidedAfterPrintSampleSlipIds: samples(voidSlips),
    editedAfterPrintSlipCount: editSlips.size, editedAfterPrintSampleSlipIds: samples(editSlips),
  };
}

/** 平板（counterUx）: 頁ごとの滞在・困った手を新客／老客で分ける */
function tablet(doc, sessionsById, testSessionIds) {
  const dwell = new Map();
  const trouble = new Map();
  for (const u of doc?.counterUx ?? []) {
    if (testSessionIds.has(u.sessionId)) continue;
    const s = sessionsById.get(u.sessionId);
    const kind = s ? sessionKind(s) : 'noSession';
    const page = safeIdent(u.page ?? 'unknown');
    if (u.eventType === 'PAGE_LEAVE' && Number.isFinite(Number(u.dwellMs))) {
      if (!dwell.has(page)) dwell.set(page, {});
      const d = dwell.get(page);
      (d[kind] ??= []).push(Number(u.dwellMs));
    } else if (TABLET_TROUBLE.has(u.eventType)) {
      const k = `${page}\u0000${u.eventType}`;
      if (!trouble.has(k)) trouble.set(k, { page, eventType: u.eventType, count: 0, byKind: {} });
      const g = trouble.get(k);
      g.count += 1;
      countInto(g.byKind, kind);
    }
  }
  const pages = [...dwell.entries()].map(([page, d]) => {
    const row = { page };
    for (const [kind, v] of Object.entries(d)) row[kind] = { medianMs: median(v), n: v.length };
    return row;
  }).sort((a, b) => a.page.localeCompare(b.page));
  return {
    pages,
    trouble: [...trouble.values()].sort((a, b) => b.count - a.count || a.page.localeCompare(b.page)).slice(0, TOP_MAX * 2),
  };
}

/**
 * @param doc    export-day.sql の JSON
 * @param work   集計に数える trace（summarize 済み・テスト・孤儿・闲置を除いた物。activeMs 付き）
 * @param extra  { orphans, idle }（classifyTraces の残り）
 */
export function analyzeBehavior(doc, work, { orphans = [], idle = [] } = {}) {
  // 停顿
  const pauseSeg = new Map();
  for (const t of work) {
    for (const p of t.pauses) {
      if (!pauseSeg.has(p.segment)) pauseSeg.set(p.segment, { segment: p.segment, count: 0, traceIds: new Set(), ms: [], sampleSlipIds: [] });
      const g = pauseSeg.get(p.segment);
      g.count += 1; g.traceIds.add(t.traceId); g.ms.push(p.ms);
      addSample(g.sampleSlipIds, traceLabel(t));
    }
  }
  const pauses = [...pauseSeg.values()]
    .map((g) => ({ segment: g.segment, count: g.count, traceCount: g.traceIds.size, medianMs: median(g.ms), sampleSlipIds: g.sampleSlipIds }))
    .sort((a, b) => b.count - a.count || a.segment.localeCompare(b.segment));

  // 栏位顺序・回头改
  const orders = new Map();
  const backs = new Map();
  for (const t of work) {
    const { order, back } = fieldPath(t);
    if (order.length) {
      const pattern = order.slice(0, FIELD_ORDER_MAX).join('→');
      if (!orders.has(pattern)) orders.set(pattern, { pattern, count: 0, sampleSlipIds: [] });
      const g = orders.get(pattern);
      g.count += 1; addSample(g.sampleSlipIds, traceLabel(t));
    }
    for (const [field, n] of back) {
      if (!backs.has(field)) backs.set(field, { field, count: 0, traceCount: 0, sampleSlipIds: [] });
      const g = backs.get(field);
      g.count += n; g.traceCount += 1; addSample(g.sampleSlipIds, traceLabel(t));
    }
  }

  // KEY / SCROLL / TAB_SWITCH / DIALOG / PAGE_HIDE / IDLE
  const interactions = {};
  for (const type of INTERACTION_TYPES) interactions[type] = { count: 0, traceCount: 0 };
  const keys = new Map();
  const dialogs = new Map();
  for (const t of work) {
    const seen = new Set();
    for (const e of t.events) {
      if (interactions[e.eventType]) {
        interactions[e.eventType].count += 1;
        if (!seen.has(e.eventType)) { seen.add(e.eventType); interactions[e.eventType].traceCount += 1; }
      }
      const meta = e.meta && typeof e.meta === 'object' ? e.meta : {};
      if (e.eventType === 'KEY') { const k = safeIdent(meta.key ?? 'unknown'); keys.set(k, (keys.get(k) ?? 0) + 1); }
      if (e.eventType === 'DIALOG_CLOSE') {
        const target = safeIdent(e.target ?? 'unknown');
        if (!dialogs.has(target)) dialogs.set(target, { target, count: 0, ms: [] });
        const g = dialogs.get(target);
        g.count += 1;
        if (Number.isFinite(Number(e.dwellMs))) g.ms.push(Number(e.dwellMs));
      }
    }
  }

  // 平板の受付と繋ぐ
  const testSessionIds = new Set((doc?.counterSessions ?? []).filter((s) => s.isTest === true).map((s) => s.id));
  const sessions = (doc?.counterSessions ?? []).filter((s) => s.isTest !== true);
  const sessionsById = new Map(sessions.map((s) => [s.id, s]));
  const traceSession = (t) => {
    const sid = t.events.map((e) => e.counterSessionId).find((x) => x != null);
    return sid ? sessionsById.get(sid) ?? null : null;
  };
  const kindOf = (t) => { const s = traceSession(t); return s ? sessionKind(s) : 'noSession'; };

  const sessionSummary = { count: sessions.length, byKind: {}, byStatus: {}, identityOutcome: {}, cancelReason: {} };
  for (const s of sessions) {
    countInto(sessionSummary.byKind, sessionKind(s));
    countInto(sessionSummary.byStatus, safeIdent(s.status ?? 'unknown'));
    if (s.identityOutcome) countInto(sessionSummary.identityOutcome, safeIdent(s.identityOutcome));
    if (s.cancelReason) countInto(sessionSummary.cancelReason, safeIdent(s.cancelReason));
  }

  // 一人一本: 平板（受付開始→送信）と PC（活動時間）と全体（受付開始と PC の最初の早い方→印刷完了）
  const journey = {};
  for (const kind of [...KINDS, 'noSession']) journey[kind] = { n: 0, tablet: [], pcActive: [], total: [] };
  for (const t of work) {
    if (!t.printed) continue;
    const s = traceSession(t);
    const kind = s ? sessionKind(s) : 'noSession';
    const j = journey[kind];
    j.n += 1;
    j.pcActive.push(t.activeMs);
    if (s) {
      const start = jstToMs(s.createdAt), sent = jstToMs(s.submittedAt);
      if (start !== null && sent !== null && sent >= start) j.tablet.push(sent - start);
      const end = t.milestones.get('PRINT_END');
      if (start !== null && end >= start) j.total.push(end - Math.min(start, t.first));
    }
  }
  const customerJourney = {};
  for (const [kind, j] of Object.entries(journey)) {
    if (j.n === 0) continue;
    customerJourney[kind] = { n: j.n, tabletMedianSec: medSec(j.tablet), pcActiveMedianSec: medSec(j.pcActive), totalMedianSec: medSec(j.total) };
  }

  const top = (m, cmp) => [...m.values()].sort(cmp).slice(0, TOP_MAX);
  return {
    idleGapMs: IDLE_GAP_MS,
    pauses,
    fieldOrders: top(orders, (a, b) => b.count - a.count || a.pattern.localeCompare(b.pattern)),
    backtracks: top(backs, (a, b) => b.count - a.count || a.field.localeCompare(b.field)),
    byOperator: groupMedian(work, (t) => safeIdent(t.operator ?? 'unknown'), (t) => t.seconds),
    byBrowser: groupMedian(work, (t) => browserLabel(t.browser), (t) => t.seconds),
    byCustomerKind: groupMedian(work, kindOf, (t) => t.seconds),
    interactions,
    keys: [...keys.entries()].map(([key, count]) => ({ key, count })).sort((a, b) => b.count - a.count || a.key.localeCompare(b.key)).slice(0, TOP_MAX),
    dialogs: top(dialogs, (a, b) => b.count - a.count || a.target.localeCompare(b.target))
      .map((g) => ({ target: g.target, count: g.count, medianMs: median(g.ms) })),
    idleTraceCount: idle.length,
    postPrint: postPrint(work, orphans, doc),
    tabletSessions: sessionSummary,
    tablet: tablet(doc, sessionsById, testSessionIds),
    customerJourney,
  };
}
