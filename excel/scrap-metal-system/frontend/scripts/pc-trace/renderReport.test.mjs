import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { JSDOM } from 'jsdom';
import { setTimeout } from 'node:timers';
import { renderReport, validateReportModel } from './renderReport.mjs';

const base = () => JSON.parse(readFileSync(new URL('./fixtures/report-model.json', import.meta.url), 'utf8'));
const withIssue = (over) => { const m = base(); m.issues[0] = { ...m.issues[0], ...over }; return m; };
const NOW = new Date('2026-10-23T11:31:00Z');

describe('renderReport', () => {
  it('title が先頭・details は折りたたみ・単号と編号が入る', () => {
    const html = renderReport([base()], { now: NOW });
    expect(html.startsWith('<title>开单自我诊断日报</title>')).toBe(true);
    const tags = html.match(/<details[^>]*>/g) ?? [];
    expect(tags.length).toBe(1);
    expect(tags[0]).not.toMatch(/open/);
    expect(html).toContain('101388');
    expect(html).toContain('UX-011');
  });

  it('哨兵: stats の errors / 余分な字段は読まない', () => {
    const m = base();
    m.stats.errors = [{ message: '山田太郎 090-1234-5678 東京都港区' }];
    m.stats.rawName = '山田太郎';
    let html;
    expect(() => { html = renderReport([m], { now: NOW }); }).not.toThrow();
    expect(html).not.toContain('山田太郎');
    expect(html).not.toContain('090-1234-5678');
    expect(html).not.toContain('港区');
  });

  it('転義: タグが生で出ない・</script> が早閉じしない', () => {
    const html = renderReport([withIssue({ where: '<img src=x onerror=alert(1)>' }), ], { now: NOW });
    expect(html).not.toContain('<img src=x');
    const m = withIssue({ what: 'x</script><b>y' });
    const h2 = renderReport([m], { now: NOW });
    expect((h2.match(/<\/script>/g) ?? []).length).toBe((h2.match(/<script/g) ?? []).length);
    expect(h2).not.toContain('x</script>');
  });

  it('8 日に切る・最後が cur', () => {
    const ms = Array.from({ length: 10 }, (_, i) => { const m = base(); m.day = `2026-10-${String(10 + i).padStart(2, '0')}`; return m; });
    const html = renderReport(ms, { now: NOW });
    expect((html.match(/<a class="chip[^"]*"/g) ?? []).length).toBe(8);
    const chips = html.match(/<a class="chip[^"]*"[^>]*>[^<]*<\/a>/g);
    expect(chips[7]).toContain('cur');
    expect(chips[7]).toContain('10/19');
    expect(chips[0]).toContain('10/12');
    expect(chips.filter((c) => c.includes('cur')).length).toBe(1);
  });
});

describe('validateReportModel（隠私の関口）', () => {
  it('合規 fixture は通る', () => { expect(() => validateReportModel(base())).not.toThrow(); });
  it('what に電話', () => { expect(() => validateReportModel(withIssue({ what: '连 090-1234-5678 都打不开' }))).toThrow(); });
  it('10 桁以上の連続数字', () => { expect(() => validateReportModel(withIssue({ evidence: '号 1234567890' }))).toThrow(); });
  it('slips に非単号', () => { expect(() => validateReportModel(withIssue({ slips: ['山田'] }))).toThrow(); });
  it('slips 4 件', () => { expect(() => validateReportModel(withIssue({ slips: ['1', '2', '3', '4'] }))).toThrow(); });
  it('slips 8 桁 hex は可', () => { expect(() => validateReportModel(withIssue({ slips: ['abcdef01'] }))).not.toThrow(); });
  it('fix 201 字', () => { expect(() => validateReportModel(withIssue({ fix: 'あ'.repeat(201) }))).toThrow(); });
  it('fix 200 字は可', () => { expect(() => validateReportModel(withIssue({ fix: 'あ'.repeat(200) }))).not.toThrow(); });
  it('issue の未知字段', () => { expect(() => validateReportModel(withIssue({ customerName: '山田' }))).toThrow(); });
  it('トップの未知字段', () => { const m = base(); m.extra = 'x'; expect(() => validateReportModel(m)).toThrow(); });
  it('kind 不正', () => { expect(() => validateReportModel(withIssue({ kind: '其他' }))).toThrow(); });
  it('status 不正', () => { expect(() => validateReportModel(withIssue({ status: '旧' }))).toThrow(); });
  it('verdict 不正', () => { const m = base(); m.fixed[0].verdict = '谁知道'; expect(() => validateReportModel(m)).toThrow(); });
  it('メール様式', () => { expect(() => validateReportModel(withIssue({ fix: '发给 a@b.co' }))).toThrow(); });
  it('suggestions にも電話は効く', () => { const m = base(); m.standardSuggestions[0].basis = '03-1234-5678'; expect(() => validateReportModel(m)).toThrow(); });
  it('renderReport も内部で検証する', () => { expect(() => renderReport([withIssue({ what: '090-1234-5678' })], { now: NOW })).toThrow(); });
});

describe('全角の関口（NFKC）', () => {
  it('全角の電話', () => { expect(() => validateReportModel(withIssue({ what: '０９０－１２３４－５６７８' }))).toThrow(); });
  it('全角のメール', () => { expect(() => validateReportModel(withIssue({ fix: 'ａ＠ｂ．ｃｏ' }))).toThrow(); });
});

describe('クライアント挙動（jsdom）', () => {
  const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
  const boot = (claude) => {
    const html = renderReport([base()], { now: NOW });
    const dom = new JSDOM(html, { runScripts: 'dangerously', beforeParse(w) { if (claude) w.claude = claude; } });
    return dom;
  };

  it('書込み中の連打は 1 回だけ（保存中…表示）', async () => {
    let sets = 0; let release;
    const db = { collection: () => ({
      onSnapshot: (f) => { f({ docs: [] }); return () => {}; },
      doc: () => ({ set: () => { sets += 1; return new Promise((r) => { release = r; }); }, delete: async () => {} }),
    }) };
    const dom = boot({ use: async (n) => (n === 'db' ? db : { id: async () => 'u1' }) });
    await tick();
    const d = dom.window.document;
    const btn = () => d.querySelector('.act[data-id="UX-009"] button.yes');
    btn().click();
    btn().click();
    expect(sets).toBe(1);
    expect(d.querySelector('.act[data-id="UX-009"] .st').textContent).toBe('保存中…');
    release();
    await tick();
    expect(d.querySelector('.act[data-id="UX-009"] .st').textContent).not.toBe('保存中…');
  });

  it('use が返らなくても先に描画される', async () => {
    const dom = boot({ use: () => new Promise(() => {}) });
    await tick();
    const d = dom.window.document;
    expect(d.querySelectorAll('.iss').length).toBeGreaterThan(0);
    expect(d.querySelector('.act .st').textContent).toBe('连接中…');
    expect(d.querySelector('.act button').disabled).toBe(true);
  });
});

describe('クライアント挙動・終審の修正（jsdom）', () => {
  const tick = (ms = 30) => new Promise((r) => setTimeout(r, ms));
  const boot = (models, claude) => {
    const html = renderReport(models, { now: NOW });
    return new JSDOM(html, { runScripts: 'dangerously', beforeParse(w) { if (claude) w.claude = claude; } });
  };
  const kpiNew = (d) => d.querySelectorAll('.kpi')[2].querySelector('.v').textContent;

  it('最慢的接口: PC と平板を p90 の遅い順に 5 件ずつ・サーバーの割合・無ければ「没有」', async () => {
    const m = base();
    m.stats.slowApis = [
      { path: '/api/slips/:id', method: 'GET', count: 9, p90Ms: 1200 },
      { path: '/api/slips/print', method: 'POST', count: 2, p90Ms: 4000, serverP90Ms: 1500, serverSharePct: 42, withServerMs: 2 },
    ];
    m.stats.tabletApis = Array.from({ length: 6 }, (_, i) => ({ api: `api${i}`, count: i + 1, medianMs: 10, p90Ms: (i + 1) * 300,
      slowCount: 0, failCount: 0, ...(i === 5 ? { serverP90Ms: 900, serverSharePct: 50, withServerMs: 1 } : {}) }));
    const dom = boot([m]); await tick();
    const rows = [...dom.window.document.querySelectorAll('#apis tr')].slice(1).map((r) => [...r.cells].map((c) => c.textContent));
    expect(rows).toEqual([
      ['PC（只算 1 秒以上）', 'POST /api/slips/print', '2', '4.0 秒', '42%'],
      ['PC（只算 1 秒以上）', 'GET /api/slips/:id', '9', '1.2 秒', '—'],
      ['平板', 'api5', '6', '1.8 秒', '50%'], ['平板', 'api4', '5', '1.5 秒', '—'], ['平板', 'api3', '4', '1.2 秒', '—'],
      ['平板', 'api2', '3', '0.9 秒', '—'], ['平板', 'api1', '2', '0.6 秒', '—'],
    ]);
    const none = boot([base()]); await tick();
    expect(none.window.document.querySelector('#apis').textContent).toContain('今天没有');
    // 接口名にも客の資料の門が効く
    const bad = base(); bad.stats.tabletApis = [{ api: '090-1234-5678', count: 1, p90Ms: 1 }];
    expect(() => validateReportModel(bad)).toThrow();
  });

  it('M-4: 前 7 天との差は小数 1 桁（浮動小数の端数を出さない）', async () => {
    const m = base(); m.stats.medianSecondsPerSlip = 90.4; m.stats.vs7Days = { medianSecondsPerSlip: 79.1 };
    const dom = boot([m]); await tick();
    const t = dom.window.document.querySelectorAll('.kpi')[1].textContent;
    expect(t).toContain('▲ 11.3 秒');
    expect(t).not.toMatch(/11\.3\d/);
  });

  it('M-10: 「新」でも 2 日目以降は「第 N 天」を出し、新発見の件数には数えない', async () => {
    const m = base();
    m.issues = [
      { ...m.issues[0], id: 'UX-011', status: '新', days: 1 },
      { ...m.issues[0], id: 'UX-013', status: '新', days: 3 },
      { ...m.issues[0], id: 'UX-014', status: '新', days: 2, first: m.day },
      { ...m.issues[1], id: 'UX-009', status: '反复', days: 4 },
    ];
    const dom = boot([m]); await tick();
    const d = dom.window.document;
    // UX-011（days 1）・UX-014（first が今日）だけが新発見
    expect(kpiNew(d)).toBe('2 件');
    const tagOf = (id) => [...d.querySelectorAll('.iss')].find((x) => x.textContent.includes(id)).querySelector('.t-new, .t-rep').textContent;
    expect(tagOf('UX-011')).toBe('新');
    expect(tagOf('UX-013')).toBe('新・第 3 天');
    expect(tagOf('UX-009')).toBe('反复・第 4 天');
  });

  it('M-10: issues[].first は日付の形だけ通す', () => {
    expect(() => validateReportModel(withIssue({ first: '2026-10-20' }))).not.toThrow();
    expect(() => validateReportModel(withIssue({ first: '昨日' }))).toThrow();
  });

  it('M-6: user が返らなくても db が来れば保存できる', async () => {
    const db = { collection: () => ({ onSnapshot: (f) => { f({ docs: [] }); return () => {}; }, doc: () => ({ set: async () => {}, delete: async () => {} }) }) };
    const dom = boot([base()], { use: (n) => (n === 'db' ? Promise.resolve(db) : new Promise(() => {})) });
    await tick();
    const btn = dom.window.document.querySelector('.act[data-id="UX-009"] button.yes');
    expect(btn.disabled).toBe(false);
  });

  it('M-7: 保存直後（onSnapshot が来る前）に同じ釦を押すと取消になる', async () => {
    const calls = [];
    const db = { collection: () => ({
      onSnapshot: (f) => { f({ docs: [] }); return () => {}; }, // 以後は送ってこない
      doc: () => ({ set: async () => { calls.push('set'); }, delete: async () => { calls.push('delete'); } }),
    }) };
    const dom = boot([base()], { use: async (n) => (n === 'db' ? db : { id: async () => 'u1' }) });
    await tick();
    const d = dom.window.document;
    const btn = () => d.querySelector('.act[data-id="UX-009"] button.yes');
    btn().click(); await tick();
    expect(btn().classList.contains('on')).toBe(true);
    btn().click(); await tick();
    expect(calls).toEqual(['set', 'delete']);
    expect(btn().classList.contains('on')).toBe(false);
  });
});
