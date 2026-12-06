// 開単自己診断・日報の HTML 生成器（Task 6）。純関数・I/O なし。
// 入力は Claude が毎日組む「報告データ」。客の個人情報が紛れ込んでも紙面へ出さないよう、
// 出力の前に必ず validateReportModel で門を通し、stats は白名単の字段だけ読む。

import { checkString as piiCheck } from './piiGuard.mjs';

const KINDS = ['交互', '流程', '排版', '报错', '性能'];
const STATUSES = ['新', '反复'];
const VERDICTS = ['变好了', '没完全好'];
const MAX_DAYS = 8;

const TOP_KEYS = ['day', 'weekday', 'generatedAt', 'stats', 'oneLine', 'issues', 'fixed', 'standardSuggestions', 'usage'];
// first（任意）= 台帳の「首次」。今日が首次の「新」だけを新発見として数えるのに使う
const ISSUE_KEYS = ['id', 'status', 'days', 'first', 'kind', 'where', 'what', 'severity', 'evidence', 'slips', 'fix', 'ask'];
const FIXED_KEYS = ['id', 'title', 'before', 'after', 'verdict', 'since'];
const SUGG_KEYS = ['id', 'title', 'basis', 'slips'];
const USAGE_KEYS = ['tracesRead', 'tokens'];

const SLIP_RE = /^(\d+|[0-9a-f]{8})$/;

const fail = (msg) => { throw new Error(`報告データが不正: ${msg}`); };
const isNum = (v) => v === null || (typeof v === 'number' && Number.isFinite(v));

// 白名単の字段だけ取り出す（errors[].message など余分は読まない）
const pickDist = (d) => (d && typeof d === 'object'
  ? { medianMs: d.medianMs ?? null, p90Ms: d.p90Ms ?? null, n: d.n ?? null } : null);

// 最慢的接口（無感監視 第 4 歩・裁定 302）: p90 の遅い順に 5 件ずつ。名前・数だけ
const API_TOP = 5;
const pickApis = (list, nameOf) => (Array.isArray(list) ? list : [])
  .filter((x) => x && typeof x === 'object')
  .map((x) => ({ name: nameOf(x), count: x.count ?? null, p90Ms: x.p90Ms ?? null, serverSharePct: x.serverSharePct ?? null }))
  .sort((a, b) => (b.p90Ms ?? 0) - (a.p90Ms ?? 0) || String(a.name).localeCompare(String(b.name)))
  .slice(0, API_TOP);

export function pickStats(s) {
  const st = s && typeof s === 'object' ? s : {};
  return {
    traceCount: st.traceCount ?? null,
    testTraceCount: st.testTraceCount ?? null,
    printedCount: st.printedCount ?? null,
    eventCount: st.eventCount ?? null,
    avgSecondsPerSlip: st.avgSecondsPerSlip ?? null,
    medianSecondsPerSlip: st.medianSecondsPerSlip ?? null,
    vs7Days: st.vs7Days && typeof st.vs7Days === 'object'
      ? { medianSecondsPerSlip: st.vs7Days.medianSecondsPerSlip ?? null } : null,
    steps: Array.isArray(st.steps)
      ? st.steps.map((x) => ({ name: x?.name ?? '', label: x?.label ?? '', medianMs: x?.medianMs ?? null, p90Ms: x?.p90Ms ?? null, n: x?.n ?? null }))
      : [],
    pcWaitsOcrMs: pickDist(st.pcWaitsOcrMs),
    ocrWaitsPcMs: pickDist(st.ocrWaitsPcMs),
    firstAt: st.firstAt ?? '',
    lastAt: st.lastAt ?? '',
    slowApis: pickApis(st.slowApis, (x) => `${x.method ?? ''} ${x.path ?? ''}`.trim()),
    tabletApis: pickApis(st.tabletApis, (x) => String(x.api ?? '')),
  };
}

// 客の資料の門は piiGuard.mjs が唯一の出どころ（台帳と共用）
const checkString = (raw, path) => piiCheck(raw, path, fail);

// 全ての文字列を走査（配列・入れ子オブジェクトも）
function scan(v, path) {
  if (typeof v === 'string') checkString(v, path);
  else if (Array.isArray(v)) v.forEach((x, i) => scan(x, `${path}[${i}]`));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) scan(x, `${path}.${k}`);
}

function checkKeys(obj, allowed, path) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) fail(`${path} がオブジェクトでない`);
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) fail(`${path} に未知の字段 ${k}`);
}

function checkSlips(slips, path) {
  if (!Array.isArray(slips)) fail(`${path} が配列でない`);
  if (slips.length > 3) fail(`${path} は最大 3 件`);
  for (const s of slips) if (typeof s !== 'string' || !SLIP_RE.test(s)) fail(`${path} に単号でない値`);
}

export function validateReportModel(model) {
  checkKeys(model, TOP_KEYS, 'model');
  for (const k of ['day', 'weekday', 'generatedAt', 'oneLine']) if (typeof model[k] !== 'string') fail(`${k} が文字列でない`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(model.day)) fail('day の形式');
  if (!Array.isArray(model.issues) || !Array.isArray(model.fixed) || !Array.isArray(model.standardSuggestions)) fail('issues / fixed / standardSuggestions は配列');

  // stats は白名単で取り出した後の値だけ検査する（余分な字段は無視）
  const st = pickStats(model.stats);
  for (const k of ['traceCount', 'testTraceCount', 'printedCount', 'eventCount', 'avgSecondsPerSlip', 'medianSecondsPerSlip']) {
    if (!isNum(st[k])) fail(`stats.${k} が数値でない`);
  }
  if (st.vs7Days && !isNum(st.vs7Days.medianSecondsPerSlip)) fail('stats.vs7Days が数値でない');
  for (const x of st.steps) {
    if (typeof x.label !== 'string' || typeof x.name !== 'string') fail('stats.steps の名前');
    if (!isNum(x.medianMs) || !isNum(x.p90Ms) || !isNum(x.n)) fail('stats.steps が数値でない');
  }
  for (const d of [st.pcWaitsOcrMs, st.ocrWaitsPcMs]) {
    if (d && (!isNum(d.medianMs) || !isNum(d.p90Ms) || !isNum(d.n))) fail('stats の待ち時間が数値でない');
  }
  if (typeof st.firstAt !== 'string' || typeof st.lastAt !== 'string') fail('stats.firstAt / lastAt');
  for (const x of [...st.slowApis, ...st.tabletApis]) {
    if (typeof x.name !== 'string') fail('stats の接口名');
    if (!isNum(x.count) || !isNum(x.p90Ms) || !isNum(x.serverSharePct)) fail('stats の接口が数値でない');
  }
  scan(st, 'stats');

  model.issues.forEach((it, i) => {
    const p = `issues[${i}]`;
    checkKeys(it, ISSUE_KEYS, p);
    for (const k of ['id', 'where', 'what', 'severity', 'evidence', 'fix']) if (typeof it[k] !== 'string') fail(`${p}.${k} が文字列でない`);
    if (!STATUSES.includes(it.status)) fail(`${p}.status`);
    if (!KINDS.includes(it.kind)) fail(`${p}.kind`);
    if (typeof it.ask !== 'boolean') fail(`${p}.ask`);
    if (it.days !== undefined && !(Number.isInteger(it.days) && it.days >= 0)) fail(`${p}.days`);
    if (it.first !== undefined && !(typeof it.first === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(it.first))) fail(`${p}.first`);
    checkSlips(it.slips, `${p}.slips`);
  });
  model.fixed.forEach((it, i) => {
    const p = `fixed[${i}]`;
    checkKeys(it, FIXED_KEYS, p);
    for (const k of ['id', 'title', 'before', 'after', 'since']) if (typeof it[k] !== 'string') fail(`${p}.${k} が文字列でない`);
    if (!VERDICTS.includes(it.verdict)) fail(`${p}.verdict`);
  });
  model.standardSuggestions.forEach((it, i) => {
    const p = `standardSuggestions[${i}]`;
    checkKeys(it, SUGG_KEYS, p);
    for (const k of ['id', 'title', 'basis']) if (typeof it[k] !== 'string') fail(`${p}.${k} が文字列でない`);
    checkSlips(it.slips, `${p}.slips`);
  });
  checkKeys(model.usage, USAGE_KEYS, 'usage');
  if (!isNum(model.usage.tracesRead) || typeof model.usage.tokens !== 'string') fail('usage の型');

  scan({
    day: model.day, weekday: model.weekday, generatedAt: model.generatedAt, oneLine: model.oneLine,
    issues: model.issues, fixed: model.fixed, standardSuggestions: model.standardSuggestions, usage: model.usage,
  }, 'model');
}

// HTML 本文へ入れる文字の転義
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// <script> に埋める JSON：左山括弧を unicode 転義（\u003c）に直す（閉じタグで早閉じさせない）。行区切り文字も逃がす
const jsonForScript = (v) => JSON.stringify(v)
  .replace(/</g, '\\u003c').split(String.fromCharCode(0x2028)).join('\\u2028').split(String.fromCharCode(0x2029)).join('\\u2029');

// 埋め込むのは検証済み・白名単だけにした写し
function sanitize(m) {
  return {
    day: m.day, weekday: m.weekday, generatedAt: m.generatedAt, stats: pickStats(m.stats), oneLine: m.oneLine,
    issues: m.issues.map((x) => ({ ...x })),
    fixed: m.fixed.map((x) => ({ ...x })),
    standardSuggestions: m.standardSuggestions.map((x) => ({ ...x })),
    usage: { ...m.usage },
  };
}

const chipLabel = (day) => `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))}`;

const CSS = `:root{color-scheme:light;--bg:#f5f5f7;--card:#fff;--fg:#1d1d1f;--mut:#6e6e73;--line:#e3e3e8;--blue:#0071e3;--blue-bg:#eaf3fe;--red:#d70015;--red-bg:#fdecee;--amb:#8a4b00;--amb-bg:#fff4e5;--ok:#1e6b35;--ok-bg:#eaf6ee;--bar:#c7d9f5;--bar2:#0071e3}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#111113;--card:#1c1c1e;--fg:#f5f5f7;--mut:#a1a1a6;--line:#333336;--blue:#2997ff;--blue-bg:#14263d;--red:#ff453a;--red-bg:#3a1418;--amb:#ffc56b;--amb-bg:#3a2a12;--ok:#7fd99a;--ok-bg:#16301f;--bar:#2a3f5e;--bar2:#2997ff;color-scheme:dark}}
:root[data-theme="dark"]{--bg:#111113;--card:#1c1c1e;--fg:#f5f5f7;--mut:#a1a1a6;--line:#333336;--blue:#2997ff;--blue-bg:#14263d;--red:#ff453a;--red-bg:#3a1418;--amb:#ffc56b;--amb-bg:#3a2a12;--ok:#7fd99a;--ok-bg:#16301f;--bar:#2a3f5e;--bar2:#2997ff;color-scheme:dark}
*{box-sizing:border-box}
html{scroll-padding-top:env(safe-area-inset-top,0px)}
body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.6 -apple-system,"Hiragino Sans","PingFang SC",sans-serif;padding-inline:16px;padding-block:16px 48px}
img{max-width:100%}
.wrap{max-width:760px;margin:0 auto;display:grid;gap:16px}
header{display:grid;gap:2px}
header h1{margin:0;font-size:22px;text-wrap:balance}
header .sub{color:var(--mut);font-size:13px}
.hist{display:flex;gap:6px;flex-wrap:wrap}
.hist a{font-size:12px;color:var(--blue);text-decoration:none;border:1px solid var(--line);background:var(--card);border-radius:999px;padding:1px 10px}
.hist a.cur{background:var(--blue);color:#fff;border-color:var(--blue)}
section{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px;display:grid;gap:10px}
section h2{margin:0;font-size:16px;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap}
section h2 small{font-weight:400;color:var(--mut);font-size:12px}
.kpis{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}
.kpi{background:var(--bg);border-radius:10px;padding:8px 10px;min-width:0}
.kpi .l{font-size:12px;color:var(--mut)}
.kpi .v{font-size:24px;font-weight:700;font-variant-numeric:tabular-nums;line-height:1.2}
.kpi .v small{font-size:13px;font-weight:600}
.kpi .d{font-size:12px;font-variant-numeric:tabular-nums}
.mut{color:var(--mut)}
.up{color:var(--red)}.down{color:var(--ok)}
.spark{display:flex;align-items:flex-end;gap:3px;height:34px;margin-top:4px}
.spark i{flex:1;background:var(--bar);border-radius:2px}
.spark i.t{background:var(--bar2)}
.filt{display:flex;gap:6px;flex-wrap:wrap}
.filt button{font:inherit;font-size:13px;border:1px solid var(--line);background:var(--card);color:var(--fg);border-radius:999px;padding:2px 12px;cursor:pointer}
.filt button.on{background:var(--fg);color:var(--bg);border-color:var(--fg)}
.iss{border:1px solid var(--line);border-radius:12px;padding:10px 12px;display:grid;gap:6px}
.iss.dec-yes{border-color:var(--ok);background:var(--ok-bg)}
.iss.dec-no{opacity:.55}
.ih{display:flex;gap:8px;align-items:baseline;flex-wrap:wrap}
.rank{font-weight:800;font-size:18px;font-variant-numeric:tabular-nums;color:var(--mut);min-width:1.4em}
.ih b{font-size:15px}
.tag{font-size:11.5px;border-radius:5px;padding:0 6px;white-space:nowrap}
.t-kind{background:var(--blue-bg);color:var(--blue)}
.t-new{background:var(--red-bg);color:var(--red)}
.t-rep{background:var(--amb-bg);color:var(--amb)}
.t-fix{background:var(--ok-bg);color:var(--ok)}
.t-ask{background:var(--fg);color:var(--bg)}
.kv{display:grid;grid-template-columns:4.2em 1fr;gap:2px 8px;font-size:13.5px;margin:0}
.kv dt{color:var(--mut)}
.kv dd{margin:0;min-width:0}
.sev{font-variant-numeric:tabular-nums;font-weight:700}
.slip{font-family:ui-monospace,Menlo,monospace;font-size:12.5px;background:var(--bg);border-radius:4px;padding:0 4px}
.act{display:flex;gap:8px;flex-wrap:wrap;align-items:center}
.act button{font:inherit;font-size:14px;border-radius:9px;padding:5px 14px;cursor:pointer;border:1px solid var(--line);background:var(--card);color:var(--fg)}
.act button:disabled{opacity:.5;cursor:not-allowed}
.act button.yes{border-color:var(--ok);color:var(--ok)}
.act button.yes.on{background:var(--ok);color:#fff}
.act button.no.on{background:var(--mut);color:#fff;border-color:var(--mut)}
.act .st{font-size:12.5px;color:var(--mut);min-width:9em}
.act .st.err{color:var(--red)}
.direct{font-size:12.5px;color:var(--ok)}
table{width:100%;border-collapse:collapse;font-size:13px;font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:5px 6px;border-top:1px solid var(--line);vertical-align:top}
th{color:var(--mut);font-weight:500;border-top:0;font-size:12px}
td.n,th.n{text-align:right}
.tw table{min-width:500px}
td:first-child{white-space:nowrap}
.tw{overflow-x:auto}
.barc{display:flex;align-items:center;gap:6px}
.barc span{height:8px;border-radius:2px;background:var(--bar2);display:inline-block}
.barc span.p90{background:var(--bar)}
.empty{color:var(--mut);font-size:13.5px;margin:0}
details summary{cursor:pointer;font-weight:700;font-size:16px}
details[open] summary{margin-bottom:8px}
footer{color:var(--mut);font-size:12.5px;display:grid;gap:2px;padding-inline:4px}
.sum{font-size:13.5px;color:var(--mut)}`;

// クライアント側の描画。文字列連結だけで書く（テンプレートリテラルを使わない）
const CLIENT_JS = String.raw`(async function(){
var M=JSON.parse(document.getElementById('report-data').textContent);
var cur=M.length-1,F='all',dec={},errs={},db=null,uid=null,ready=false,pending={};
function esc(s){return String(s).replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})}
function num(v){return v===null||v===undefined?'—':String(v)}
function sec(ms){return ms===null||ms===undefined?'—':Math.round(ms/1000)+' 秒'}
function slips(a){return a.map(function(s){return '<span class="slip">'+esc(s)+'</span>'}).join(' ')}
function act(id,ask){
  var d=dec[id],dis=db&&!pending[id]?'':' disabled';
  var st=pending[id]?'<span class="st">保存中…</span>':errs[id]?'<span class="st err">没保存上，请再点一次</span>':
    !ready?'<span class="st">连接中…</span>':!db?'<span class="st">（这里不能保存）</span>':
    '<span class="st">'+(d==='yes'?'✓ 已采纳・明天起排进修理':d==='no'?'不采纳・以后不再提':'还没选')+'</span>';
  return '<div class="act" data-id="'+esc(id)+'">'+(ask?'<span class="tag t-ask">要大王拍板</span>':'')+
    '<button class="yes'+(d==='yes'?' on':'')+'" data-v="yes"'+dis+'>采纳</button>'+
    '<button class="no'+(d==='no'?' on':'')+'" data-v="no"'+dis+'>不采纳</button>'+st+'</div>';
}
function issue(m,x,i){
  var d=dec[x.id];
  var nth=x.days>1?'・第 '+esc(x.days)+' 天':'';
  var tag=x.status==='新'?'<span class="tag t-new">新'+nth+'</span>':'<span class="tag t-rep">反复'+(x.days?'・第 '+esc(x.days)+' 天':'')+'</span>';
  return '<div class="iss '+(x.ask&&d==='yes'?'dec-yes':x.ask&&d==='no'?'dec-no':'')+'">'+
    '<div class="ih"><span class="rank">'+(i+1)+'</span><b>'+esc(x.where)+'</b><span class="tag t-kind">'+esc(x.kind)+'</span>'+tag+'<span class="mut" style="font-size:12px">'+esc(x.id)+'</span></div>'+
    '<dl class="kv"><dt>问题</dt><dd>'+esc(x.what)+'</dd><dt>多严重</dt><dd class="sev">'+esc(x.severity)+'</dd><dt>依据</dt><dd>'+esc(x.evidence)+'<br>样本 '+slips(x.slips)+'</dd><dt>建议</dt><dd>'+esc(x.fix)+'</dd></dl>'+
    (x.ask?act(x.id,true):'<div class="direct">✓ 可以直接修・不涉及口径，会排进修理，修好后在 ③ 里报前后数字</div>')+'</div>';
}
function sparkHtml(){
  var vs=M.map(function(m){return m.stats.medianSecondsPerSlip});
  var mx=Math.max.apply(null,vs.map(function(v){return v||0}))||1;
  return vs.map(function(v,i){var h=v===null?4:Math.max(8,Math.round(v/mx*100));return '<i'+(i===cur?' class="t"':'')+' style="height:'+h+'%"></i>'}).join('');
}
// 今日が首次の「新」だけが新発見（first があればそれで、無ければ天数 1 以下で判断）
function isNewToday(x,day){return x.status==='新'&&(x.first?x.first===day:!(x.days>1))}
function render(){
  var m=M[cur],s=m.stats;
  var newN=m.issues.filter(function(x){return isNewToday(x,m.day)}).length;
  var repN=m.issues.filter(function(x){return x.status==='反复'}).length;
  var contN=m.issues.length-newN-repN;
  var askN=m.issues.filter(function(x){return x.ask}).length;
  var d2='<span class="mut">中位数 '+num(s.medianSecondsPerSlip)+' 秒</span>';
  if(s.vs7Days&&s.vs7Days.medianSecondsPerSlip!==null&&s.medianSecondsPerSlip!==null){
    var df=s.medianSecondsPerSlip-s.vs7Days.medianSecondsPerSlip;
    d2='<span class="'+(df>0?'up':df<0?'down':'mut')+'">'+(df>0?'▲ ':df<0?'▼ ':'')+Math.abs(df).toFixed(1)+' 秒（中位数 '+s.medianSecondsPerSlip+'，前 7 天 '+s.vs7Days.medianSecondsPerSlip+'）</span>';
  }
  document.getElementById('sub').textContent=m.day+'（'+m.weekday+'）营业日 ・ '+m.generatedAt+' 生成 ・ 同一网址每天更新';
  var list=m.issues.map(function(x,i){return {x:x,i:i}}).filter(function(o){return F==='all'||(F==='ask'?o.x.ask:!o.x.ask)});
  var fixedHtml=m.fixed.length?'<div class="tw"><table><tr><th>编号</th><th>问题</th><th class="n">修好前</th><th class="n">修好后</th><th>判断</th></tr>'+
    m.fixed.map(function(f){return '<tr><td>'+esc(f.id)+'</td><td>'+esc(f.title)+'</td><td class="n">'+esc(f.before)+'</td><td class="n">'+esc(f.after)+'</td><td><span class="tag '+(f.verdict==='变好了'?'t-fix':'t-rep')+'">'+esc(f.verdict)+'</span><br><span class="mut" style="font-size:12px">'+esc(f.since)+'</span></td></tr>'}).join('')+'</table></div>':
    '<p class="empty">今天没有</p>';
  var suggHtml=m.standardSuggestions.length?m.standardSuggestions.map(function(g){
    return '<div class="iss"><div class="ih"><b>'+esc(g.title)+'</b><span class="mut" style="font-size:12px">'+esc(g.id)+'</span></div>'+
    '<dl class="kv"><dt>依据</dt><dd>'+esc(g.basis)+(g.slips.length?'<br>样本 '+slips(g.slips):'')+'</dd></dl>'+act(g.id,true)+'</div>'}).join(''):
    '<p class="empty">今天没有</p>';
  document.getElementById('app').innerHTML=
  '<section><h2>① 今日总览 <small>和前 7 个营业日的比</small></h2><div class="kpis">'+
   '<div class="kpi"><div class="l">开单数</div><div class="v">'+num(s.printedCount)+'<small> 单</small></div><div class="d mut">回合 '+num(s.traceCount)+'</div></div>'+
   '<div class="kpi"><div class="l">平均每单</div><div class="v">'+num(s.avgSecondsPerSlip)+'<small> 秒</small></div><div class="d">'+d2+'</div></div>'+
   '<div class="kpi"><div class="l">新发现的问题</div><div class="v">'+newN+'<small> 件</small></div><div class="d mut">'+(contN?'前几天就有 '+contN+' ・ ':'')+'反复出现 '+repN+' ・ 已修好 '+m.fixed.length+'</div></div></div>'+
   '<div><div class="sum">每单中位秒数・最近 '+M.length+' 个营业日（最右＝最新）</div><div class="spark" aria-label="每单中位秒数">'+sparkHtml()+'</div></div>'+
   '<p class="sum" style="margin:0">一句话：'+esc(m.oneLine)+'</p></section>'+
  '<section><h2>② 问题排行榜 <small>按「多花的总秒数」排。要拍板的请点采纳/不采纳</small></h2>'+
   '<div class="filt" id="filt"><button data-f="all" class="'+(F==='all'?'on':'')+'">全部 '+m.issues.length+'</button><button data-f="ask" class="'+(F==='ask'?'on':'')+'">要大王拍板 '+askN+'</button><button data-f="direct" class="'+(F==='direct'?'on':'')+'">可以直接修 '+(m.issues.length-askN)+'</button></div>'+
   '<div style="display:grid;gap:10px">'+(list.length?list.map(function(o){return issue(m,o.x,o.i)}).join(''):'<p class="empty">今天没有</p>')+'</div></section>'+
  '<section><h2>③ 已修好的问题 <small>用新版本的数据核对过</small></h2>'+fixedHtml+'</section>'+
  '<section><h2>④ 给 UX 标准的改动建议 <small>内外场共用・大王点头后写进 UX-STANDARD.md，再转外场 2.2</small></h2>'+suggHtml+'</section>'+
  '<footer><div>数据期间：'+esc(m.day)+' '+esc(s.firstAt)+'〜'+esc(s.lastAt)+'（营业日 1 天）・ 轨迹 '+num(s.traceCount)+' 回合 / 事件 '+(s.eventCount===null?'—':s.eventCount.toLocaleString('en-US'))+' 件</div>'+
   '<div>测试受付（テスト開始）'+num(s.testTraceCount)+' 回合，已排除在统计外</div>'+
   '<div>本次 Claude 用量：读统计结果＋完整轨迹 '+num(m.usage.tracesRead)+' 单 ・ '+esc(m.usage.tokens)+' tokens</div>'+
   '<div>问题台账：docs/ux-findings/LEDGER.md</div></footer>';
  var steps=s.steps,mx=Math.max.apply(null,steps.map(function(x){return x.p90Ms||0}))||1;
  function w(v){return Math.round((v||0)/mx*100)}
  var ref='<div class="tw"><table><tr><th>步骤</th><th class="n">中位数</th><th class="n">P90</th><th style="width:40%">比例（深＝中位数，浅＝P90）</th></tr>'+
   steps.map(function(x){return '<tr><td>'+esc(x.label)+'</td><td class="n">'+sec(x.medianMs)+'</td><td class="n">'+sec(x.p90Ms)+'</td><td><div class="barc"><span style="width:'+w(x.medianMs)+'%"></span><span class="p90" style="width:'+Math.max(0,w(x.p90Ms)-w(x.medianMs))+'%"></span></div></td></tr>'}).join('')+'</table></div>';
  function wait(lab,d){return '<tr><td>'+lab+'</td><td class="n">'+(d?sec(d.medianMs):'—')+'</td><td class="n">'+(d?sec(d.p90Ms):'—')+'</td><td class="n">'+(d?num(d.n):'—')+'</td></tr>'}
  ref+='<div class="tw"><table><tr><th>谁等谁</th><th class="n">中位数</th><th class="n">P90</th><th class="n">发生单数</th></tr>'+
   wait('PC 等 OCR（PC 已备好，客人还在填）',s.pcWaitsOcrMs)+wait('OCR 等 PC（客人已签完，PC 还没收下）',s.ocrWaitsPcMs)+'</table></div>';
  function sec1(ms){return ms===null||ms===undefined?'—':(Math.round(ms/100)/10).toFixed(1)+' 秒'}
  function apiRows(who,a){return a.map(function(x){return '<tr><td>'+who+'</td><td>'+esc(x.name)+'</td><td class="n">'+num(x.count)+'</td><td class="n">'+sec1(x.p90Ms)+'</td><td class="n">'+(x.serverSharePct===null?'—':esc(x.serverSharePct)+'%')+'</td></tr>'}).join('')}
  var apis=(s.slowApis||[]).length+(s.tabletApis||[]).length;
  ref+=apis?'<div class="tw" id="apis"><table><tr><th>端</th><th>最慢的接口</th><th class="n">次数</th><th class="n">P90</th><th class="n">其中服务器</th></tr>'+
   apiRows('PC（只算 1 秒以上）',s.slowApis||[])+apiRows('平板',s.tabletApis||[])+'</table></div>'
   :'<p class="empty" id="apis">接口：今天没有慢的记录</p>';
  document.getElementById('ref').innerHTML=ref;
  var chips=document.querySelectorAll('.hist a');
  for(var i=0;i<chips.length;i++)chips[i].classList.toggle('cur',i===cur);
}
document.addEventListener('click',function(e){
  var c=e.target.closest&&e.target.closest('.hist a');
  if(c){e.preventDefault();cur=Number(c.dataset.i);render();return}
  var f=e.target.closest&&e.target.closest('#filt button');
  if(f){F=f.dataset.f;render();return}
  var b=e.target.closest&&e.target.closest('.act button');
  if(b&&db&&!b.disabled){
    var id=b.parentNode.dataset.id,v=b.dataset.v;
    if(pending[id])return;
    pending[id]=true;errs[id]=false;render();
    var ref=db.collection('decisions').doc(id);
    var p=dec[id]===v?ref.delete():ref.set({value:v,day:M[cur].day,at:new Date().toISOString(),by:uid});
    var wasOn=dec[id]===v;
    // 成功したら手元の選択もすぐ直す（onSnapshot を待つと、その間の 2 回目が取消でなく再保存になる）
    p.then(function(){pending[id]=false;if(wasOn)delete dec[id];else dec[id]=v;render()},function(){pending[id]=false;errs[id]=true;render()});
  }
});
var hasClaude=typeof window.claude!=='undefined'&&window.claude!==null&&typeof window.claude.use==='function';
ready=!hasClaude;
render();
// user と db は並行に取る（user が返らなくても保存はできる。by は取れた時点の uid・取れなければ null）。
// db が DB_WAIT_MS 来なければ「这里不能保存」へ落とす（「连接中…」のまま止めない）
var DB_WAIT_MS=15000;
if(hasClaude){
  Promise.resolve().then(function(){return window.claude.use('user')})
    .then(function(u){return u?u.id():null}).then(function(x){uid=x},function(){uid=null});
  var got=await Promise.race([
    Promise.resolve().then(function(){return window.claude.use('db')}).then(function(d){return d||null},function(){return null}),
    new Promise(function(r){setTimeout(function(){r(null)},DB_WAIT_MS)})
  ]);
  db=got;ready=true;render();
}
if(db){try{db.collection('decisions').onSnapshot(function(snap){
  var n={};snap.docs.forEach(function(d){var x=d.data();if(x&&(x.value==='yes'||x.value==='no'))n[d.id]=x.value});
  dec=n;render();
},function(){db=null;render()})}catch(e){db=null;render()}}
})();`;

export function renderReport(models, { now } = {}) {
  if (!Array.isArray(models) || models.length === 0) throw new Error('報告データが空');
  const used = models.slice(-MAX_DAYS);
  used.forEach((m) => validateReportModel(m));
  const data = used.map(sanitize);
  const last = data[data.length - 1];
  const stamp = now instanceof Date ? now.toISOString() : '';
  const chips = data
    .map((m, i) => `<a class="chip${i === data.length - 1 ? ' cur' : ''}" href="#" data-i="${i}">${esc(chipLabel(m.day))}</a>`)
    .join('');
  return `<title>开单自我诊断日报</title>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="report-generated-at" content="${esc(stamp)}">
<style>${CSS}</style>
<div class="wrap">
  <header>
    <h1>开单自我诊断日报</h1>
    <div class="sub" id="sub">${esc(last.day)}（${esc(last.weekday)}）营业日 ・ ${esc(last.generatedAt)} 生成 ・ 同一网址每天更新</div>
    <div class="hist">${chips}</div>
  </header>
  <div id="app" style="display:grid;gap:16px"></div>
  <details>
    <summary>参考：各步骤耗时・PC 和 OCR 互相等的时间</summary>
    <section style="border:0;padding:0" id="ref"></section>
  </details>
</div>
<script type="application/json" id="report-data">${jsonForScript(data)}</script>
<script>${CLIENT_JS}</script>
`;
}
