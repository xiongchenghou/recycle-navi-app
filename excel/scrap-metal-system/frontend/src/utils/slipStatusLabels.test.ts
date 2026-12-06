import { describe, it, expect } from 'vitest';
import {
  isDeferredPayment,
  paymentConfirmedLabel,
  PAYMENT_CONFIRM_ACTION_LABEL,
  PAYMENT_CONFIRM_CANCEL_LABEL,
  SALE_RECORD_ACTION_LABEL,
} from './slipStatusLabels';

describe('isDeferredPayment', () => {
  it('月結・振込は「まだ払っていない」側', () => {
    expect(isDeferredPayment('MONTHLY')).toBe(true);
    expect(isDeferredPayment('TRANSFER')).toBe(true);
  });

  it('現金と未指定は「その場で払った」側', () => {
    expect(isDeferredPayment('CASH')).toBe(false);
    // V7 以前の行は payment_method を持たない。既定は現金（後端 COALESCE と同じ）
    expect(isDeferredPayment(null)).toBe(false);
    expect(isDeferredPayment(undefined)).toBe(false);
    expect(isDeferredPayment('')).toBe(false);
  });

  it('未知の支払方法を勝手に「払った」扱いしない…ことはしない（既定は現金側）', () => {
    // 後端の COALESCE(payment_method,'CASH') と揃える。ここだけ別の既定にすると
    // 画面と帳簿で件数が食い違う
    expect(isDeferredPayment('UNKNOWN_METHOD')).toBe(false);
  });
});

describe('paymentConfirmedLabel', () => {
  it('現金の伝票は素の呼び名', () => {
    expect(paymentConfirmedLabel('CASH')).toBe('記入済');
    expect(paymentConfirmedLabel(null)).toBe('記入済');
    expect(paymentConfirmedLabel()).toBe('記入済');
  });

  it('月結・振込は支払方法を名乗る', () => {
    expect(paymentConfirmedLabel('MONTHLY')).toBe('記入済/月結');
    expect(paymentConfirmedLabel('TRANSFER')).toBe('記入済/振込');
  });

  /**
   * ★この 1 本がこのモジュールの存在理由。
   *
   * 月結・振込は出納帳に載っても買掛金が立っただけで一円も出ていない。
   * 現金と同じ顔にすると、取引履歴が「払った」・買掛金画面が「未払」と
   * 同じ伝票について逆のことを言う（本番の出納帳に月結・振込は実在する）。
   */
  it('月結・振込を現金と同じ顔にしない', () => {
    expect(paymentConfirmedLabel('MONTHLY')).not.toBe(paymentConfirmedLabel('CASH'));
    expect(paymentConfirmedLabel('TRANSFER')).not.toBe(paymentConfirmedLabel('CASH'));
  });

  it('記号は含まない（印章は ✓ を付けない・タブは付ける）', () => {
    for (const m of [null, 'CASH', 'MONTHLY', 'TRANSFER']) {
      expect(paymentConfirmedLabel(m)).not.toContain('✓');
    }
  });
});

describe('動作・取消の呼び名', () => {
  it('取消は買掛金の「支払取消」と別の言葉である', () => {
    // PayableService / /payables が「支払取消」を買掛金への支払の取消として使っている。
    // 同じ言葉を出納帳の取消へ持ち込むと、同名別事になる
    expect(PAYMENT_CONFIRM_CANCEL_LABEL).not.toBe('支払取消');
  });

  it('動作と取消は別の言葉（同名にすると押し間違える）', () => {
    expect(PAYMENT_CONFIRM_CANCEL_LABEL).not.toBe(PAYMENT_CONFIRM_ACTION_LABEL);
  });

  /**
   * 大王の裁定（2026-08-18）:「买货就是出纳账，卖货就是卖铁记录」。
   * 動詞を「記入」で揃え、<b>記入先を名前に入れる</b>。ここが字面の唯一の番人。
   */
  it('動作名は記入先を名乗る — 買いは出納帳、売りは売鉄記録', () => {
    expect(PAYMENT_CONFIRM_ACTION_LABEL).toBe('出納帳へ記入');
    expect(SALE_RECORD_ACTION_LABEL).toBe('売鉄記録へ記入');
  });

  it('買いと売りは同じ動詞・違う記入先（対であることが見て分かる）', () => {
    expect(PAYMENT_CONFIRM_ACTION_LABEL).toContain('へ記入');
    expect(SALE_RECORD_ACTION_LABEL).toContain('へ記入');
    expect(PAYMENT_CONFIRM_ACTION_LABEL).not.toBe(SALE_RECORD_ACTION_LABEL);
  });

  it('「支払」と名乗らない — 月結・振込は出納帳に載っても金は出ていない', () => {
    // 取引履歴が「払った」・買掛金画面が「未払」と逆を言う事故を字面で止める
    for (const l of [PAYMENT_CONFIRM_ACTION_LABEL, SALE_RECORD_ACTION_LABEL]) {
      expect(l).not.toContain('支払');
      expect(l).not.toContain('済');
    }
  });
});
