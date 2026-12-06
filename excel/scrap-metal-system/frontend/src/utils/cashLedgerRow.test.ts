import { describe, it, expect } from 'vitest';
import {
  ledgerRegistrationLabel,
  ledgerSummaryTail,
  ledgerPaymentLabel,
  isLedgerUnpaid,
  summarizeLedgerUnpaid,
  LEDGER_PAYMENT_JA,
} from './cashLedgerRow';
import type { CashLedgerEntry } from '../types';
import { translate } from '../i18n';

/** 出納帳の 1 行を作る。判定に効く欄だけ差し替える */
function entry(patch: Partial<CashLedgerEntry> = {}): CashLedgerEntry {
  return {
    id: 1,
    entryDate: '2026-08-08',
    slipId: 100,
    slipNo: 90001,
    customerName: '谷口',
    plateNo: '0',
    amount: 37000,
    operatorName: 'UIUX検証',
    confirmedAt: '2026-08-08 10:00:00',
    ...patch,
  };
}

describe('ledgerSummaryTail — 摘要の後半（品目 + 仕入）', () => {
  it('品目を並べて「仕入」で締める（大王の実物の帳簿と同じ形）', () => {
    expect(ledgerSummaryTail({ itemSummary: '鉄くず、銅' })).toBe('鉄くず、銅 仕入');
  });

  it('品目が取れなかった行でも「仕入」は出す（空欄にすると壊れて見える）', () => {
    expect(ledgerSummaryTail({ itemSummary: null })).toBe('仕入');
    expect(ledgerSummaryTail({ itemSummary: '' })).toBe('仕入');
    expect(ledgerSummaryTail({ itemSummary: '   ' })).toBe('仕入');
  });
});

describe('ledgerPaymentLabel — 支払 × 未払の見分け', () => {
  it('現金は買掛金を見ない（渡した瞬間に完了しているので後置きも付けない）', () => {
    const label = ledgerPaymentLabel({ paymentMethod: 'CASH', payableStatus: null });
    expect(label.method).toBe('slip.payment.cash');
    expect(label.suffix).toBeNull();
    expect(label.tone).toBe('cash');
  });

  it('V7 以前の paymentMethod=null は現金として扱う（後端の日次締めと同じ COALESCE）', () => {
    expect(ledgerPaymentLabel({ paymentMethod: null, payableStatus: null }).method).toBe('slip.payment.cash');
  });

  it('現金は買掛金の状態が何であっても現金のまま（見に行かないことの確認）', () => {
    const label = ledgerPaymentLabel({ paymentMethod: 'CASH', payableStatus: 'UNPAID' });
    expect(label.tone).toBe('cash');
    expect(label.suffix).toBeNull();
  });

  it.each([
    ['MONTHLY', 'slip.payment.monthly'],
    ['TRANSFER', 'slip.payment.transfer'],
  ] as const)('%s の未払は open として「未払」を出す', (method, expected) => {
    const label = ledgerPaymentLabel({ paymentMethod: method, payableStatus: 'UNPAID' });
    expect(label.method).toBe(expected);
    expect(label.suffix).toBe('ledgerRow.suffix.unpaid');
    expect(label.tone).toBe('open');
  });

  it('一部払いも open（残額があるので「済」に混ぜてはいけない）', () => {
    const label = ledgerPaymentLabel({ paymentMethod: 'MONTHLY', payableStatus: 'PARTIAL' });
    expect(label.suffix).toBe('ledgerRow.suffix.partial');
    expect(label.tone).toBe('open');
  });

  it('払い終わっていれば settled', () => {
    const label = ledgerPaymentLabel({ paymentMethod: 'TRANSFER', payableStatus: 'PAID' });
    expect(label.suffix).toBe('ledgerRow.suffix.paid');
    expect(label.tone).toBe('settled');
  });

  // ⚠️ ここが一番効く分岐。顧客未登録のまま月結を記帳すると買掛金が立たず、
  //    買掛金画面にも現れないので支払が丸ごと漏れる（幽霊債権の経路）。
  //    null を「済」と同じ顔にすると、事故が起きた行ほど正常に見える。
  it('月結なのに買掛金が無い行は ghost（「済」と混ぜない）', () => {
    const label = ledgerPaymentLabel({ paymentMethod: 'MONTHLY', payableStatus: null });
    expect(label.tone).toBe('ghost');
    expect(label.tone).not.toBe('settled');
    // 文案そのものではなくキーを見る。中身（なぜ危ないか）は三言語とも言っているかで確かめる
    expect(label.title).toBe('ledgerRow.pay.noPayable');
    for (const locale of ['ja-JP', 'zh-CN', 'en-US'] as const) {
      expect(translate(locale, label.title, { method: translate(locale, label.method) }).length, locale)
        .toBeGreaterThan(20);
    }
  });

  it('買掛金が取消された行も ghost（伝票は生きているので確認が要る）', () => {
    const label = ledgerPaymentLabel({ paymentMethod: 'TRANSFER', payableStatus: 'CANCELLED' });
    expect(label.suffix).toBe('ledgerRow.suffix.cancelled');
    expect(label.tone).toBe('ghost');
  });

  it('どの状態でも説明文が空にならない（色の理由を言葉でも持たせる）', () => {
    const states = [null, 'UNPAID', 'PARTIAL', 'PAID', 'CANCELLED'] as const;
    for (const s of states) {
      for (const m of ['CASH', 'MONTHLY', 'TRANSFER', null] as const) {
        expect(ledgerPaymentLabel({ paymentMethod: m, payableStatus: s }).title.length).toBeGreaterThan(0);
      }
    }
  });
});

describe('isLedgerUnpaid / summarizeLedgerUnpaid — 表頭の「未払 N件 ¥X」', () => {
  it('未払・一部払いだけを数える', () => {
    expect(isLedgerUnpaid({ paymentMethod: 'MONTHLY', payableStatus: 'UNPAID' })).toBe(true);
    expect(isLedgerUnpaid({ paymentMethod: 'MONTHLY', payableStatus: 'PARTIAL' })).toBe(true);
    expect(isLedgerUnpaid({ paymentMethod: 'MONTHLY', payableStatus: 'PAID' })).toBe(false);
    expect(isLedgerUnpaid({ paymentMethod: 'CASH', payableStatus: null })).toBe(false);
  });

  it('ghost（買掛金が立っていない月結）は未払として数えない — 別の異常なので混ぜない', () => {
    expect(isLedgerUnpaid({ paymentMethod: 'MONTHLY', payableStatus: null })).toBe(false);
  });

  // 一部払いを伝票金額で数えると、実際より多く未払があるように見える
  it('残額は payableRemaining を足す（伝票金額ではない）', () => {
    const rows = [
      entry({ id: 1, paymentMethod: 'MONTHLY', payableStatus: 'UNPAID', amount: 120000, payableRemaining: 120000 }),
      entry({ id: 2, paymentMethod: 'TRANSFER', payableStatus: 'PARTIAL', amount: 80000, payableRemaining: 50000 }),
      entry({ id: 3, paymentMethod: 'CASH', payableStatus: null, amount: 999999 }),
      entry({ id: 4, paymentMethod: 'MONTHLY', payableStatus: 'PAID', amount: 40000, payableRemaining: 0 }),
    ];
    expect(summarizeLedgerUnpaid(rows)).toEqual({ count: 2, total: 170000 });
  });

  it('残額が来ていない行は 0 として足す（件数だけは正しく出す）', () => {
    const rows = [entry({ paymentMethod: 'MONTHLY', payableStatus: 'UNPAID', payableRemaining: null })];
    expect(summarizeLedgerUnpaid(rows)).toEqual({ count: 1, total: 0 });
  });

  it('全部現金の日は 0 件（この数年の正常な運用がそのまま静かになること）', () => {
    const rows = [entry({ id: 1 }), entry({ id: 2, paymentMethod: 'CASH' })];
    expect(summarizeLedgerUnpaid(rows)).toEqual({ count: 0, total: 0 });
  });

  it('空配列でも落ちない', () => {
    expect(summarizeLedgerUnpaid([])).toEqual({ count: 0, total: 0 });
  });
});

describe('CSV 用の日本語は、返しうるキーを全部持っている', () => {
  // 欠けると CSV に undefined が出る。画面は i18n に落ちるので気づけない
  const ALL_STATES = [undefined, 'UNPAID', 'PARTIAL', 'PAID', 'CANCELLED', 'GHOST'] as const;
  const ALL_METHODS = [undefined, 'CASH', 'MONTHLY', 'TRANSFER'] as const;
  it.each(ALL_METHODS)('%s × 全状態のキーが CSV 辞書に在る', (method) => {
    for (const st of ALL_STATES) {
      const label = ledgerPaymentLabel({ paymentMethod: method ?? null, payableStatus: st ?? null } as never);
      expect(LEDGER_PAYMENT_JA[label.method], `method=${label.method}`).toBeTruthy();
      if (label.suffix) expect(LEDGER_PAYMENT_JA[label.suffix], `suffix=${label.suffix}`).toBeTruthy();
    }
  });
});

describe('ledgerRegistrationLabel — 顧客名の後ろの登録番号（大王 09-27）', () => {
  it('番号があれば全角括弧で添える', () => {
    expect(ledgerRegistrationLabel({ invoiceRegistration: 'T1234567890123' })).toBe('（T1234567890123）');
  });
  it('番号の無い客（個人）は空文字 —— 場所を取らない', () => {
    expect(ledgerRegistrationLabel({ invoiceRegistration: null })).toBe('');
    expect(ledgerRegistrationLabel({})).toBe('');
    expect(ledgerRegistrationLabel({ invoiceRegistration: '  ' })).toBe('');
  });
});

describe('ledgerPaymentLabel — 後日払いを払った日の行', () => {
  it('画面は「後日払い」と名乗る・未払には数えない', () => {
    const e = entry({ paymentMethod: 'CASH', payLater: true });
    const label = ledgerPaymentLabel(e);
    expect(label.method).toBe('slip.payment.payLater');
    expect(translate('ja-JP', label.method)).toBe('後日払い');
    expect(isLedgerUnpaid(e)).toBe(false);
  });

  it('CSV は「現金」のまま（その日に現金が出た・Excel 関数が逐字で見る）', () => {
    expect(LEDGER_PAYMENT_JA[ledgerPaymentLabel(entry({ payLater: true })).method]).toBe('現金');
  });

  it('印が無い行はこれまでどおり', () => {
    expect(ledgerPaymentLabel(entry({ paymentMethod: 'CASH' })).method).toBe('slip.payment.cash');
  });
});
