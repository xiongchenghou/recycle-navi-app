import { describe, it, expect } from 'vitest';
import { buildSchedule, scheduleTotal, scheduleToCsv, isPayableOpen, isSlipGone, checkFullPayment } from './paymentSchedule';
import type { Payable, PayableStatus } from '../types';

/**
 * 支払予定表は「締日が来たとき、どの取引先へいくら振り込むか」の一枚。
 * ここを間違えると多く払うか、払い漏らす。
 */

let seq = 0;
const p = (o: Partial<Payable>): Payable => ({
  id: ++seq,
  slipId: 1000 + seq,
  slipNo: 90000 + seq,
  customerId: 1,
  customerName: 'A社',
  dueDate: '2026-09-10',
  amount: 1000,
  paidAmount: 0,
  remaining: 1000,
  status: 'UNPAID' as PayableStatus,
  overdue: false,
  ...o,
});

describe('支払対象の判定', () => {
  it('未払・一部支払は対象', () => {
    expect(isPayableOpen(p({ status: 'UNPAID' as PayableStatus }))).toBe(true);
    expect(isPayableOpen(p({ status: 'PARTIAL' as PayableStatus, remaining: 300 }))).toBe(true);
  });

  it('支払済・取消は出さない（出すと二重に振り込む）', () => {
    expect(isPayableOpen(p({ status: 'PAID' as PayableStatus, remaining: 0 }))).toBe(false);
    expect(isPayableOpen(p({ status: 'CANCELLED' as PayableStatus }))).toBe(false);
  });

  it('残高0は出さない', () => {
    expect(isPayableOpen(p({ remaining: 0 }))).toBe(false);
  });

  it('元伝票が作廃・削除なら印を付ける（振り込む前に人が見る）', () => {
    expect(isSlipGone(p({ slipStatus: 'VOID' }))).toBe(true);
    expect(isSlipGone(p({ slipStatus: 'DELETED' }))).toBe(true);
    expect(isSlipGone(p({ slipStatus: 'LEDGER_CONFIRMED' }))).toBe(false);
    expect(isSlipGone(p({}))).toBe(false);
  });
});

describe('取引先 × 期日でまとめる', () => {
  it('同じ取引先・同じ期日は1行にまとまり、金額と件数が合う', () => {
    const groups = buildSchedule([
      p({ customerId: 1, customerName: 'A社', amount: 1000, remaining: 1000 }),
      p({ customerId: 1, customerName: 'A社', amount: 2000, remaining: 2000 }),
      p({ customerId: 2, customerName: 'B社', amount: 500, remaining: 500 }),
    ], '2026-08-02');

    expect(groups).toHaveLength(1);
    expect(groups[0].dueDate).toBe('2026-09-10');
    expect(groups[0].lines).toHaveLength(2);

    const a = groups[0].lines.find((l) => l.customerName === 'A社')!;
    expect(a.items).toHaveLength(2);
    expect(a.remaining).toBe(3000);
    expect(groups[0].remaining).toBe(3500);
  });

  it('一部支払は「振込額 = 残高」で出る（請求額ではない）', () => {
    const groups = buildSchedule([
      p({ amount: 1000, paidAmount: 400, remaining: 600, status: 'PARTIAL' as PayableStatus }),
    ], '2026-08-02');
    expect(groups[0].lines[0].remaining).toBe(600);
    expect(groups[0].lines[0].amount).toBe(1000);
  });

  it('期日は近い順（先に払う分が上）', () => {
    const groups = buildSchedule([
      p({ dueDate: '2026-10-10' }),
      p({ dueDate: '2026-09-10' }),
      p({ dueDate: '2026-09-30' }),
    ], '2026-08-02');
    expect(groups.map((g) => g.dueDate)).toEqual(['2026-09-10', '2026-09-30', '2026-10-10']);
  });

  it('期日なし（旧データ）は最後 — 先頭だと「今すぐ払う分」に見える', () => {
    const groups = buildSchedule([
      p({ dueDate: '' }),
      p({ dueDate: '2026-09-10' }),
    ], '2026-08-02');
    expect(groups[groups.length - 1].dueDate).toBe('');
  });

  it('取引先は残高の大きい順（振込作業の優先度）', () => {
    const groups = buildSchedule([
      p({ customerId: 1, customerName: '小口', amount: 100, remaining: 100 }),
      p({ customerId: 2, customerName: '大口', amount: 9000, remaining: 9000 }),
    ], '2026-08-02');
    expect(groups[0].lines.map((l) => l.customerName)).toEqual(['大口', '小口']);
  });

  it('期日を過ぎていれば overdue', () => {
    const groups = buildSchedule([p({ dueDate: '2026-07-31' })], '2026-08-02');
    expect(groups[0].overdue).toBe(true);
    expect(groups[0].lines[0].overdue).toBe(true);
  });

  it('作廃伝票が混ざる行には印が立つ', () => {
    const groups = buildSchedule([
      p({ customerId: 1, slipStatus: 'VOID' }),
      p({ customerId: 1 }),
    ], '2026-08-02');
    expect(groups[0].lines[0].hasVoidedSlip).toBe(true);
  });

  /**
   * 幽霊（元伝票が作廃・削除された買掛金）は「残ってはいるが払えない」。
   * 後端は配分のときこれを対象から外すので、画面が全額を支払額として渡すと
   * 差額の配分先が無くなり、<b>まるごと前払残高に化ける</b>（エラーも通知も無し）。
   * ここが守るのは「弾窗へ渡す額に幽霊が入らないこと」。
   */
  it('幽霊ぶんは払える額に入れない — 前払残高に化ける経路を塞ぐ', () => {
    const groups = buildSchedule([
      p({ customerId: 1, remaining: 300, slipStatus: 'VOID' }),
      p({ customerId: 1, remaining: 1000 }),
    ], '2026-08-02');
    const line = groups[0].lines[0];
    expect(line.remaining).toBe(1300);          // 帳簿に残っている全額は変えない
    expect(line.payableRemaining).toBe(1000);   // 実際に振り込む額
    expect(line.detachedRemaining).toBe(300);   // 払えない額（画面に出す）
    expect(line.payableRemaining + line.detachedRemaining).toBe(line.remaining);
  });

  it('幽霊が無ければ払える額＝残高（通常の日に変化を出さない）', () => {
    const groups = buildSchedule([
      p({ customerId: 1, remaining: 1000, slipStatus: 'LEDGER_CONFIRMED' }),
      p({ customerId: 1, remaining: 500, slipStatus: 'LEDGER_CONFIRMED' }),
    ], '2026-08-02');
    const line = groups[0].lines[0];
    expect(line.payableRemaining).toBe(1500);
    expect(line.detachedRemaining).toBe(0);
    expect(line.hasVoidedSlip).toBe(false);
  });

  it('全部が幽霊なら払える額は 0（支払ボタンを出さない条件）', () => {
    const groups = buildSchedule([
      p({ customerId: 1, remaining: 800, slipStatus: 'VOID' }),
      p({ customerId: 1, remaining: 200, slipStatus: 'DELETED' }),
    ], '2026-08-02');
    const line = groups[0].lines[0];
    expect(line.payableRemaining).toBe(0);
    expect(line.detachedRemaining).toBe(1000);
    expect(line.remaining).toBe(1000);
  });

  it('slipStatus が無い旧応答は幽霊扱いしない（払える額から落とさない）', () => {
    const groups = buildSchedule([p({ customerId: 1, remaining: 700 })], '2026-08-02');
    expect(groups[0].lines[0].payableRemaining).toBe(700);
  });

  it('総額は全期日の合計', () => {
    const groups = buildSchedule([
      p({ dueDate: '2026-09-10', remaining: 1000 }),
      p({ dueDate: '2026-10-10', remaining: 2000 }),
    ], '2026-08-02');
    expect(scheduleTotal(groups)).toBe(3000);
  });
});

describe('全額かどうかの確認', () => {
  /**
   * オーナー運用は「一部だけ払うことはない・必ず全額」。
   * 一致しない額は打ち間違いの可能性が高いので、一度止めて見せる。
   */
  it('未払残高ちょうどなら何も言わない', () => {
    expect(checkFullPayment(50000, 50000)).toEqual({ warning: null, needsConfirm: false });
  });

  it('予定表の1期日ぶんちょうどでも通す（通常運用）', () => {
    // 顧客の総残 80000 のうち、9/1 期日ぶんの 50000 を払う
    expect(checkFullPayment(50000, 80000, 50000).needsConfirm).toBe(false);
  });

  it('足りなければ不足額を出して確認させる', () => {
    const r = checkFullPayment(45000, 50000);
    expect(r.needsConfirm).toBe(true);
    expect(r.warning).toContain('¥5,000');
    expect(r.warning).toContain('一部支払');
  });

  it('超えていれば超過額と前払残高行きを出す', () => {
    const r = checkFullPayment(60000, 50000);
    expect(r.needsConfirm).toBe(true);
    expect(r.warning).toContain('¥10,000');
    expect(r.warning).toContain('前払残高');
  });

  it('予定表の額から1桁ずれても捕まえる（0 が1つ多い打ち間違い）', () => {
    expect(checkFullPayment(500000, 80000, 50000).needsConfirm).toBe(true);
  });

  it('未入力・残高0では黙る（入力途中で赤くしない）', () => {
    expect(checkFullPayment(0, 50000).needsConfirm).toBe(false);
    expect(checkFullPayment(50000, 0).needsConfirm).toBe(false);
  });
});

describe('CSV（対帳・銀行入力用）', () => {
  it('BOM 付き・CRLF・見出しつき', () => {
    const csv = scheduleToCsv(buildSchedule([p({})], '2026-08-02'));
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toContain('支払期日,取引先,件数,請求額,支払済,振込額,伝票番号');
    expect(csv).toContain('\r\n');
  });

  it('取引先名のカンマで列がずれない', () => {
    const csv = scheduleToCsv(buildSchedule([
      p({ customerName: '（株）A, B商店' }),
    ], '2026-08-02'));
    expect(csv).toContain('"（株）A, B商店"');
  });

  it('伝票番号を並べる（対帳で1枚ずつ突き合わせる）', () => {
    const csv = scheduleToCsv(buildSchedule([
      p({ customerId: 1, slipNo: 90001 }),
      p({ customerId: 1, slipNo: 90002 }),
    ], '2026-08-02'));
    expect(csv).toContain('90001 90002');
  });
});
