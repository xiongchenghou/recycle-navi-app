// 売鉄記録 第 4 便④ 照合リスト。名前は全部架空。
import { describe, expect, it, vi } from 'vitest';
import type { LedgerRow } from './saleLedger';
import { ledgerCounts } from './saleLedger';
import {
  printReconHtml, reconBuyers, reconChecklistHtml, reconPages, reconPrintTitle, reconPrintedAt, reconScopeText, reconTermsText,
} from './saleLedgerReconPrint';

const row = (o: Partial<LedgerRow>): LedgerRow => ({
  key: 'k', date: '2026-11-05', customerId: 1, customerName: '架空金属', slipIds: [1], plates: [], firstName: 'ヘビー', moreNames: 0,
  ourKg: 0, buyerKg: null, diffKg: null, total: 0, statement: null, match: 'none' as LedgerRow['match'], state: 'done', changed: false,
  checkableIds: [], unpostedCount: 0, pay: 'wait', receivableTotal: 100_000, paid: 0, rest: 100_000, dueDate: '2026-12-10',
  dueBasis: null, dueProvisional: false, overdue: false, payments: [], openSlipIds: [1], openSlips: [], originals: null,
  ...o,
} as LedgerRow);

const terms = (id: number) => (id === 1 ? { customerId: 1, closingDay: 20, paymentDay: 10 } : undefined);

describe('reconBuyers', () => {
  it('入金待ちの行だけを載せる（照合前・入金済・旧・記録なしは載らない）', () => {
    const rows = [
      row({ key: 'a' }),
      row({ key: 'b', pay: 'part', paid: 40_000, rest: 60_000 }),
      row({ key: 'c', state: 'wait' }),
      row({ key: 'd', pay: 'paid', rest: 0 }),
      row({ key: 'e', state: 'old' }),
      row({ key: 'f', pay: 'norecord', rest: null }),
    ];
    const b = reconBuyers(rows, terms);
    expect(b).toHaveLength(1);
    expect(b[0].lines.map(l => l.rest)).toEqual([100_000, 60_000]);
    expect(b[0].restSum).toBe(160_000);
    // 画面の「入金待ち」の数と同じ（裁定 263・和画面一致）
    expect(b[0].lines.length).toBe(ledgerCounts(rows).payWait);
  });

  it('買主ごとに分け、買主は名前順・行は売った日の順。onlyBuyer ならその買主だけ', () => {
    const rows = [
      row({ customerId: 2, customerName: 'ン架空', date: '2026-11-03' }),
      row({ customerId: 1, customerName: 'ア架空', date: '2026-11-09' }),
      row({ customerId: 1, customerName: 'ア架空', date: '2026-11-02', overdue: true }),
    ];
    const b = reconBuyers(rows, terms);
    expect(b.map(x => x.name)).toEqual(['ア架空', 'ン架空']);
    expect(b[0].lines.map(l => l.date)).toEqual(['2026-11-02', '2026-11-09']);
    expect(b[0].overdueCount).toBe(1);
    expect(b[0].terms).toBe('締め日 20日 ／ 支払日 10日');
    expect(b[1].terms).toBe('条件未設定');
    expect(reconBuyers(rows, terms, 2).map(x => x.customerId)).toEqual([2]);
  });

  it('品名は「いちばん上 他N」・金額は売掛金の額と入金済', () => {
    const [b] = reconBuyers([row({ firstName: '新断', moreNames: 2, receivableTotal: 188_100, paid: 100_000, rest: 88_100 })], terms);
    expect(b.lines[0]).toMatchObject({ label: '新断 他2', total: 188_100, paid: 100_000, rest: 88_100 });
  });

  it('入金待ちが無ければ空（紙を出さない）', () => {
    expect(reconBuyers([row({ pay: 'paid', rest: 0 })], terms)).toEqual([]);
  });
});

describe('reconTermsText', () => {
  it('31 は末日・片方だけは未設定', () => {
    expect(reconTermsText({ customerId: 1, closingDay: 31, paymentDay: 31 })).toBe('締め日 末日 ／ 支払日 末日');
    expect(reconTermsText({ customerId: 1, closingDay: 31, paymentDay: null })).toBe('条件未設定');
  });
});

describe('reconPages', () => {
  it('行が多い買主は続きの頁へ。買主が変われば頁も変わる', () => {
    const many = Array.from({ length: 30 }, (_, i) => row({ key: `m${i}`, customerId: 1, customerName: 'ア架空' }));
    const pages = reconPages(reconBuyers([...many, row({ customerId: 2, customerName: 'イ架空' })], terms), 24);
    expect(pages.map(p => [p.buyer.name, p.page, p.pages, p.lines.length])).toEqual([
      ['ア架空', 1, 2, 24], ['ア架空', 2, 2, 6], ['イ架空', 1, 1, 1]]);
  });

  it('最後の頁は合計と確認者の欄のぶん 2 行少ない（A4 で 24 行＋確認者がはみ出した）', () => {
    const n = (k: number) => reconPages(reconBuyers(Array.from({ length: k }, (_, i) => row({ key: `n${i}` })), terms), 24)
      .map(p => p.lines.length);
    expect(n(22)).toEqual([22]);
    expect(n(23)).toEqual([22, 1]);
    expect(n(24)).toEqual([23, 1]);
    expect(n(46)).toEqual([24, 22]);
    expect(n(47)).toEqual([24, 22, 1]);
    expect(n(0)).toEqual([]);
  });
});

describe('reconChecklistHtml', () => {
  it('期日超過に ※・仮の期日に「仮」・合計は最後の頁だけ・名前は逃がす', () => {
    const many = Array.from({ length: 25 }, (_, i) => row({ key: `m${i}`, customerName: '<架空&商事>', dueProvisional: i === 24, overdue: i === 0, dueDate: '2026-11-30' }));
    const html = reconChecklistHtml(reconPages(reconBuyers(many, terms), 24), '2026-11-21 10:32', '2026年11月の入金待ち', 't');
    expect(html).toContain('&lt;架空&amp;商事&gt; 御中（1/2）');
    expect(html).not.toContain('<架空&商事>');
    expect(html).toContain('<b>※</b>11/30');
    expect(html).toContain('仮 11/30');
    expect(html.match(/<tfoot>/g)).toHaveLength(1);
    expect(html.match(/確認者/g)).toHaveLength(1);
    expect(html.match(/class="box"/g)).toHaveLength(25);
    expect(html).toContain('合計 25 件');
    expect(html).toContain('¥2,500,000');
  });
});

describe('金額の欄（紙の金額は「…」で切らない）', () => {
  it('99,999,999 までは普通の字・1 億以上の欄だけ字を小さくする（A4 実測）', () => {
    const html = reconChecklistHtml(reconPages(reconBuyers([
      row({ key: 'a', receivableTotal: 99_999_999, rest: 99_999_999 }),
      row({ key: 'b', receivableTotal: 100_000_000, rest: 100_000_000 }),
    ], terms)), 'x', 'y', 't');
    expect(html).toContain('<td class="r">99,999,999</td>');
    expect(html).toContain('<td class="r tight">100,000,000</td>');
    // 合計 199,999,999 も小さい字で 2 欄（税込合計・残）
    expect(html.match(/<td class="r tight">199,999,999<\/td>/g)).toHaveLength(2);
  });
});

describe('紙の頭と名前', () => {
  it('期間・絞り込み・検索を言う', () => {
    expect(reconScopeText({ year: 2026, month: 11 }, false, false)).toBe('2026年11月の入金待ち');
    expect(reconScopeText({ fiscalYear: 2026 }, true, false)).toBe('2026年度の入金待ち（絞り込み中）');
    expect(reconScopeText({}, false, true)).toBe('検索の結果の入金待ち');
    expect(reconPrintTitle('2026-11-21')).toBe('売掛金照合リスト_20261121');
    expect(reconPrintedAt(new Date(2026, 10, 1, 9, 5))).toBe('2026-11-01 09:05');
  });
});

describe('printReconHtml', () => {
  it('iframe に入れて刷り、タブの名前は戻す', async () => {
    const print = vi.fn(); const focus = vi.fn();
    const listeners: Record<string, () => void> = {};
    const frame = { setAttribute: vi.fn(), style: { cssText: '' }, remove: vi.fn(), srcdoc: '', onload: null as null | (() => void),
      contentWindow: { print, focus, addEventListener: (n: string, f: () => void) => { listeners[n] = f; } } };
    const doc = { title: '元', createElement: () => frame, body: { appendChild: () => { frame.onload?.(); } } } as unknown as Document;
    let titleAtPrint = '';
    print.mockImplementation(() => { titleAtPrint = doc.title; });
    await printReconHtml('<p>x</p>', '売掛金照合リスト_20261121', doc);
    expect(frame.srcdoc).toBe('<p>x</p>');
    expect(titleAtPrint).toBe('売掛金照合リスト_20261121');
    expect(doc.title).toBe('元');
    listeners.afterprint();
    expect(frame.remove).toHaveBeenCalledTimes(1);
  });
});
