import { describe, it, expect } from 'vitest';
import {
  remainingOf, isOpen, isOverdue, daysUntilDue, overdueSeverity, reminderStage,
  buildSchedule, scheduleTotal, scheduleToCsv,
} from './receivableSchedule';
import type { ReceivableRowLike } from './receivableSchedule';

/** 行の識別に id を持たせたテスト用の形（本番の行型は id を要求しない） */
type TestRow = ReceivableRowLike & { id?: number };

function ship(p: Partial<TestRow> = {}): TestRow {
  return {
    shipmentNo: 'S-20260801-001', shipmentDate: '2026-08-01T10:00:00',
    customerId: 1, customerName: '富山繫', totalInclTax: 1000, paidAmount: 0,
    paymentDueDate: '2026-08-31', ...p,
  };
}

const TODAY = new Date(2026, 7, 15);  // 2026-08-15

describe('残額と未収判定', () => {
  it('残額 = 税込 − 入金済み', () => {
    expect(remainingOf(ship({ totalInclTax: 1000, paidAmount: 400 }))).toBe(600);
  });

  it('入金済みが null なら全額が残る', () => {
    expect(remainingOf(ship({ totalInclTax: 1000, paidAmount: null }))).toBe(1000);
  });

  it('残額 0 以下は未収一覧に出さない', () => {
    expect(isOpen(ship({ totalInclTax: 1000, paidAmount: 1000 }))).toBe(false);
    expect(isOpen(ship({ totalInclTax: 1000, paidAmount: 1200 }))).toBe(false);
    expect(isOpen(ship({ totalInclTax: 1000, paidAmount: 999 }))).toBe(true);
  });
});

describe('期日の判定', () => {
  it('期日を過ぎていれば超過', () => {
    expect(isOverdue(ship({ paymentDueDate: '2026-08-14' }), TODAY)).toBe(true);
    expect(isOverdue(ship({ paymentDueDate: '2026-08-15' }), TODAY)).toBe(false);  // 当日は超過ではない
    expect(isOverdue(ship({ paymentDueDate: '2026-08-16' }), TODAY)).toBe(false);
  });

  it('期日が無ければ超過扱いにしない（判定材料が無い）', () => {
    expect(isOverdue(ship({ paymentDueDate: null }), TODAY)).toBe(false);
    expect(daysUntilDue(ship({ paymentDueDate: null }), TODAY)).toBeNull();
  });

  it('期日までの日数（マイナス = 超過日数）', () => {
    expect(daysUntilDue(ship({ paymentDueDate: '2026-08-20' }), TODAY)).toBe(5);
    expect(daysUntilDue(ship({ paymentDueDate: '2026-08-15' }), TODAY)).toBe(0);
    expect(daysUntilDue(ship({ paymentDueDate: '2026-08-05' }), TODAY)).toBe(-10);
  });

  it('督促の段階は超過日数で決まる', () => {
    expect(overdueSeverity(ship({ paymentDueDate: '2026-08-20' }), TODAY)).toBe('none');
    expect(overdueSeverity(ship({ paymentDueDate: '2026-08-15' }), TODAY)).toBe('due-today');
    expect(overdueSeverity(ship({ paymentDueDate: '2026-08-10' }), TODAY)).toBe('warn');    // 5日超過
    expect(overdueSeverity(ship({ paymentDueDate: '2026-07-20' }), TODAY)).toBe('alert');   // 26日超過
    expect(overdueSeverity(ship({ paymentDueDate: '2026-06-01' }), TODAY)).toBe('severe');  // 75日超過
  });

  it('通知段階も画面と同じ 7日 / 30日 境界を使い、期日前だけ UPCOMING を足す', () => {
    expect(reminderStage(ship({ paymentDueDate: '2026-08-19' }), TODAY, 3)).toBeNull();
    expect(reminderStage(ship({ paymentDueDate: '2026-08-18' }), TODAY, 3)).toBe('UPCOMING');
    expect(reminderStage(ship({ paymentDueDate: '2026-08-15' }), TODAY, 3)).toBe('DUE_TODAY');
    expect(reminderStage(ship({ paymentDueDate: '2026-08-08' }), TODAY, 3)).toBe('WARN');
    expect(reminderStage(ship({ paymentDueDate: '2026-08-07' }), TODAY, 3)).toBe('ALERT');
    expect(reminderStage(ship({ paymentDueDate: '2026-07-16' }), TODAY, 3)).toBe('ALERT');
    expect(reminderStage(ship({ paymentDueDate: '2026-07-15' }), TODAY, 3)).toBe('SEVERE');
  });
});

describe('回収予定表（期日→買主の2段グループ）', () => {
  it('期日ごとにまとめ、古い順に並ぶ', () => {
    const g = buildSchedule([
      ship({ id: 1, paymentDueDate: '2026-09-30' }),
      ship({ id: 2, paymentDueDate: '2026-08-31' }),
    ]);
    expect(g.map((x) => x.dueDate)).toEqual(['2026-08-31', '2026-09-30']);
  });

  it('期日不明は最後に置く', () => {
    const g = buildSchedule([
      ship({ id: 1, paymentDueDate: null }),
      ship({ id: 2, paymentDueDate: '2026-08-31' }),
    ]);
    expect(g[g.length - 1].dueDate).toBeNull();
  });

  it('同じ期日の同じ買主は1行にまとまり、残額が合算される', () => {
    const g = buildSchedule([
      ship({ id: 1, customerId: 1, totalInclTax: 1000 }),
      ship({ id: 2, customerId: 1, totalInclTax: 500 }),
    ]);
    expect(g).toHaveLength(1);
    expect(g[0].customers).toHaveLength(1);
    expect(g[0].customers[0].shipments).toHaveLength(2);
    expect(g[0].customers[0].total).toBe(1500);
  });

  it('同じ期日の買主は残額の大きい順', () => {
    const g = buildSchedule([
      ship({ id: 1, customerId: 1, customerName: 'A', totalInclTax: 100 }),
      ship({ id: 2, customerId: 2, customerName: 'B', totalInclTax: 900 }),
    ]);
    expect(g[0].customers.map((c) => c.customerName)).toEqual(['B', 'A']);
  });

  it('一部入金は残額で数える', () => {
    const g = buildSchedule([ship({ totalInclTax: 1000, paidAmount: 700 })]);
    expect(g[0].total).toBe(300);
  });

  it('全額入金済みは表に出ない', () => {
    const g = buildSchedule([ship({ totalInclTax: 1000, paidAmount: 1000 })]);
    expect(g).toHaveLength(0);
    expect(scheduleTotal(g)).toBe(0);
  });

  it('顧客が紐付いていない行は名前でまとめる（id が無くても落とさない）', () => {
    const g = buildSchedule([
      ship({ id: 1, customerId: null, customerName: '未登録商店' }),
      ship({ id: 2, customerId: null, customerName: '未登録商店' }),
    ]);
    expect(g[0].customers).toHaveLength(1);
    expect(g[0].customers[0].shipments).toHaveLength(2);
  });

  it('合計は全グループの残額の和', () => {
    const g = buildSchedule([
      ship({ id: 1, paymentDueDate: '2026-08-31', totalInclTax: 1000 }),
      ship({ id: 2, paymentDueDate: '2026-09-30', totalInclTax: 500, paidAmount: 200 }),
    ]);
    expect(scheduleTotal(g)).toBe(1300);
  });
});

describe('CSV 出力', () => {
  it('BOM 付き・CRLF・見出し付き', () => {
    const csv = scheduleToCsv(buildSchedule([ship()]));
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('入金予定日,買主,出荷番号,出荷日,税込金額,入金済み,残額');
    expect(csv).toContain('\r\n');
  });

  it('期日不明は「期日未設定」と書く', () => {
    const csv = scheduleToCsv(buildSchedule([ship({ paymentDueDate: null })]));
    expect(csv).toContain('期日未設定');
  });

  it('カンマを含む買主名をエスケープ', () => {
    const csv = scheduleToCsv(buildSchedule([ship({ customerName: '鈴木, 商店' })]));
    expect(csv).toContain('"鈴木, 商店"');
  });
});
