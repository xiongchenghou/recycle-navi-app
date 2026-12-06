import { describe, expect, it } from 'vitest';
import {
  addDays, daysBetween, defaultPayLaterDueDate, formatPaidAt, formatPayLaterDate, parseSlipNoInput,
  payLaterBundleStamp, payLaterDueBounds, payLaterDueState, payLaterPayBlock, shouldShowPayLaterBanner, sortPayLaterRows,
  validatePayLaterDueDate,
} from './payLater';

/** 後日払い（大王 2026-09-27）。後端 PayLaterRule と同じ範囲・同じ紙の形であることを釘で留める */
describe('後日払いの判断', () => {
  it('既定は伝票の日の翌日・月末と年末をまたぐ', () => {
    expect(defaultPayLaterDueDate('2026-09-27')).toBe('2026-09-28');
    expect(defaultPayLaterDueDate('2026-09-30')).toBe('2026-10-01');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(daysBetween('2026-09-27', '2026-10-27')).toBe(30);
  });

  it('範囲は伝票の日〜30 日後（両端を含む）・外は null・空は翌日', () => {
    expect(payLaterDueBounds('2026-09-27')).toEqual({ min: '2026-09-27', max: '2026-10-27' });
    expect(validatePayLaterDueDate('2026-09-27', '2026-10-27')).toBe('2026-10-27');
    expect(validatePayLaterDueDate('2026-09-27', '2026-10-28')).toBeNull();
    expect(validatePayLaterDueDate('2026-09-27', '2026-09-26')).toBeNull();
    expect(validatePayLaterDueDate('2026-09-27', '2026-09-27')).toBe('2026-09-27');
    expect(validatePayLaterDueDate('2026-09-27', '')).toBe('2026-09-28');
    expect(validatePayLaterDueDate('2026-09-27', '9/28')).toBeNull();
  });

  it('紙と同じ「9/28（月）」の形・曜日は自前の表', () => {
    expect(formatPayLaterDate('2026-09-28')).toBe('9/28（月）');
    expect(formatPayLaterDate('2026-10-04')).toBe('10/4（日）');
    expect(formatPaidAt('2026-09-26T14:05:33')).toBe('9/26 14:05');
    expect(formatPaidAt('2026-09-26 09:00:00')).toBe('9/26 09:00');
  });

  it('期日の状態: 期限切れ N 日 / 今日 / あと N 日', () => {
    expect(payLaterDueState('2026-09-25', '2026-09-27')).toEqual({ kind: 'overdue', days: 2 });
    expect(payLaterDueState('2026-09-27', '2026-09-27')).toEqual({ kind: 'today', days: 0 });
    expect(payLaterDueState('2026-09-28', '2026-09-27')).toEqual({ kind: 'upcoming', days: 1 });
  });

  it('並び: 期日の古い順（期限切れ → 今日 → これから）・同日は伝票の古い順', () => {
    const rows = [
      { slipId: 3, dueDate: '2026-09-28' },
      { slipId: 2, dueDate: '2026-09-27' },
      { slipId: 1, dueDate: '2026-09-27' },
      { slipId: 4, dueDate: '2026-09-25' },
    ];
    expect(sortPayLaterRows(rows).map((r) => r.slipId)).toEqual([4, 1, 2, 3]);
  });

  it('伝票No. の入力: 全角・No. 付きも数字へ・数字でなければ null', () => {
    expect(parseSlipNoInput('１００２３１')).toBe(100231);
    expect(parseSlipNoInput(' No.100215 ')).toBe(100215);
    expect(parseSlipNoInput('山本')).toBeNull();
    expect(parseSlipNoInput('')).toBeNull();
  });

  it('支払うを押させない理由: 支払済・取消・未印刷。刷った未払いだけ押せる', () => {
    expect(payLaterPayBlock({ status: 'PAID', slipStatus: 'LEDGER_CONFIRMED' })).toBe('paid');
    expect(payLaterPayBlock({ status: 'CANCELLED', slipStatus: 'VOID' })).toBe('cancelled');
    expect(payLaterPayBlock({ status: 'UNPAID', slipStatus: 'VOID' })).toBe('cancelled');
    expect(payLaterPayBlock({ status: 'UNPAID', slipStatus: 'SAVED' })).toBe('notPrinted');
    expect(payLaterPayBlock({ status: 'UNPAID', slipStatus: 'PRINTED' })).toBeNull();
  });

  it('帯はどちらも 0 なら出さない・読めないときも出さない', () => {
    expect(shouldShowPayLaterBanner({ dueToday: 0, overdue: 0 })).toBe(false);
    expect(shouldShowPayLaterBanner(null)).toBe(false);
    expect(shouldShowPayLaterBanner({ dueToday: 1, overdue: 0 })).toBe(true);
    expect(shouldShowPayLaterBanner({ dueToday: 0, overdue: 2 })).toBe(true);
  });
});

describe('payLaterBundleStamp（裁定 73・後端 CashSpentService.stampDeduction と同じ口径）', () => {
  const slip = (slipId: number, amount: number) => ({ slipId, amount, slipType: 'PURCHASE', slipStatus: 'PRINTED' });
  const group = (rootSlipId: number, total: number, ids: number[]) => ({
    rootSlipId, groupTotal: total,
    slips: ids.map((id, i) => ({ id, slipNo: 1000 + id, seq: i + 1, itemCount: 1, totalAmount: total / ids.length, status: 'PRINTED' })),
  });

  it('🔴 束の合計は印刷済以上の枚だけ（後端 SlipBundleSql と同じ母数・groupTotal は未印刷も含む）', () => {
    const g = group(1, 80000, [1, 2]);
    g.slips[1].status = 'SAVED';
    expect(payLaterBundleStamp(slip(1, 40000), g)).toEqual({ deduct: false, bundleTotal: 40000, stampOnHeadNo: null });
    g.slips[1].status = 'LEDGER_CONFIRMED';
    expect(payLaterBundleStamp(slip(1, 40000), g)).toEqual({ deduct: true, bundleTotal: 80000, stampOnHeadNo: null });
  });

  it('束でない・読めない: この 1 枚で判定（5 万ちょうどから）', () => {
    expect(payLaterBundleStamp(slip(1, 50000), null).deduct).toBe(true);
    expect(payLaterBundleStamp(slip(1, 49999), null).deduct).toBe(false);
    expect(payLaterBundleStamp(slip(1, 50000), group(1, 50000, [1]))).toEqual({ deduct: true, bundleTotal: null, stampOnHeadNo: null });
  });
  it('束の 1 枚目: 束の合計で判定する', () => {
    expect(payLaterBundleStamp(slip(1, 40000), group(1, 80000, [1, 2]))).toEqual({ deduct: true, bundleTotal: 80000, stampOnHeadNo: null });
    expect(payLaterBundleStamp(slip(1, 20000), group(1, 40000, [1, 2]))).toEqual({ deduct: false, bundleTotal: 40000, stampOnHeadNo: null });
  });
  it('束の 2 枚目: 引かない。対象なら 1 枚目の番号を返す', () => {
    expect(payLaterBundleStamp(slip(2, 60000), group(1, 120000, [1, 2]))).toEqual({ deduct: false, bundleTotal: 120000, stampOnHeadNo: 1001 });
    expect(payLaterBundleStamp(slip(2, 20000), group(1, 40000, [1, 2])).stampOnHeadNo).toBeNull();
  });
  it('1 枚目が作廃の束: 続きからは引かない（後端も 1 枚目の行にしか載せない）', () => {
    expect(payLaterBundleStamp(slip(2, 60000), group(1, 120000, [2, 3]))).toEqual({ deduct: false, bundleTotal: 120000, stampOnHeadNo: null });
  });
  it('🔴 1 枚目が作廃で続きが 1 枚だけ残った束: 自分の額が 5 万以上でも引かない（後端は続きの行に載せない）', () => {
    expect(payLaterBundleStamp(slip(2, 60000), group(1, 60000, [2]))).toEqual({ deduct: false, bundleTotal: 60000, stampOnHeadNo: null });
  });
  it('続きが作廃で 1 枚目だけ残った束は今までどおりこの 1 枚で判定する', () => {
    expect(payLaterBundleStamp(slip(1, 60000), group(1, 60000, [1]))).toEqual({ deduct: true, bundleTotal: null, stampOnHeadNo: null });
  });
  it('束の中身が読めない（0 枚）: この 1 枚で判定する', () => {
    expect(payLaterBundleStamp(slip(1, 60000), group(1, 0, []))).toEqual({ deduct: true, bundleTotal: null, stampOnHeadNo: null });
  });
  it('売りは引かない', () => {
    expect(payLaterBundleStamp({ ...slip(1, 60000), slipType: 'SALE' }, group(1, 120000, [1, 2])).deduct).toBe(false);
  });
});
