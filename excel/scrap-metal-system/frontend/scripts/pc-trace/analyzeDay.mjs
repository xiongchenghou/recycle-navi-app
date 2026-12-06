/**
 * 開単軌跡 1 日分の統計（純関数・I/O なし）。入力は scripts/pc-trace/export-day.sql の JSON 文書。
 *
 * 🔴 出力には単号・数字・栏位名・対象名しか入れない。valueBefore / valueAfter / meta 原文 / stack は
 *    決して返さない（spec §6）。守りは analyzeDay.test.mjs の「資料守卫」。
 *
 * 読む meta のキー（フェーズ 1 の記録側で確認済み: pcTraceDom.ts / usePcTrace.ts）:
 *   CLICK  : meta.interactive（false = 死点击。EXPECTED_DEAD_CLICK_TARGETS の対象は deadClicksExpected へ分ける）・meta.rage（true = 怒点）。target は describeTarget の名前
 *   API    : meta.method / meta.path / meta.status / meta.ms（記録側は GET 成功かつ API_SLOW_MS 未満を捨てる）
 *   ERROR  : meta.message（先頭 120 字だけ使う）。meta.stack は読まない
 *   CLICK  : meta.rx / meta.ry（名前の付いた要素の中で押した位置 0〜100 の整数 %。旧記録には無い）→ 死点击の zones（3×3 区: T/M/B × L/C/R）
 *   LAYOUT : meta.clipped（視口から出た data-trace-region 名の配列）・meta.overflow（[{region, side, px}]・旧記録には無い）→ sides
 * 出力に写す文字列は safeIdent / safePath を通す（エラー文だけは 120 字切り）。
 * 型: sampleSlipIds・slipId は number。slip が無い trace は traceId 先頭 8 字の string。
 * vs7Days.medianSecondsPerSlip は直近 7 日（history 末尾 7 件）の日次中央値の平均。
 * 秒数（avg / median / slowest / byVersion）は小数 1 桁。1 単の秒数は印刷済みなら最初の事象→PRINT_END。
 * eventCount / firstAt / lastAt（JST HH:MM）はテスト trace を除いた日報頁脚用の値。
 *   MILESTONE: target = 名前、FIELD: field = 栏位名・valueSource（OCR・PICKED・AUTO は入った印で、打ち直しではないので修正回数に数えない）
 *   VALIDATION_BLOCK: target と field（記録側の発行元は後続で追加される想定。無ければ 0 件）
 *
 * 1 単に数えない trace（behavior.mjs の classifyTraces）: 印后孤儿（印刷後に同じ标签で始まった単号なし）と闲置（手が 1 つも無い）。
 *   traceCount・printedCount・秒数・steps・slowest・byVersion は数えない分を除く。死点击・错误などの事象は全部数える。
 * activeSeconds / medianActiveSecondsPerSlip は 30 秒を超える間隔を 30 秒に頭打ちにした時間。slowest はこれで並べる。
 * 操作の読み方（顺序・停顿・回头改・按人/按电脑・平板・新客老客）は behavior（behavior.mjs）。
 *
 * 百分位は最近秩法（nearest-rank）: 昇順 n 個のうち ceil(p × n) 番目。中央値は p=0.5（偶数個は小さい側）。
 */

/** 遅い API とみなす下限（ms）。記録側 API_SLOW_MS（pcTraceDom.ts）と同じ 1 秒。 */
export const SLOW_API_MS = 1000;
/** 待つのが仕事の長ポーリング（/shared-work/wait・/scale/wait 等は 26 秒、受付画面の /live/next は 15 秒待って返る）。慢接口に数えない。/slip-drafts/wait は名前だけで普通の保存なので含めない */
/**
 * 押しても何も起きないが<b>問題ではない</b>と決まった死点击の対象（大王 2026-11-16 問答卡・診断 11-14 UX-011/③）。
 * 数は捨てずに deadClicksExpected へ分けて出す（日報の「问题」には出さない・戻ってきたかは数で見える）。
 *   kg: 重量の格の単位の字。打ち終わりの「空白を押す」手が大半（11-14 実測 56 回中、4 秒内に格へ戻ったのは 1 回）。
 *       #1605（slipCellClickFocus）が同じ格へ焦点を返すので、押して困る事は起きていない
 *   td: 明細の格の余白。編集できる格は #1605 が焦点を入れる・净重/金額の只読格は設計どおり動かない
 * ⚠️ 只読格の<b>文字</b>（「---」・金額）を押した分は target が "(text)" に畳まれて区別できないので、ここでは外せない。
 * 対象を足すときは理由を 1 行書く（何でも外すと死点击が見えなくなる）。
 */
export const EXPECTED_DEAD_CLICK_TARGETS = Object.freeze({
  kg: '重量の単位の字・#1605 が同じ格へ焦点を返す（打ち終わりの空白押し）',
  td: '明細の格の余白・#1605 が編集できる格へ焦点を入れる／只読格は設計どおり',
});

/**
 * 「入った」印の valueSource（第 3 歩の markOcrFilled / markFilled）。値を持たず、人が打ち直した回数ではない。
 * 修正回数（fieldsEditedMany）に数えると、秤で 3 行入れただけ・品名を 3 つ選んだだけで「同じ欄を何度も直した」と誤って出る。
 */
const FILL_SOURCES = new Set(['OCR', 'PICKED', 'AUTO']);

const LONG_POLL_RE = /\/(shared-work\/wait|scale\/wait|live\/next)$/;
/**
 * これ以上は計測の外れ値。慢接口に数えない。
 * nginx は 60 秒で打ち切るのに本番 10 日の upstream timed out は 0 件（2026-11-05 実測）なので、
 * 60 秒以上の値はサーバーの遅さではなく PC の休止の跨ぎ（ブラウザの時計だけが進む）。
 */
const API_MS_OUTLIER = 60_000;
/** 同一 trace で同じ栏位をこの回数以上直したら「何度も直した」 */
const EDIT_MANY = 3;
/** エラー文の最大字数（出力に載せる分） */
const ERROR_MESSAGE_MAX = 120;
const SAMPLE_MAX = 3;
const SLOWEST_MAX = 10;
/** 工程に数える節目（TRACE_START は最初の事象の時刻）。この並びは出力の並べ替えにだけ使い、測り方には使わない */
import { analyzeBehavior, classifyTraces, activeAndPauses } from './behavior.mjs';

const STEP_ORDER = ['CUSTOMER_PICKED', 'PRODUCT_PICKED', 'SAVED', 'PRINT_START', 'PRINT_END'];

export function percentile(values, p) {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(p * s.length));
  return s[rank - 1];
}

/**
 * 遅い API のうち、サーバーが何 ms を占めたか（第 4 歩・後端の X-Server-Ms）。
 * serverP90Ms = サーバー処理の p90 / serverSharePct = Σサーバー ÷ Σ全体（頭の付いた便だけで割る）/ withServerMs = 頭の付いた便の数。
 * 1 件も頭が無ければ何も足さない（旧い日の出力の形を変えない）。
 */
function serverShareOf(pairs) {
  if (!pairs || pairs.length === 0) return {};
  const total = pairs.reduce((a, x) => a + x.ms, 0);
  const server = pairs.reduce((a, x) => a + x.srv, 0);
  return {
    serverP90Ms: percentile(pairs.map((x) => x.srv), 0.9),
    serverSharePct: total > 0 ? Math.round((server / total) * 100) : null,
    withServerMs: pairs.length,
  };
}

function dist(values) {
  return { medianMs: percentile(values, 0.5), p90Ms: percentile(values, 0.9), n: values.length };
}

const round1 = (x) => Math.round(x * 10) / 10;
const round1OrNull = (x) => (x === null ? null : round1(x));

/** epoch ms → JST の HH:MM（JST は夏時間が無いので +9 時間で足りる） */
const jstHHMM = (ms) => new Date(ms + 9 * 3600 * 1000).toISOString().slice(11, 16);

/**
 * 出力へ写す文字列の関所。describeTarget は aria-label・見える文字へ落ちるので、
 * target に客の名前・電話が入りうる。識別子らしい物（英字始まり・空白/CJK なし・4 桁以上の数字の連続なし）だけ通す。
 */
export function safeIdent(s) {
  const v = String(s ?? '');
  return /^[A-Za-z][\w.-]{0,60}$/.test(v) && !/\d{4,}/.test(v) ? v : '(text)';
}

/** API 路径: 段ごとに、数字だけ／{id} は :id、他は safeIdent */
function safePath(path) {
  return String(path).split('/').map((seg) => {
    if (seg === '') return seg;
    if (/^\d+$/.test(seg) || /^\{[^}]*\}$/.test(seg) || seg === ':id') return ':id';
    return safeIdent(seg);
  }).join('/');
}

/** 1 件の trace を要約（テスト判定・所要・節目・slipId） */
function summarize(trace) {
  const events = [...(trace.events ?? [])].sort((a, b) => a.clientTs - b.clientTs);
  const isTest = trace.isTest === true || events.some((e) => e.isTest === true);
  const slipId = events.map((e) => e.slipId).filter((x) => x != null).pop() ?? null;
  const first = events.length ? events[0].clientTs : 0;
  const last = events.length ? events[events.length - 1].clientTs : 0;
  const milestones = new Map(); // 初回の時刻
  for (const e of events) {
    if (e.eventType === 'MILESTONE' && e.target && !milestones.has(e.target)) milestones.set(e.target, e.clientTs);
  }
  // 1 単の所要: 印刷済みは PRINT_END まで（印刷後に同じタブで押した釦・布局快照で伸ばさない）。
  // 印刷していない回合は最後の事象まで
  const end = milestones.has('PRINT_END') ? milestones.get('PRINT_END') : last;
  const { activeMs, pauses } = activeAndPauses(events, end);
  const firstOf = (k) => events.find((e) => e[k] != null)?.[k] ?? null;
  return {
    traceId: trace.traceId, events, isTest, slipId, first, last,
    seconds: (end - first) / 1000,
    activeMs, pauses,
    pcTabKey: firstOf('pcTabKey'), operator: firstOf('operatorLoginCode'), browser: firstOf('browserId'),
    printed: milestones.has('PRINT_END'),
    milestones,
    appVersion: events.find((e) => e.appVersion)?.appVersion ?? 'unknown',
  };
}

/** sampleSlipIds 用の識別子（slipId 優先、無ければ traceId 先頭 8 字） */
const sampleId = (ev, t) => ev.slipId ?? t.slipId ?? String(t.traceId).slice(0, 8);

function addSample(entry, id) {
  if (entry.sampleSlipIds.length < SAMPLE_MAX && !entry.sampleSlipIds.includes(id)) entry.sampleSlipIds.push(id);
}

/** 0〜100 の数（%）を 3 区へ: 0〜33 / 34〜66 / 67〜100。数でない・範囲外は null */
function third(v, labels) {
  const n = typeof v === 'number' ? v : NaN;
  if (!Number.isFinite(n) || n < 0 || n > 100) return null;
  return labels[n < 34 ? 0 : n < 67 ? 1 : 2];
}
const OVERFLOW_SIDES = new Set(['right', 'bottom', 'left', 'top']);

function groupCount(map, key, init, id) {
  let g = map.get(key);
  if (!g) { g = { ...init, count: 0, sampleSlipIds: [] }; map.set(key, g); }
  g.count += 1;
  addSample(g, id);
  return g;
}

/**
 * OCR 平板が叩いた接口の待ち（無感監視 第 4 歩・裁定 302・V220 の counter_ux_events.event_type='API'）。
 * 平板は全部の便を送るので（PC の slowApis は 1 秒以上だけ）、ここは接口ごとに 件数・中位・p90・1 秒以上の件数・
 * 失敗（応答なし＝0 か 5xx）を出し、後端の頭が付いた便はサーバーの p90 と占める割合を足す。p90 の遅い順。
 * テスト受付（counter_sessions.test_mode）の便は数えない。客の資料は元から無い（名前・ms・状態だけ）。
 */
function tabletApisOf(doc) {
  const testSessions = new Set((doc?.counterSessions ?? []).filter((x) => x?.isTest === true).map((x) => x.id));
  const groups = new Map();
  for (const u of doc?.counterUx ?? []) {
    if (u?.eventType !== 'API' || typeof u.control !== 'string' || !u.control.startsWith('api:')) continue;
    if (u.sessionId != null && testSessions.has(u.sessionId)) continue;
    const ms = Number(u.dwellMs);
    if (!Number.isFinite(ms) || ms < 0 || ms >= API_MS_OUTLIER * 10) continue;
    const api = safeIdent(u.control.slice(4));
    let g = groups.get(api);
    if (!g) { g = { api, ms: [], srv: [], slowCount: 0, failCount: 0 }; groups.set(api, g); }
    g.ms.push(ms);
    if (ms >= SLOW_API_MS) g.slowCount += 1;
    const st = Number(u.httpStatus);
    if (u.httpStatus === 0 || (Number.isFinite(st) && st >= 500)) g.failCount += 1;
    const srv = u.serverMs == null ? NaN : Number(u.serverMs);
    if (Number.isFinite(srv) && srv >= 0 && srv <= ms) g.srv.push({ srv, ms });
  }
  return [...groups.values()]
    .map((g) => ({
      api: g.api, count: g.ms.length, medianMs: percentile(g.ms, 0.5), p90Ms: percentile(g.ms, 0.9),
      slowCount: g.slowCount, failCount: g.failCount, ...serverShareOf(g.srv),
    }))
    .sort((a, b) => b.p90Ms - a.p90Ms || a.api.localeCompare(b.api));
}

const byCountDesc = (a, b) => b.count - a.count || String(a.target ?? a.message ?? '').localeCompare(String(b.target ?? b.message ?? ''));

export function analyzeDay(doc, { history = [] } = {}) {
  const all = (doc?.traces ?? []).filter((t) => (t.events ?? []).length > 0).map(summarize);
  const nonTest = all.filter((t) => !t.isTest);
  const testTraceCount = all.length - nonTest.length;
  // 1 単に数えるのは work だけ（印后孤儿・闲置を除く）。事象の数え上げ（下の for）は nonTest 全部
  const { work: traces, orphans, idle } = classifyTraces(nonTest);

  const printed = traces.filter((t) => t.printed);
  const secs = printed.map((t) => t.seconds);
  const avgSecondsPerSlip = secs.length ? round1(secs.reduce((a, b) => a + b, 0) / secs.length) : null;
  const medianSecondsPerSlip = round1OrNull(percentile(secs, 0.5));

  // 工程ごとの所要。
  // 定義: その単に実際に出た節目（STEP_ORDER のうち初回の時刻）を**実際の時刻順**に並べ、
  //   隣り合う 2 つの節目の間を 1 段とする。最初の段は TRACE_START（最初の事象）から。
  //   段の名前は「前の節目→その段を終えた節目」で、実際の先後をそのまま書く
  //   （例: 品目を先に選び客を OCR の後に選んだ単は TRACE_START→PRODUCT_PICKED→CUSTOMER_PICKED→SAVED）。
  // 既定の順（客→品目→保存…）に当てはめて逆順の節目を飛ばすと、飛ばした節目の時間が次の段へ混ざり、
  //   節目そのものも消える（開単は「車号だけで OCR へ渡す」が既定〈裁定 57〉なので、品目が先は普通に起きる）。
  // 同じ時刻の節目は STEP_ORDER の順で並べる。並べてあるので段が負になることはない。
  const stepVals = new Map();
  for (const t of traces) {
    const seen = STEP_ORDER
      .filter((name) => t.milestones.has(name))
      .map((name) => ({ name, ts: t.milestones.get(name) }))
      .sort((a, b) => a.ts - b.ts || STEP_ORDER.indexOf(a.name) - STEP_ORDER.indexOf(b.name));
    let prevName = 'TRACE_START';
    let prevTs = t.first;
    for (const { name, ts } of seen) {
      const key = `${prevName}→${name}`;
      if (!stepVals.has(key)) stepVals.set(key, []);
      stepVals.get(key).push(Math.max(0, ts - prevTs));
      prevName = name; prevTs = ts;
    }
  }
  const steps = [...stepVals.entries()].map(([name, v]) => ({ name, ...dist(v) }));
  const stepRank = (n) => {
    const [a, b] = n.split('→');
    return (a === 'TRACE_START' ? 0 : STEP_ORDER.indexOf(a) + 1) * 10 + STEP_ORDER.indexOf(b);
  };
  steps.sort((x, y) => stepRank(x.name) - stepRank(y.name) || x.name.localeCompare(y.name));

  const slowest = [...traces]
    .sort((a, b) => b.activeMs - a.activeMs || b.seconds - a.seconds || String(a.traceId).localeCompare(String(b.traceId)))
    .slice(0, SLOWEST_MAX)
    .map((t) => ({ traceId: t.traceId, slipId: t.slipId, seconds: round1(t.seconds), activeSeconds: round1(t.activeMs / 1000) }));
  const medianActiveSecondsPerSlip = round1OrNull(percentile(printed.map((t) => t.activeMs / 1000), 0.5));

  const dead = new Map(), deadExpected = new Map(), rage = new Map(), blocks = new Map(), apis = new Map(), errs = new Map(), clip = new Map(), clipSides = new Map();
  const editedMany = new Map();
  const pcWait = [], ocrWait = [];
  const verTraces = new Map();

  for (const t of nonTest) {
    const fieldCounts = new Map();
    let dispatchedAt = null;
    let returnedAt = null;
    for (const e of t.events) {
      const meta = e.meta && typeof e.meta === 'object' ? e.meta : {};
      const id = sampleId(e, t);
      switch (e.eventType) {
        case 'CLICK': {
          const target = safeIdent(e.target ?? 'unknown');
          if (meta.interactive === false && Object.hasOwn(EXPECTED_DEAD_CLICK_TARGETS, target)) {
            groupCount(deadExpected, target, { target }, id);
          } else if (meta.interactive === false) {
            const g = groupCount(dead, target, { target }, id);
            const row = third(meta.ry, ['T', 'M', 'B']), col = third(meta.rx, ['L', 'C', 'R']);
            if (row && col) { g.zones ??= {}; g.zones[row + col] = (g.zones[row + col] ?? 0) + 1; }
          }
          if (meta.rage === true) groupCount(rage, target, { target }, id);
          break;
        }
        case 'FIELD':
          if (e.field && !FILL_SOURCES.has(e.valueSource)) { const f = safeIdent(e.field); fieldCounts.set(f, (fieldCounts.get(f) ?? 0) + 1); }
          break;
        case 'VALIDATION_BLOCK': {
          const target = safeIdent(e.target ?? 'unknown');
          const field = e.field == null ? null : safeIdent(e.field);
          groupCount(blocks, `${target}\u0000${field}`, { target, field }, id);
          break;
        }
        case 'API': {
          const ms = Number(meta.ms);
          if (Number.isFinite(ms) && ms >= SLOW_API_MS && ms < API_MS_OUTLIER && meta.path) {
            const rawMethod = String(meta.method ?? '').toUpperCase();
            const method = rawMethod === '' ? '' : safeIdent(rawMethod);
            const path = safePath(meta.path);
            if (LONG_POLL_RE.test(path)) break;
            const g = groupCount(apis, `${method} ${path}`, { method, path, ms: [], srv: [] }, id);
            g.ms.push(ms);
            // 後端の X-Server-Ms（第 4 歩）。無い便（旧い前端・後端より先に出た日）は数えないだけ
            const srv = Number(meta.srvMs);
            if (Number.isFinite(srv) && srv >= 0 && srv <= ms) g.srv.push({ srv, ms });
          }
          break;
        }
        case 'ERROR': {
          const message = String(meta.message ?? '').slice(0, ERROR_MESSAGE_MAX);
          groupCount(errs, message, { message }, id);
          break;
        }
        case 'LAYOUT':
          for (const b of Array.isArray(meta.clipped) ? meta.clipped : []) {
            if (typeof b === 'string') { const k = safeIdent(b); clip.set(k, (clip.get(k) ?? 0) + 1); }
          }
          {
            // 辺ごとの回数（1 回の LAYOUT で同じ区画・同じ辺は 1 回）と最大 px
            const seen = new Set();
            for (const o of Array.isArray(meta.overflow) ? meta.overflow : []) {
              if (!o || typeof o.region !== 'string' || !OVERFLOW_SIDES.has(o.side)) continue;
              if (typeof o.px !== 'number' || !Number.isFinite(o.px) || o.px < 0) continue;
              const block = safeIdent(o.region);
              const px = Math.round(o.px);
              if (!clipSides.has(block)) clipSides.set(block, {});
              const sides = clipSides.get(block);
              const cur = sides[o.side] ?? (sides[o.side] = { roundCount: 0, maxPx: 0 });
              const k = `${block}\u0000${o.side}`;
              if (!seen.has(k)) { seen.add(k); cur.roundCount += 1; }
              if (px > cur.maxPx) cur.maxPx = px;
            }
          }
          break;
        default:
      }
      // PC 等 OCR / OCR 等 PC（OCR 充填の FIELD は PC 側の操作ではない）
      if (e.eventType === 'MILESTONE' && e.target === 'OCR_DISPATCHED') dispatchedAt = e.clientTs;
      else if (e.eventType === 'MILESTONE' && e.target === 'OCR_RETURNED') {
        if (dispatchedAt !== null) { pcWait.push(e.clientTs - dispatchedAt); dispatchedAt = null; }
        returnedAt = e.clientTs;
      } else if (returnedAt !== null && (e.eventType === 'CLICK' || (e.eventType === 'FIELD' && e.valueSource !== 'OCR' && e.valueSource !== 'AUTO'))) {
        ocrWait.push(e.clientTs - returnedAt);
        returnedAt = null;
      }
    }
    for (const [field, n] of fieldCounts) {
      if (n >= EDIT_MANY) {
        let g = editedMany.get(field);
        if (!g) { g = { field, traceCount: 0, sampleSlipIds: [] }; editedMany.set(field, g); }
        g.traceCount += 1;
        addSample(g, t.slipId ?? String(t.traceId).slice(0, 8));
      }
    }
  }
  for (const t of traces) {
    if (!verTraces.has(t.appVersion)) verTraces.set(t.appVersion, []);
    verTraces.get(t.appVersion).push(t);
  }

  const out = (m) => [...m.values()].sort(byCountDesc);
  const byVersion = [...verTraces.entries()]
    .map(([appVersion, ts]) => ({
      appVersion,
      traceCount: ts.length,
      medianSecondsPerSlip: round1OrNull(percentile(ts.filter((t) => t.printed).map((t) => t.seconds), 0.5)),
    }))
    .sort((a, b) => String(a.appVersion).localeCompare(String(b.appVersion)));

  // 直近 7 日: 履歴の medianSecondsPerSlip（null は除く）の平均を基準にした増減 %
  let vs7Days = null;
  const base = history.slice(-7).map((h) => h?.medianSecondsPerSlip).filter((x) => typeof x === 'number');
  if (base.length && medianSecondsPerSlip !== null) {
    const mean = base.reduce((a, b) => a + b, 0) / base.length;
    if (mean > 0) vs7Days = { medianSecondsPerSlip: round1(mean), deltaPct: round1(((medianSecondsPerSlip - mean) / mean) * 100) };
  }

  // 日報の頁脚用（テスト trace は除く）。時刻は JST の HH:MM、trace が無ければ null
  const eventCount = nonTest.reduce((n, t) => n + t.events.length, 0);
  const firstMs = nonTest.length ? Math.min(...nonTest.map((t) => t.first)) : null;
  const lastMs = nonTest.length ? Math.max(...nonTest.map((t) => t.last)) : null;

  return {
    day: doc?.day ?? null,
    traceCount: traces.length,
    testTraceCount,
    eventCount,
    firstAt: firstMs === null ? null : jstHHMM(firstMs),
    lastAt: lastMs === null ? null : jstHHMM(lastMs),
    printedCount: printed.length,
    avgSecondsPerSlip,
    medianSecondsPerSlip,
    medianActiveSecondsPerSlip,
    steps,
    slowest,
    deadClicks: out(dead),
    deadClicksExpected: out(deadExpected).map((g) => ({ target: g.target, count: g.count, reason: EXPECTED_DEAD_CLICK_TARGETS[g.target] })),
    rageClicks: out(rage),
    fieldsEditedMany: [...editedMany.values()].sort((a, b) => b.traceCount - a.traceCount || a.field.localeCompare(b.field)),
    validationBlocks: out(blocks),
    slowApis: [...apis.values()]
      .map((g) => ({ path: g.path, method: g.method, count: g.count, p90Ms: percentile(g.ms, 0.9), ...serverShareOf(g.srv) }))
      .sort((a, b) => b.count - a.count || a.path.localeCompare(b.path)),
    tabletApis: tabletApisOf(doc),
    errors: out(errs).map((g) => ({ message: g.message, count: g.count })),
    pcWaitsOcrMs: dist(pcWait),
    ocrWaitsPcMs: dist(ocrWait),
    layoutClipped: [...clip.entries()]
      .map(([block, roundCount]) => (clipSides.has(block) ? { block, roundCount, sides: clipSides.get(block) } : { block, roundCount }))
      .sort((a, b) => b.roundCount - a.roundCount || a.block.localeCompare(b.block)),
    byVersion,
    vs7Days,
    behavior: analyzeBehavior(doc, traces, { orphans, idle }),
  };
}
