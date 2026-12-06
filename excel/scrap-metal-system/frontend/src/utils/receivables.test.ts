import { describe, it, expect } from 'vitest';
import type { Payment, CollectionLog } from '../api/payments';
import {
  buildCustomerSummary,
  buildKpi,
  unallocatedTotal,
  checkReceiptAmount,
  parseNextActionDate,
  nextFollowUp,
  receivableMethodLabel,
  collectionMethodLabel,
  customerSummaryToCsv,
  paymentsToCsv,
  filterPaymentsByRange,
  periodRange,
} from './receivables';

const TODAY = new Date(2026, 7, 8); // 2026-08-08

function row(over: Partial<{
  shipmentNo: string; shipmentDate: string | null; customerId: number | null;
  customerName: string | null; totalInclTax: number; paidAmount: number | null;
  remaining: number | null; paymentDueDate: string | null;
}> = {}) {
  return {
    shipmentNo: 'S-1',
    shipmentDate: '2026-08-01 10:00:00',
    customerId: 1,
    customerName: '北村金属',
    totalInclTax: 1000,
    paidAmount: 0,
    paymentDueDate: '2026-09-30',
    ...over,
  };
}

function payment(over: Partial<Payment> = {}): Payment {
  return {
    id: 1, customerId: 1, customerName: null, amount: 1000, paymentDate: '2026-08-05',
    paymentMethod: 'BANK_TRANSFER', notes: null, operatorName: '大王',
    createdAt: null, allocatedTotal: 1000, unallocatedAmount: 0,
    allocations: [], status: 'ACTIVE', voidedAt: null, voidedBy: null,
    ...over,
  };
}

describe('buildCustomerSummary（買主別集計）', () => {
  it('空配列は空', () => {
    expect(buildCustomerSummary([], TODAY)).toEqual([]);
  });

  it('残額 0 の行は入らない', () => {
    const out = buildCustomerSummary([row({ paidAmount: 1000 })], TODAY);
    expect(out).toEqual([]);
  });

  it('customerId でまとめる（customer_name はスナップショットなので、名前が違っても同一買主）', () => {
    const out = buildCustomerSummary([
      row({ shipmentNo: 'S-1', customerName: '富山繫' }),
      row({ shipmentNo: 'S-2', customerName: '富山繁（旧名）', totalInclTax: 500 }),
    ], TODAY);
    expect(out).toHaveLength(1);
    expect(out[0].total).toBe(1500);
    expect(out[0].count).toBe(2);
  });

  it('customerId 無しの行は名前で救済してまとめる', () => {
    const out = buildCustomerSummary([
      row({ customerId: null, customerName: '比屋根' }),
      row({ customerId: null, customerName: '比屋根', shipmentNo: 'S-2' }),
      row({ customerId: null, customerName: '別の買主' }),
    ], TODAY);
    expect(out).toHaveLength(2);
  });

  it('買主内の出荷は期日の古い順、期日不明は最後', () => {
    const out = buildCustomerSummary([
      row({ shipmentNo: 'S-B', paymentDueDate: '2026-10-31' }),
      row({ shipmentNo: 'S-N', paymentDueDate: null }),
      row({ shipmentNo: 'S-A', paymentDueDate: '2026-08-31' }),
    ], TODAY);
    expect(out[0].shipments.map((s) => s.shipmentNo)).toEqual(['S-A', 'S-B', 'S-N']);
    expect(out[0].earliestDue).toBe('2026-08-31');
  });

  it('worstSeverity と最長超過日数を持つ', () => {
    const out = buildCustomerSummary([
      row({ paymentDueDate: '2026-08-05' }),  // 3日超過 → warn
      row({ shipmentNo: 'S-2', paymentDueDate: '2026-06-01' }),  // 68日超過 → severe
    ], TODAY);
    expect(out[0].worstSeverity).toBe('severe');
    expect(out[0].maxOverdueDays).toBe(68);
  });

  it('並びは緊急度降順 → 同格は残額降順（1行目 = いま一番電話すべき相手）', () => {
    const out = buildCustomerSummary([
      row({ customerId: 1, customerName: '期日先', paymentDueDate: '2026-12-31', totalInclTax: 9_000_000 }),
      row({ customerId: 2, customerName: '長期未収', paymentDueDate: '2026-05-01', totalInclTax: 100 }),
      row({ customerId: 3, customerName: '軽超過大口', paymentDueDate: '2026-08-05', totalInclTax: 5000 }),
      row({ customerId: 4, customerName: '軽超過小口', paymentDueDate: '2026-08-05', totalInclTax: 300 }),
    ], TODAY);
    expect(out.map((c) => c.customerName)).toEqual(['長期未収', '軽超過大口', '軽超過小口', '期日先']);
  });

  it('後端計算の remaining があればそれを優先する', () => {
    const out = buildCustomerSummary([
      row({ totalInclTax: 1000, paidAmount: 0, remaining: 400 }),
    ], TODAY);
    expect(out[0].total).toBe(400);
  });
});

describe('buildKpi（4枚カードは同一母数から）', () => {
  it('未回収合計・超過・今月期日を1回の走査で数える', () => {
    const kpi = buildKpi([
      row({ paymentDueDate: '2026-08-05', totalInclTax: 1000 }),   // 超過 + 今月
      row({ paymentDueDate: '2026-08-31', totalInclTax: 2000 }),   // 今月（未超過）
      row({ paymentDueDate: '2026-09-30', totalInclTax: 4000 }),   // 来月
      row({ paymentDueDate: null, totalInclTax: 8000 }),           // 期日不明
    ], TODAY);
    expect(kpi.openTotal).toBe(15000);
    expect(kpi.openCount).toBe(4);
    expect(kpi.overdueAmount).toBe(1000);
    expect(kpi.overdueCount).toBe(1);
    expect(kpi.monthDueAmount).toBe(3000);
    expect(kpi.monthDueCount).toBe(2);
  });

  it('残額 0 の行はどの枠にも入らない', () => {
    const kpi = buildKpi([row({ paidAmount: 1000, paymentDueDate: '2026-08-05' })], TODAY);
    expect(kpi.openCount).toBe(0);
    expect(kpi.overdueCount).toBe(0);
  });
});

describe('unallocatedTotal（未充当＝前受の常設可視化）', () => {
  it('ACTIVE の未充当だけ足す。VOIDED は除く', () => {
    const out = unallocatedTotal([
      payment({ unallocatedAmount: 300 }),
      payment({ id: 2, unallocatedAmount: 200, status: 'VOIDED' }),
      payment({ id: 3, unallocatedAmount: 0 }),
      payment({ id: 4, unallocatedAmount: null }),
    ]);
    expect(out.amount).toBe(300);
    expect(out.count).toBe(1);
  });
});

describe('checkReceiptAmount（不足＝手数料候補は非ブロッキング、超過だけ確認）', () => {
  it('全額一致・0 以下は何も出さない', () => {
    expect(checkReceiptAmount(1000, 1000)).toEqual({ kind: 'none' });
    expect(checkReceiptAmount(0, 1000)).toEqual({ kind: 'none' });
    expect(checkReceiptAmount(1000, 0)).toEqual({ kind: 'none' });
  });

  it('プリセット額ちょうどは通常運用として何も出さない', () => {
    expect(checkReceiptAmount(600, 1000, 600)).toEqual({ kind: 'none' });
  });

  it('不足は手数料候補として差額を返すが確認は課さない（相手が振込手数料を引くのは正常運用）', () => {
    const c = checkReceiptAmount(999340, 1000000);
    expect(c).toEqual({ kind: 'short', diff: 660, needsConfirm: false });
  });

  it('超過は確認を課す（差額は未充当に残る）', () => {
    const c = checkReceiptAmount(1200, 1000);
    expect(c).toEqual({ kind: 'over', diff: 200, needsConfirm: true });
  });
});

describe('nextFollowUp（要フォロー判定）', () => {
  const log = (nextAction: string | null): CollectionLog => ({
    id: 1, customerId: 1, shipmentId: null, actionDate: '2026-08-01',
    method: 'PHONE', content: null, response: null, nextAction, operatorName: null,
  });

  it('記録なしは要フォローにならない', () => {
    expect(nextFollowUp(null, TODAY)).toEqual({ date: null, due: false, latest: null });
  });

  it('次回対応日が今日以前なら要フォロー', () => {
    expect(nextFollowUp(log('2026-08-08'), TODAY).due).toBe(true);
    expect(nextFollowUp(log('2026-08-01'), TODAY).due).toBe(true);
  });

  it('未来日はまだフォロー不要（日付は保持する）', () => {
    const f = nextFollowUp(log('2026-08-20'), TODAY);
    expect(f.due).toBe(false);
    expect(f.date).toBe('2026-08-20');
  });

  it('自由記述の中の日付も拾う。日付が読めなければ判定しない', () => {
    expect(parseNextActionDate('2026-08-15 に再連絡する')).toBe('2026-08-15');
    expect(nextFollowUp(log('社長が戻り次第'), TODAY)).toMatchObject({ date: null, due: false });
  });
});

describe('表示ラベル', () => {
  it('入金方法は日本語、未知の値は原文のまま', () => {
    expect(receivableMethodLabel('BANK_TRANSFER')).toBe('振込');
    expect(receivableMethodLabel('OFFSET')).toBe('相殺');
    expect(receivableMethodLabel('BITCOIN')).toBe('BITCOIN');
    expect(receivableMethodLabel(null)).toBe('—');
  });

  it('督促方法も同様', () => {
    expect(collectionMethodLabel('PHONE')).toBe('電話');
    expect(collectionMethodLabel('CARRIER_PIGEON')).toBe('CARRIER_PIGEON');
  });
});

describe('CSV', () => {
  it('買主別 CSV: BOM + CRLF + ヘッダ + カンマ転義', () => {
    const list = buildCustomerSummary([
      row({ customerName: '北村金属,株' , paymentDueDate: '2026-08-05' }),
    ], TODAY);
    const csv = customerSummaryToCsv(list, TODAY);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain('買主,出荷番号');
    expect(csv).toContain('"北村金属,株"');
    expect(csv).toContain('\r\n');
    // 3日超過が超過日数列に出る
    expect(csv).toContain(',3');
  });

  it('入金履歴 CSV: 買主名は後端の customerName 優先・無ければ解決関数、取消行に印が付く', () => {
    const csv = paymentsToCsv(
      [payment({ customerName: '比屋根' }), payment({ id: 2, status: 'VOIDED' })],
      () => '北村金属'
    );
    expect(csv).toContain('比屋根');   // customerName 優先
    expect(csv).toContain('北村金属'); // 兜底
    expect(csv).toContain('取消済');
    expect(csv).toContain('振込');
  });
});

describe('期間フィルタ（入金履歴）', () => {
  it('from/to 双方向に絞る（境界日は含む）', () => {
    const rows = [
      payment({ id: 1, paymentDate: '2026-07-31' }),
      payment({ id: 2, paymentDate: '2026-08-01' }),
      payment({ id: 3, paymentDate: '2026-08-31' }),
      payment({ id: 4, paymentDate: '2026-09-01' }),
    ];
    const out = filterPaymentsByRange(rows, '2026-08-01', '2026-08-31');
    expect(out.map((p) => p.id)).toEqual([2, 3]);
  });

  it('日付欠損行は落とさない（絞り込みで静かに消える事故の防止）', () => {
    const rows = [payment({ id: 1, paymentDate: '' })];
    expect(filterPaymentsByRange(rows, '2026-08-01', null)).toHaveLength(1);
  });

  it('今月/先月プリセットが月初〜月末を返す', () => {
    expect(periodRange('thisMonth', TODAY)).toEqual({ from: '2026-08-01', to: '2026-08-31' });
    expect(periodRange('lastMonth', TODAY)).toEqual({ from: '2026-07-01', to: '2026-07-31' });
    expect(periodRange('all', TODAY)).toEqual({ from: null, to: null });
  });
});
