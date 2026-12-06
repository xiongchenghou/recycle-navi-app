// 売鉄記録 v7 第 2 便（入金・旧い未照合・何を直したか）。名前・車番は全部架空。
import { describe, expect, it } from 'vitest';
import type { DueBasis, InspectionItem, InspectionReceivable, InspectionSlip } from '../api/salesRecords';
import { fromSlipItems, groupSlips, type DraftLine } from './saleInspection';
import {
  allocationPreview, buyerSummaries, describeChanges, ledgerCounts, payableRows, ledgerFilterHit, ledgerPill, ledgerRestSum, ledgerRow, nextOpenKey, paymentSpread, sortLedgerRows, auditSentenceKey,
  RECEIVABLES_BATCH, chunksOf, paymentOutcomeUncertain,
  dueTitleKey, isProvisionalDue, overdueWordsKey, payButtonFace, spreadGroupCount, termsUnsetKey,
  type PayState,
} from './saleLedger';

const item = (o: Partial<InspectionItem> = {}): InspectionItem => ({
  id: 1, lineNo: 1, productId: 10, productName: '架空新断', grossWeight: 5210, emptyWeight: 2980, dustRate: 0,
  dustDeduction: 0, weightDeduction: 20, netWeight: 2210, unitPrice: 50, priceTaxMode: 'EXCL', amount: 110500,
  unit: 'kg', splitOfLineNo: null, ...o,
});
const recv = (o: Partial<InspectionReceivable> = {}): InspectionReceivable => ({
  shipmentId: 501, shipmentNo: 'SH-1', total: 121550, paid: 0, dueDate: '2026-12-10', status: 'awaiting_payment',
  invoiced: false, payments: [], ...o,
});
const slip = (o: Partial<InspectionSlip> = {}): InspectionSlip => ({
  slipId: 1, slipNo: 91201, transactionDate: '2026-11-04T10:00:00', customerId: 7, customerName: '架空メタル商会',
  plateNo: '1234', status: 'PRINTED', version: 3, taxRate: 10, taxAmount: 11050, totalAmount: 121550, inSales: true,
  legacy: false, lock: null, checkedAt: null, checkedBy: null, baselineJson: null, items: [item()], receivable: recv(), ...o,
});
const CTX = { ledgerStart: '2026-11-01', today: '2026-11-11' };
const rowOf = (list: InspectionSlip[], statement: number | null = null, ctx = CTX) => {
  const g = groupSlips(list)[0];
  const lines = new Map(list.map(s => [s.slipId, fromSlipItems(s.items)]));
  return ledgerRow(g, id => lines.get(id), statement, ctx);
};
const checked = { checkedAt: '2026-11-05T09:00:00', checkedBy: '架空' };

describe('旧・未照合（11-01 より前の仕切待ちは数えない）', () => {
  it('11-01 より前で仕切待ち・差額ありの組は old', () => {
    expect(rowOf([slip({ transactionDate: '2026-10-31T10:00:00' })]).state).toBe('old');
    expect(rowOf([slip({ transactionDate: '2026-10-31T10:00:00' })], 100).state).toBe('old');
  });
  it('11-01 当日からは従来どおり wait', () => {
    expect(rowOf([slip({ transactionDate: '2026-11-01T08:00:00' })]).state).toBe('wait');
  });
  it('旧くても確定・錠・売上外はそのまま（old は「未照合」だけ）', () => {
    expect(rowOf([slip({ transactionDate: '2026-10-20T10:00:00', ...checked })]).state).toBe('done');
    expect(rowOf([slip({ transactionDate: '2026-10-20T10:00:00', lock: 'RECEIVED' })]).state).toBe('locked');
    expect(rowOf([slip({ transactionDate: '2026-10-20T10:00:00', inSales: false })]).state).toBe('unposted');
  });
  it('old はどの数にも入らない・次の組にも選ばれない（開けば直せる）', () => {
    const old = rowOf([slip({ transactionDate: '2026-10-31T10:00:00' })]);
    const counts = ledgerCounts([old]);
    expect(counts.wait).toBe(0);
    expect(counts.diff).toBe(0);
    expect(counts.payWait).toBe(0);
    expect(counts.all).toBe(1);
    expect(nextOpenKey([old], null)).toBeNull();
    expect(old.checkableIds).toEqual([1]);
  });
  it('起点が渡されなければ（旧い後端）全部を数える', () => {
    expect(rowOf([slip({ transactionDate: '2026-10-31T10:00:00' })], null, { ledgerStart: '', today: '2026-11-11' }).state).toBe('wait');
  });
});

describe('入金の状態', () => {
  it('売掛金が無ければ none（「未収」と書かない）', () => {
    expect(rowOf([slip({ receivable: null })]).pay).toBe('none');
  });
  it('11-01 からで 1 円も入っていなければ wait・残は確定額', () => {
    const r = rowOf([slip({ ...checked })]);
    expect(r.pay).toBe('wait');
    expect(r.rest).toBe(121550);
  });
  it('旧い伝票で入金の記録が無ければ norecord（未収と言わない）', () => {
    const r = rowOf([slip({ transactionDate: '2026-10-14T10:00:00', ...checked })]);
    expect(r.pay).toBe('norecord');
    expect(r.rest).toBeNull();
  });
  it('一部・全部', () => {
    expect(rowOf([slip({ receivable: recv({ paid: 21550 }) })]).pay).toBe('part');
    expect(rowOf([slip({ receivable: recv({ paid: 21550 }) })]).rest).toBe(100000);
    expect(rowOf([slip({ receivable: recv({ paid: 121550 }) })]).pay).toBe('paid');
    expect(rowOf([slip({ receivable: recv({ paid: 121550 }) })]).rest).toBe(0);
  });
  it('2 台の組は足し、入金予定日は残っている伝票のいちばん早い日', () => {
    const r = rowOf([
      slip({ receivable: recv({ paid: 121550, dueDate: '2026-11-05' }) }),
      slip({ slipId: 2, slipNo: 91202, receivable: recv({ shipmentId: 502, total: 50000, dueDate: '2026-12-10' }) }),
      slip({ slipId: 3, slipNo: 91203, receivable: recv({ shipmentId: 503, total: 30000, dueDate: '2026-11-30' }) }),
    ]);
    expect(r.receivableTotal).toBe(201550);
    expect(r.paid).toBe(121550);
    expect(r.pay).toBe('part');
    expect(r.dueDate).toBe('2026-11-30');
    expect(r.openSlipIds).toEqual([2, 3]);
  });
  it('期日を過ぎて残っていれば overdue・払い終われば期日超過にしない', () => {
    expect(rowOf([slip({ receivable: recv({ dueDate: '2026-11-10' }) })]).overdue).toBe(true);
    expect(rowOf([slip({ receivable: recv({ dueDate: '2026-11-11' }) })]).overdue).toBe(false);
    expect(rowOf([slip({ receivable: recv({ dueDate: '2026-11-10', paid: 121550 }) })]).overdue).toBe(false);
    expect(rowOf([slip({ transactionDate: '2026-10-01T10:00:00', receivable: recv({ dueDate: '2026-10-31' }) })]).overdue).toBe(false);
  });
  it('入金は 1 回を 1 行にまとめ、充てた額は足す', () => {
    const p = { paymentId: 9, paymentDate: '2026-11-08', method: 'BANK_TRANSFER', amount: 150000, operatorName: '架空', notes: null };
    const r = rowOf([
      slip({ receivable: recv({ paid: 121550, payments: [{ ...p, allocated: 121550 }] }) }),
      slip({ slipId: 2, slipNo: 91202, receivable: recv({ shipmentId: 502, total: 50000, paid: 28450, payments: [{ ...p, allocated: 28450 }] }) }),
    ]);
    expect(r.payments).toHaveLength(1);
    expect(r.payments[0].allocated).toBe(150000);
  });
  it('振込手数料として締めた分（261③）は入金と同じ 1 行に足し、組は払い終えた（入金の額と手数料を分けて持つ）', () => {
    const p = { paymentId: 9, paymentDate: '2026-11-13', method: 'BANK_TRANSFER', amount: 170230, operatorName: '架空', notes: '振込手数料 ¥1,320' };
    const r = rowOf([
      slip({ receivable: recv({ paid: 121550, payments: [{ ...p, allocated: 121550, fee: 0 }] }) }),
      slip({ slipId: 2, slipNo: 91202, receivable: recv({ shipmentId: 502, total: 50000, paid: 50000, payments: [{ ...p, allocated: 48680, fee: 1320 }] }) }),
    ]);
    expect(r.pay).toBe('paid');
    expect(r.rest).toBe(0);
    expect(r.payments).toHaveLength(1);
    expect(r.payments[0]).toMatchObject({ allocated: 170230, fee: 1320 });
  });
});

describe('入金の絞り・札・並び', () => {
  const done = rowOf([slip({ ...checked })]);
  const part = rowOf([slip({ slipId: 2, customerId: 8, ...checked, receivable: recv({ paid: 1000 }) })]);
  const paid = rowOf([slip({ slipId: 3, customerId: 9, lock: 'RECEIVED', receivable: recv({ paid: 121550 }) })]);
  const late = rowOf([slip({ slipId: 4, customerId: 10, transactionDate: '2026-11-02T10:00:00', ...checked, receivable: recv({ dueDate: '2026-11-09' }) })]);
  const waiting = rowOf([slip({ slipId: 5, customerId: 11 })]);
  const oldDone = rowOf([slip({ slipId: 6, customerId: 12, transactionDate: '2026-10-02T10:00:00', ...checked })]);

  it('入金待ちは確定した組で残があるものだけ（仕切待ち・旧い記録なしは入れない）', () => {
    expect(ledgerFilterHit(done, 'payWait')).toBe(true);
    expect(ledgerFilterHit(part, 'payWait')).toBe(true);
    expect(ledgerFilterHit(late, 'payWait')).toBe(true);
    expect(ledgerFilterHit(paid, 'payWait')).toBe(false);
    expect(ledgerFilterHit(waiting, 'payWait')).toBe(false);
    expect(ledgerFilterHit(oldDone, 'payWait')).toBe(false);
    expect(ledgerFilterHit(paid, 'paid')).toBe(true);
    expect(ledgerFilterHit(done, 'paid')).toBe(false);
  });
  it('入金待ちの残の合計', () => {
    expect(ledgerRestSum([done, part, paid, late, waiting, oldDone])).toBe(121550 + 120550 + 121550);
  });
  it('確定した組の札は入金で言う・期日超過は赤', () => {
    expect(ledgerPill(done)).toBe('payWait');
    expect(ledgerPill(part)).toBe('part');
    expect(ledgerPill(paid)).toBe('paid');
    expect(ledgerPill(late)).toBe('overdue');
    expect(ledgerPill(waiting)).toBe('wait');
    expect(ledgerPill(oldDone)).toBe('done');
    expect(ledgerPill(rowOf([slip({ transactionDate: '2026-10-02T10:00:00' })]))).toBe('old');
  });
  it('入金待ちで絞ったら期日超過が上・あとは期日の早い順（他の絞りは並びを変えない）', () => {
    const list = [done, part, late];
    expect(sortLedgerRows(list, 'payWait').map(r => r.key)).toEqual([late.key, done.key, part.key]);
    expect(sortLedgerRows(list, 'all')).toBe(list);
  });
});

describe('describeChanges（行の「差 −141」が何を直したかを言う）', () => {
  const baseline = JSON.stringify([
    { productName: '架空新断', netWeight: 2210, unitPrice: 50, amount: 110500 },
    { productName: '架空アルミ缶', netWeight: 141, unitPrice: 120, amount: 16920 },
  ]);
  const cur = (edit: (l: DraftLine[]) => DraftLine[]) => edit(fromSlipItems([item()]));

  it('消した行は「削除」で品名と kg', () => {
    expect(describeChanges(baseline, cur(l => l))).toEqual([{ kind: 'removed', name: '架空アルミ缶', kg: 141 }]);
  });
  it('kg・単価を直した行はその前後', () => {
    const base1 = JSON.stringify([{ productName: '架空新断', netWeight: 2250, unitPrice: 48, amount: 108000 }]);
    expect(describeChanges(base1, cur(l => l))).toEqual([
      { kind: 'kg', name: '架空新断', from: 2250, to: 2210 },
      { kind: 'price', name: '架空新断', from: 48, to: 50 },
    ]);
  });
  it('足した行は「追加」・うちで抜いた行は「うち」', () => {
    const base1 = JSON.stringify([{ productName: '架空新断', netWeight: 2210, unitPrice: 50, amount: 110500 }]);
    const added = cur(l => [...l, { ...l[0], key: 'n1', itemId: null, name: '架空ダライ粉', gross: 300, empty: 0, ded: 0 }]);
    expect(describeChanges(base1, added)).toEqual([{ kind: 'added', name: '架空ダライ粉', kg: 300 }]);
    const split = cur(l => [l[0], { ...l[0], key: 'n2', itemId: null, name: '架空雑品', w: 40, ded: 0, splitOf: l[0].key }]);
    expect(describeChanges(base1, split)).toEqual([
      { kind: 'kg', name: '架空新断', from: 2210, to: 2170 },
      { kind: 'split', name: '架空雑品', kg: 40 },
    ]);
  });
  it('写しが無ければ（一度も直していない）空', () => {
    expect(describeChanges(null, cur(l => l))).toEqual([]);
  });
});

describe('買主ごと・入金の充て方の見通し', () => {
  const a1 = rowOf([slip({ ...checked })]);
  const a2 = rowOf([slip({ slipId: 2, transactionDate: '2026-11-06T10:00:00', receivable: recv({ shipmentId: 502, total: 50000 }) })]);
  const a3 = rowOf([slip({ slipId: 3, transactionDate: '2026-10-06T10:00:00', ...checked, receivable: recv({ shipmentId: 503, total: 30000 }) })]);
  const b1 = rowOf([slip({ slipId: 4, customerId: 8, customerName: '架空鋼業', lock: 'RECEIVED', receivable: recv({ shipmentId: 504, paid: 121550 }) })]);

  it('買主ごとに確定額・入金済・残・仕切待ちを数える（残は入金待ちだけ・旧い記録なしは入れない）', () => {
    const list = buyerSummaries([a1, a2, a3, b1]);
    expect(list.map(b => b.customerId)).toEqual([7, 8]);
    const a = list[0];
    expect(a.confirmed).toBe(121550 * 2);
    expect(a.paid).toBe(0);
    expect(a.rest).toBe(121550);
    expect(a.waiting).toBe(1);
    expect(a.overdue).toBe(false);
    expect(list[1].paid).toBe(121550);
  });

  it('入金を充てられる組: 確定か旧い組で残があるもの・古い日から。既定で選ぶのは起点からの入金待ちだけ', () => {
    const p = payableRows([a1, a2, a3, b1], 7);
    expect(p.map(x => x.row.key)).toEqual([a3.key, a1.key]);
    expect(p.map(x => x.preset)).toEqual([false, true]);
  });

  it('古い伝票から順に充てる・足りなければ後ろが残る・超えたら over', () => {
    const slips = [{ slipId: 1, rest: 1000 }, { slipId: 2, rest: 500 }];
    expect(allocationPreview(1200, slips)).toEqual({ plan: [{ slipId: 1, amount: 1000 }, { slipId: 2, amount: 200 }], open: 1500, over: 0 });
    expect(allocationPreview(1600, slips).over).toBe(100);
    expect(allocationPreview(0, slips).plan).toEqual([]);
  });
});

describe('paymentSpread（取り消すとどの組から外れるか）', () => {
  const pay = (allocated: number, o = {}) => ({ paymentId: 77, paymentDate: '2026-11-10', method: 'BANK_TRANSFER', allocated, amount: 80000, operatorName: null, notes: null, ...o });
  it('充てた組を日付の古い順に並べ、表に無い分は unseen', () => {
    const late = rowOf([slip({ slipId: 2, transactionDate: '2026-11-06T10:00:00', receivable: recv({ paid: 30000, payments: [pay(30000)] }) })]);
    const early = rowOf([slip({ slipId: 1, transactionDate: '2026-11-03T10:00:00', receivable: recv({ paid: 40000, payments: [pay(40000)] }) })]);
    const none = rowOf([slip({ slipId: 3, transactionDate: '2026-11-04T10:00:00' })]);
    const sp = paymentSpread([late, none, early], 77);
    expect(sp.groups.map(g => [g.date, g.allocated])).toEqual([[early.date, 40000], [late.date, 30000]]);
    expect(sp.groups[0].customerName).toBe('架空メタル商会');
    expect(sp.unseen).toBe(10000);
  });
  it('取消の経過（SALE_PAYMENT_VOID）は文で出す', () => {
    expect(auditSentenceKey('SALE_PAYMENT_VOID')).toBe('saleLedger.audit.paymentVoid');
  });
  it('全部見えていれば unseen 0・知らない入金は空', () => {
    const r = rowOf([slip({ receivable: recv({ paid: 80000, payments: [pay(80000)] }) })]);
    expect(paymentSpread([r], 77)).toEqual({ groups: [{ key: r.key, date: r.date, customerName: '架空メタル商会', allocated: 80000 }], unseen: 0, unapplied: 0 });
    expect(paymentSpread([r], 999)).toEqual({ groups: [], unseen: 0, unapplied: 0 });
  });
  it('どこにも充てていない分は「表に無い組」と分ける（線主 11-11 (b)）。組の数にも入れない', () => {
    // 入金 80,000 = この組 40,000 ＋ 表に無い組 25,000 ＋ どこにも充てていない 15,000
    const r = rowOf([slip({ receivable: recv({ paid: 40000, payments: [pay(40000, { unapplied: 15000 })] }) })]);
    const sp = paymentSpread([r], 77);
    expect(sp.unseen).toBe(25000);
    expect(sp.unapplied).toBe(15000);
    expect(spreadGroupCount(sp)).toBe(2);
    // 残り全部がどこにも充てていない分なら、表に無い組は 0（行も数も出さない）
    const only = paymentSpread([rowOf([slip({ receivable: recv({ paid: 40000, payments: [pay(40000, { unapplied: 40000 })] }) })])], 77);
    expect(only.unseen).toBe(0);
    expect(only.unapplied).toBe(40000);
    expect(spreadGroupCount(only)).toBe(1);
  });
});

describe('仮の期日（買主の条件が無く、系統が置いた日・線主 11-11）', () => {
  it('翌月末と伝票日＋30 日だけが仮。人が変えた・買主の条件・請求ルールなどは仮にしない', () => {
    expect([null, undefined, 'MANUAL', 'TERMS', 'OTHER', 'NEXT_MONTH_END', 'PLUS_30'].map(b => isProvisionalDue(b as never)))
      .toEqual([false, false, false, false, false, true, true]);
  });
  it('行は残っている伝票のいちばん早い期日の出どころを持つ。期日超過は仮でも同じに数え、言い方だけ変える', () => {
    const soft = rowOf([slip({ ...checked, receivable: recv({ dueDate: '2026-11-05', dueBasis: 'NEXT_MONTH_END' }) })]);
    expect([soft.dueBasis, soft.dueProvisional, soft.overdue]).toEqual(['NEXT_MONTH_END', true, true]);
    expect(ledgerPill(soft)).toBe('overdueProvisional');
    expect(overdueWordsKey(soft)).toBe('saleLedger.pay.overdueProvisional');
    expect(dueTitleKey(soft)).toBe('saleLedger.pay.dueTitleProvisional');
    const firm = rowOf([slip({ ...checked, receivable: recv({ dueDate: '2026-11-05', dueBasis: 'TERMS' }) })]);
    expect([firm.dueProvisional, firm.overdue]).toEqual([false, true]);
    expect(overdueWordsKey(firm)).toBe('saleLedger.pay.overdueMark');
    expect(dueTitleKey(firm)).toBe('saleLedger.pay.dueTitle');
    const fine = rowOf([slip({ ...checked, receivable: recv({ dueBasis: 'PLUS_30' }) })]);
    expect([fine.dueProvisional, fine.overdue, overdueWordsKey(fine)]).toEqual([true, false, null]);
    // 古い後端（出どころを返さない）は仮にしない
    const old = rowOf([slip({ ...checked, receivable: recv({ dueDate: '2026-11-05' }) })]);
    expect([old.dueBasis, old.dueProvisional, overdueWordsKey(old)]).toEqual([null, false, 'saleLedger.pay.overdueMark']);
    expect(dueTitleKey({ dueDate: null, dueProvisional: false })).toBeNull();
  });
  it('早い方の期日の出どころを取る（2 枚の組）', () => {
    const r = rowOf([
      slip({ slipId: 1, ...checked, receivable: recv({ dueDate: '2026-12-31', dueBasis: 'NEXT_MONTH_END' }) }),
      slip({ slipId: 2, slipNo: 91202, ...checked, receivable: recv({ shipmentId: 502, dueDate: '2026-12-10', dueBasis: 'MANUAL' }) }),
    ]);
    expect([r.dueDate, r.dueBasis, r.dueProvisional]).toEqual(['2026-12-10', 'MANUAL', false]);
  });
  it('買主の札: 過ぎたのが仮の期日だけなら「仮」。約束した日を過ぎた組が 1 つでもあれば仮と言わない（順に依らない）', () => {
    const soft = (id: number) => rowOf([slip({ slipId: id, ...checked, receivable: recv({ shipmentId: 500 + id, dueDate: '2026-11-05', dueBasis: 'NEXT_MONTH_END' }) })]);
    const firm = (id: number) => rowOf([slip({ slipId: id, ...checked, receivable: recv({ shipmentId: 500 + id, dueDate: '2026-11-05', dueBasis: 'TERMS' }) })]);
    const fine = rowOf([slip({ slipId: 9, ...checked, receivable: recv({ shipmentId: 509, dueBasis: 'NEXT_MONTH_END' }) })]);
    const flags = (rows: ReturnType<typeof rowOf>[]) => { const b = buyerSummaries(rows)[0]; return [b.overdue, b.overdueProvisional]; };
    expect(flags([soft(1), fine, soft(2)])).toEqual([true, true]);
    expect(flags([soft(1), firm(2)])).toEqual([true, false]);
    expect(flags([firm(1), soft(2)])).toEqual([true, false]);
    expect(flags([fine])).toEqual([false, false]);
  });
  it('未設定の一文は、実際に置いている仮の期日で言う', () => {
    const w = (dueBasis: DueBasis | null | undefined, pay: PayState = 'wait') => ({ pay, dueBasis: dueBasis ?? null });
    expect(termsUnsetKey([w('NEXT_MONTH_END'), w(null)], true)).toBe('saleLedger.pay.termsUnsetMonthEnd');
    expect(termsUnsetKey([w('PLUS_30')], false)).toBe('saleLedger.pay.termsUnsetPlus30');
    expect(termsUnsetKey([w('PLUS_30'), w('NEXT_MONTH_END', 'part')], true)).toBe('saleLedger.pay.termsUnsetMixed');
    // 仮の期日が 1 つも無い（人が変えた・請求ルール）→ 仮とは言わない
    expect(termsUnsetKey([w('MANUAL'), w('OTHER')], true)).toBe('saleLedger.pay.termsUnset');
    // 売掛金がまだ無い → これから立つ分の既定（買主が分かれば翌月末・分からなければ伝票日＋30 日）
    expect(termsUnsetKey([w(null, 'none'), w(undefined, 'none')], true)).toBe('saleLedger.pay.termsUnsetMonthEnd');
    expect(termsUnsetKey([], false)).toBe('saleLedger.pay.termsUnsetPlus30');
  });
  it('払い終えた組は数えない: 全部払い終えたら「未設定」だけ（仮の期日の半句を出さない・線主 11-12）', () => {
    // 払い終えた組は dueBasis が null（残っている伝票が無い）。既定の翌月末／＋30 日へ落ちてはいけない
    expect(termsUnsetKey([{ pay: 'paid', dueBasis: null }], true)).toBe('saleLedger.pay.termsUnset');
    expect(termsUnsetKey([{ pay: 'paid', dueBasis: null }], false)).toBe('saleLedger.pay.termsUnset');
    expect(termsUnsetKey([{ pay: 'paid', dueBasis: null }, { pay: 'paid', dueBasis: null }], true)).toBe('saleLedger.pay.termsUnset');
  });
  it('払い終えた組と残っている組が混ざれば、残っている組だけで言う（従来どおり仮と言う）', () => {
    expect(termsUnsetKey([{ pay: 'paid', dueBasis: 'MANUAL' }, { pay: 'wait', dueBasis: 'NEXT_MONTH_END' }], true)).toBe('saleLedger.pay.termsUnsetMonthEnd');
    expect(termsUnsetKey([{ pay: 'paid', dueBasis: 'NEXT_MONTH_END' }, { pay: 'part', dueBasis: 'PLUS_30' }], true)).toBe('saleLedger.pay.termsUnsetPlus30');
    // 残っている組が「まだ売掛金なし」だけ → これから立つ分の既定
    expect(termsUnsetKey([{ pay: 'paid', dueBasis: null }, { pay: 'none', dueBasis: null }], true)).toBe('saleLedger.pay.termsUnsetMonthEnd');
  });
});

describe('記録なし（旧い組）は仮の期日を言わない（裁定 263「旧い組を『入金待ち』と書かない」の適用・線主 11-12）', () => {
  it('記録なしの組は入金予定日を持たない（仮の札も立たない）', () => {
    const r = rowOf([slip({ transactionDate: '2026-10-14T10:00:00', ...checked, receivable: recv({ dueDate: '2026-11-30', dueBasis: 'NEXT_MONTH_END' }) })]);
    expect(r.pay).toBe('norecord');
    expect(r.dueDate).toBeNull();
    expect(r.dueBasis).toBeNull();
    expect(r.dueProvisional).toBe(false);
    expect(r.overdue).toBe(false);
    expect(dueTitleKey(r)).toBeNull();
  });
  it('11-01 からの入金待ちは従来どおり仮の期日を持つ（対照）', () => {
    const r = rowOf([slip({ ...checked, receivable: recv({ dueDate: '2026-12-31', dueBasis: 'NEXT_MONTH_END' }) })]);
    expect(r.pay).toBe('wait');
    expect(r.dueDate).toBe('2026-12-31');
    expect(r.dueProvisional).toBe(true);
  });
  it('払い終えた・記録なしだけなら「未設定」だけ。none・wait・part が 1 つでも残れば従来どおり', () => {
    expect(termsUnsetKey([{ pay: 'norecord', dueBasis: null }], true)).toBe('saleLedger.pay.termsUnset');
    expect(termsUnsetKey([{ pay: 'norecord', dueBasis: 'NEXT_MONTH_END' }], false)).toBe('saleLedger.pay.termsUnset');
    expect(termsUnsetKey([{ pay: 'paid', dueBasis: null }, { pay: 'norecord', dueBasis: null }], true)).toBe('saleLedger.pay.termsUnset');
    expect(termsUnsetKey([{ pay: 'paid', dueBasis: null }, { pay: 'norecord', dueBasis: null }, { pay: 'none', dueBasis: null }], true)).toBe('saleLedger.pay.termsUnsetMonthEnd');
    expect(termsUnsetKey([{ pay: 'norecord', dueBasis: 'NEXT_MONTH_END' }, { pay: 'wait', dueBasis: 'PLUS_30' }], true)).toBe('saleLedger.pay.termsUnsetPlus30');
    expect(termsUnsetKey([{ pay: 'norecord', dueBasis: null }, { pay: 'part', dueBasis: 'NEXT_MONTH_END' }], false)).toBe('saleLedger.pay.termsUnsetMonthEnd');
  });
});

describe('payButtonFace（「入金を記録」の釦の 3 つの顔・買主カードと抽屉で共通）', () => {
  it('錠が無ければ送る。送れないときだけ押せず、理由を言う', () => {
    expect(payButtonFace(undefined, true)).toEqual({ mode: 'send', disabled: false, labelKey: 'saleLedger.pay.record', warn: false, title: null });
    expect(payButtonFace(null, false)).toEqual({ mode: 'send', disabled: true, labelKey: 'saleLedger.pay.record', warn: false, title: 'notReady' });
  });
  it('読み直し中は送れる・送れないに関わらず押せない', () => {
    for (const ready of [true, false]) expect(payButtonFace('syncing', ready)).toEqual({ mode: 'syncing', disabled: true, labelKey: 'saleLedger.pay.syncing', warn: false, title: null });
  });
  it('読み直せなかったら「残を読み直す」。送れない組でも押せる（押さないと錠が外れない）', () => {
    for (const ready of [true, false]) expect(payButtonFace('stale', ready)).toEqual({ mode: 'resync', disabled: false, labelKey: 'saleLedger.pay.resync', warn: true, title: 'stale' });
  });
});

describe('入金の送信の後始末（Codex #1550）', () => {
  it('chunksOf は並びを崩さず 500 枚ずつに分ける', () => {
    const ids = Array.from({ length: 1201 }, (_, i) => i + 1);
    const parts = chunksOf(ids, RECEIVABLES_BATCH);
    expect(parts.map(p => p.length)).toEqual([500, 500, 201]);
    expect(parts.flat()).toEqual(ids);
    expect(chunksOf([], RECEIVABLES_BATCH)).toEqual([]);
  });
  it('返事が無い・5xx は「立ったか分からない」・4xx は断られた', () => {
    expect(paymentOutcomeUncertain(new Error('Network Error'))).toBe(true);
    expect(paymentOutcomeUncertain({ response: undefined })).toBe(true);
    expect(paymentOutcomeUncertain({ response: { status: 504 } })).toBe(true);
    expect(paymentOutcomeUncertain({ response: { status: 500 } })).toBe(true);
    expect(paymentOutcomeUncertain({ response: { status: 409 } })).toBe(false);
    expect(paymentOutcomeUncertain({ response: { status: 400 } })).toBe(false);
    expect(paymentOutcomeUncertain(null)).toBe(true);
  });
});
