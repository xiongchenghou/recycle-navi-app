import { describe, expect, it } from 'vitest';
import type { HistoryChange, HistoryEvent } from '../api/salesRecords';
import { jaJP } from '../i18n/locales/ja-JP';
import { enUS } from '../i18n/locales/en-US';
import { zhCN } from '../i18n/locales/zh-CN';
import { historyLines, type HistoryFormat } from './saleLedgerHistory';
import type { LedgerPayment } from './saleLedger';

const f: HistoryFormat = { kg: v => v.toFixed(1), price: v => String(v), yen: v => `¥${v}`, lineName: (n, l) => `${n}#${l}` };

const pay = (over: Partial<LedgerPayment> = {}): LedgerPayment => ({
  paymentId: 1, paymentDate: '2026-11-10', method: 'BANK_TRANSFER', allocated: 539759, amount: 539759, operatorName: '事務', notes: null, slipIds: [10], ...over,
});

describe('historyLines（仕切の経緯）', () => {
  it('後端の経緯（仕切書の合計を含む）と入金を古い順に混ぜ、入金はその日の終わりに置く', () => {
    const events: HistoryEvent[] = [
      { kind: 'audit', at: '2026-11-09T10:12:00', action: 'CREATE', slipId: 10, slipNo: 100512, by: 'op' },
      { kind: 'statement', at: '2026-11-10T16:02:00', total: 539759, by: 'admin' },
      { kind: 'correct', at: '2026-11-10T16:05:00', slipId: 10, slipNo: 100512, by: 'admin', saves: 3, known: true,
        changes: [{ kind: 'removed', name: 'アルミ缶', kg: 141 }, { kind: 'price', name: 'アルミ缶', from: 210, to: 212 }] },
      { kind: 'audit', at: '2026-11-10T16:06:00', action: 'SALE_CHECK', slipId: 10, slipNo: 100512, by: 'admin' },
    ];
    const out = historyLines(events, { payments: [pay({ paymentDate: '2026-11-10' })] }, f);
    expect(out.map(l => l.key)).toEqual([
      'saleLedger.audit.create', 'saleLedger.hist.statement', 'saleLedger.hist.correct', 'saleLedger.audit.check', 'saleLedger.hist.payment',
    ]);
    expect(out[2].details).toEqual([
      { key: 'saleLedger.hist.removed', vars: { name: 'アルミ缶', kg: '141.0' } },
      { key: 'saleLedger.hist.price', vars: { name: 'アルミ缶', from: '210', to: '212' } },
    ]);
    expect(out[0].when).toBe('11/9 10:12');
    expect(out[4].when).toBe('11/10');
  });

  it('直す前が分からない訂正は「分からない」と書き、差が 0 なら「元に戻した」と書く（空の差を「変えていない」と読ませない）', () => {
    const out = historyLines([
      { kind: 'correct', at: '2026-11-10T16:05:00', slipId: 10, slipNo: 1, saves: 1, known: false, changes: [] },
      { kind: 'correct', at: '2026-11-10T17:05:00', slipId: 10, slipNo: 1, saves: 2, known: true, changes: [] },
    ], { payments: [] }, f);
    expect(out.map(l => l.key)).toEqual(['saleLedger.hist.correctUnknown', 'saleLedger.hist.correctReverted']);
  });

  it('同じ品名が 2 行ある変更は行番号を添え、うちは元の品名を持つ', () => {
    const out = historyLines([{ kind: 'correct', at: '2026-11-10T16:05:00', slipId: 10, slipNo: 1, saves: 1, known: true,
      changes: [{ kind: 'gross', name: 'H2', line: 2, from: 8420, to: 8380 }, { kind: 'split', name: 'H3', parent: 'H2', kg: 300 }] }],
    { payments: [] }, f);
    expect(out[0].details).toEqual([
      { key: 'saleLedger.hist.gross', vars: { name: 'H2#2', from: '8420.0', to: '8380.0' } },
      { key: 'saleLedger.hist.split', vars: { name: 'H3', parent: 'H2', kg: '300.0' } },
    ]);
  });

  it('入金の一部だけこの仕切へ充てたら、総額と充てた額を両方書く', () => {
    const out = historyLines([], { payments: [pay({ amount: 800000, allocated: 539759 })] }, f);
    expect(out[0]).toMatchObject({ key: 'saleLedger.hist.paymentPart', vars: { yen: '¥800000', part: '¥539759', method: 'BANK_TRANSFER' } });
  });

  it('振込手数料として締めた（261③）は監査の 1 行で「誰・いつ・額」を言い、入金の行には重ねない（線主 11-13）', () => {
    const out = historyLines([
      { kind: 'audit', at: '2026-11-13T10:02:00', action: 'SALE_PAYMENT_FEE', slipId: 10, slipNo: 100512, by: 'admin1', fee: 1320 },
    ], { payments: [pay({ amount: 118580, allocated: 118580, fee: 1320 })] }, f);
    const fee = out.find(l => l.key === 'saleLedger.audit.paymentFee');
    expect(fee).toMatchObject({ vars: { no: 100512, yen: '¥1320' }, by: 'admin1' });
    expect(fee?.when).toContain('10:02');
    expect(out.find(l => l.key === 'saleLedger.hist.payment')?.details).toEqual([]);
    // 入金を取り消した後も額は監査が持つので、額つきの 1 行の後に取り消しの 1 行が続く（線主 11-13 追記）
    const voided = historyLines([
      { kind: 'audit', at: '2026-11-13T10:02:00', action: 'SALE_PAYMENT_FEE', slipId: 10, slipNo: 100512, by: 'admin1', fee: 1320 },
      { kind: 'audit', at: '2026-11-13T11:00:00', action: 'SALE_PAYMENT_VOID', slipId: 10, slipNo: 100512, by: 'admin1' },
    ], { payments: [] }, f);
    expect(voided.map(l => l.key)).toEqual(['saleLedger.audit.paymentFee', 'saleLedger.audit.paymentVoid']);
    expect(voided[0].vars).toEqual({ no: 100512, yen: '¥1320' });
    // 額が読めない行（new_data が壊れている等）だけは、額を言わずに締めた事実だけ
    const unread = historyLines([
      { kind: 'audit', at: '2026-11-13T10:02:00', action: 'SALE_PAYMENT_FEE', slipId: 10, slipNo: 100512, by: 'admin1' },
    ], { payments: [] }, f);
    expect(unread[0]).toMatchObject({ key: 'saleLedger.audit.paymentFeeNoYen', vars: { no: 100512 }, by: 'admin1' });
  });

  it('配分を直した（線主 11-16）は 1 行で「いつの入金を・前 → 後」。額は監査の new_data・取り消した後も残る', () => {
    const realloc = {
      paymentId: 5, amount: 29340, paymentDate: '2026-11-12', method: 'BANK_TRANSFER',
      before: [{ slipId: 10, slipNo: 100512, date: '2026-11-01', shipmentId: 1, amount: 29340, fee: 660 }],
      after: [{ slipId: 11, slipNo: 100530, date: '2026-11-02', shipmentId: 2, amount: 20000 }, { slipId: 12, slipNo: 100531, date: '2026-11-02', shipmentId: 3, amount: 9340 }],
    };
    const out = historyLines([
      { kind: 'audit', at: '2026-11-16T10:02:00', action: 'SALE_PAYMENT_REALLOC', slipId: 10, slipNo: 100512, by: 'admin1', realloc },
      { kind: 'audit', at: '2026-11-16T11:00:00', action: 'SALE_PAYMENT_VOID', slipId: 10, slipNo: 100512, by: 'admin1' },
    ], { payments: [] }, f);
    expect(out[0]).toMatchObject({ key: 'saleLedger.audit.paymentRealloc', vars: { date: '11/12', yen: '¥29340', method: 'BANK_TRANSFER' }, by: 'admin1' });
    expect(out[0].details).toEqual([
      { key: 'saleLedger.hist.reallocBeforeFee', vars: { no: 100512, yen: '¥29340', fee: '¥660' } },
      { key: 'saleLedger.hist.reallocAfter', vars: { no: 100530, yen: '¥20000' } },
      { key: 'saleLedger.hist.reallocAfter', vars: { no: 100531, yen: '¥9340' } },
    ]);
    expect(out[1].key).toBe('saleLedger.audit.paymentVoid');
    // new_data が読めない行は「直した」事実だけ（伝票番号で言う）
    const unread = historyLines([{ kind: 'audit', at: '2026-11-16T10:02:00', action: 'SALE_PAYMENT_REALLOC', slipId: 10, slipNo: 100512, by: 'admin1' }], { payments: [] }, f);
    expect(unread[0]).toMatchObject({ key: 'saleLedger.audit.paymentReallocNoYen', vars: { no: 100512 }, details: [] });
  });

  it('税理士資料の版は年月と版で書き、年をまたぐ経緯は年も出す', () => {
    const out = historyLines([
      { kind: 'audit', at: '2026-12-28T09:00:00', action: 'CREATE', slipId: 10, slipNo: 1 },
      { kind: 'taxReport', at: '2027-01-05T10:00:00', yearMonth: '2026-12', version: 2 },
    ], { payments: [] }, f);
    expect(out[1]).toMatchObject({ key: 'saleLedger.hist.taxReport', vars: { year: '2026', month: 12, version: 2 }, when: '2027/1/5 10:00' });
    expect(out[0].when).toBe('2026/12/28 09:00');
  });

  it('税抜⇄税込の切り替えは変えた後の区分で文を選ぶ', () => {
    const out = historyLines([{ kind: 'correct', at: '2026-11-10T16:05:00', slipId: 10, slipNo: 1, saves: 1, known: true,
      changes: [{ kind: 'taxMode', name: 'H2', mode: 'INCL' }, { kind: 'taxMode', name: 'H3', mode: 'EXCL' }] }], { payments: [] }, f);
    expect(out[0].key).toBe('saleLedger.hist.correct');
    expect(out[0].details).toEqual([
      { key: 'saleLedger.hist.taxModeIncl', vars: { name: 'H2' } },
      { key: 'saleLedger.hist.taxModeExcl', vars: { name: 'H3' } },
    ]);
  });

  it('知らない操作も捨てずに出す', () => {
    const out = historyLines([{ kind: 'audit', at: '2026-11-10T16:05:00', action: 'SOMETHING_NEW', slipId: 10, slipNo: 7 }], { payments: [] }, f);
    expect(out[0]).toMatchObject({ key: 'saleLedger.hist.other', vars: { no: 7, action: 'SOMETHING_NEW' } });
  });
});

describe('経緯の文は 3 語とも在り、差し込む値を全部持つ', () => {
  const KINDS: HistoryChange['kind'][] = ['removed', 'added', 'split', 'rename', 'gross', 'empty', 'dust', 'deduction', 'price', 'taxMode'];
  const all = historyLines([
    { kind: 'audit', at: '2026-11-10T09:00:00', action: 'CREATE', slipId: 1, slipNo: 1 },
    { kind: 'audit', at: '2026-11-10T09:01:00', action: 'UNKNOWN_X', slipId: 1, slipNo: 1 },
    { kind: 'correct', at: '2026-11-10T09:02:00', slipId: 1, slipNo: 1, saves: 1, known: true,
      changes: [...KINDS.map(kind => ({ kind, name: 'H2', line: 2, from: 1, to: 2, kg: 3, fromName: '新断', parent: 'H1', mode: 'INCL' as const })),
        { kind: 'taxMode', name: 'H2', mode: 'EXCL' }] },
    { kind: 'correct', at: '2026-11-10T09:03:00', slipId: 1, slipNo: 1, saves: 1, known: false, changes: [] },
    { kind: 'correct', at: '2026-11-10T09:04:00', slipId: 1, slipNo: 1, saves: 1, known: true, changes: [] },
    { kind: 'statement', at: '2026-11-10T09:05:00', total: 1 },
    { kind: 'taxReport', at: '2026-11-10T09:06:00', yearMonth: '2026-11', version: 1 },
    { kind: 'original', at: '2026-11-10T09:07:00', count: 2, by: 'admin' },
    { kind: 'originalRetired', at: '2026-11-10T09:08:00', reason: '写りが悪い', replaced: true, by: 'admin' },
    { kind: 'originalRetired', at: '2026-11-10T09:09:00', reason: '別の仕切の紙', by: 'admin' },
    { kind: 'document', at: '2026-11-10T09:10:00', version: 1, by: 'admin' },
  ], { payments: [pay(), pay({ paymentId: 2, amount: 2, allocated: 1 })] }, f);
  const used = all.flatMap(l => [{ key: l.key, vars: l.vars }, ...l.details]);

  it('売上明細書: 版を付けて出した時だけ 1 行（宛先は言わない —— 版は買主用・社内用で共通）', () => {
    const out = historyLines([{ kind: 'document', at: '2026-11-12T09:40:00', version: 2, by: 'admin' }], { payments: [] }, f);
    expect(out.map(l => [l.key, l.vars])).toEqual([['saleLedger.hist.document', { version: 2 }]]);
  });

  it('原本: 取り込みは枚数つき・取り下げは「差し替えた」と「取り下げた」を言い分け、理由が空なら「—」', () => {
    const out = historyLines([
      { kind: 'original', at: '2026-11-12T09:05:00', count: 3, by: 'admin' },
      { kind: 'originalRetired', at: '2026-11-12T09:10:00', reason: ' 写りが悪い ', replaced: true, by: 'admin' },
      { kind: 'originalRetired', at: '2026-11-12T09:20:00', reason: '', by: 'admin' },
    ], { payments: [] }, f);
    expect(out.map(l => [l.key, l.vars])).toEqual([
      ['saleLedger.hist.original', { count: 3 }],
      ['saleLedger.hist.originalReplaced', { reason: '写りが悪い' }],
      ['saleLedger.hist.originalRetired', { reason: '—' }],
    ]);
    expect(out[0].by).toBe('admin');
    expect(out[0].when).toBe('11/12 09:05');
  });

  it('母数: 文の種類を全部通った（空振りで緑にしない）', () => {
    expect(new Set(used.map(u => u.key)).size).toBeGreaterThanOrEqual(KINDS.length + 11);
  });

  for (const [name, msgs] of [['ja-JP', jaJP], ['en-US', enUS], ['zh-CN', zhCN]] as const) {
    it(`${name}: 鍵が在り、{…} が全部埋まる`, () => {
      const dict = msgs as Record<string, string>;
      for (const u of used) {
        const text = dict[u.key];
        expect(text, u.key).toBeTypeOf('string');
        for (const m of text.matchAll(/\{(\w+)\}/g)) expect(u.vars, `${name}:${u.key} の {${m[1]}}`).toHaveProperty(m[1]);
      }
      for (const m of ['BANK_TRANSFER', 'CASH', 'CHECK', 'OFFSET', 'OTHER']) expect(dict[`saleLedger.pay.method.${m}`], m).toBeTypeOf('string');
      for (const k of ['title', 'loading', 'failed', 'retry', 'none', 'lineName']) expect(dict[`saleLedger.hist.${k}`], k).toBeTypeOf('string');
    });
  }
});
