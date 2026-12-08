import { describe, expect, it } from 'vitest';
import { ApiError } from './api';
import { alreadyConfirmed, LEDGER_ASK, ledgerAsk, ledgerFace, localStamp, parseStamp } from './ledgerConfirm';

describe('出納帳へ記入の確認（Web の LedgerConfirmDialog と同じ）', () => {
  it('出す: 買取（現金・月結・振込）。出さない: 販売・後日払い・記帳を切った', () => {
    expect(ledgerAsk({ slipType: 'PURCHASE', paymentMethod: 'CASH' })).toBe(true);
    expect(ledgerAsk({ slipType: 'PURCHASE', paymentMethod: 'MONTHLY' as any })).toBe(true);
    expect(ledgerAsk({ slipType: 'SALE', paymentMethod: 'CASH' })).toBe(false);
    expect(ledgerAsk({ slipType: 'PURCHASE', paymentMethod: 'PAY_LATER' as any })).toBe(false);
    expect(ledgerAsk({ slipType: 'PURCHASE', paymentMethod: 'CASH', wantLedger: false })).toBe(false);
  });

  it('文言は Web の ja-JP をそのまま。逃げ道は「あとで」', () => {
    expect(LEDGER_ASK.action).toBe('出納帳へ記入');
    expect(LEDGER_ASK.question('38851')).toBe('伝票 No.38851 を出納帳へ記入しますか？');
    expect(LEDGER_ASK.questionGroup('38851・38852', 2)).toBe('伝票 No.38851・38852 の 2 枚を出納帳へ記入しますか？');
    expect(LEDGER_ASK.skip).toBe('あとで');
  });

  it('金額の札: 現金 5 万円以上は印紙代を引いた実際のお支払額・月結は計上額', () => {
    expect(ledgerFace({ slipType: 'PURCHASE', paymentMethod: 'CASH', totalAmount: 48000 })).toMatchObject({ big: 48000, bigLabel: '実際のお支払額（現金）', stamp: false, cash: true });
    expect(ledgerFace({ slipType: 'PURCHASE', paymentMethod: 'CASH', totalAmount: 50000 })).toMatchObject({ big: 49800, stamp: true });
    expect(ledgerFace({ slipType: 'PURCHASE', paymentMethod: 'MONTHLY' as any, totalAmount: 80000 })).toMatchObject({ big: 80000, bigLabel: '計上額', stamp: false, cash: false });
  });

  it('本地の時刻は JST の yyyy-MM-ddTHH:mm:ss（後端 localPrintedAt / confirmedAt の形・時差なし）', () => {
    expect(localStamp(new Date(2026, 10, 18, 9, 5, 7))).toBe('2026-11-18T09:05:07');
  });

  it('台帳から読む: 文字でも Excel の日時の数でも同じ形に。空は無し', () => {
    expect(parseStamp('2026-11-18 09:05:07')).toBe('2026-11-18T09:05:07');
    expect(parseStamp('2026-11-18T09:05:07')).toBe('2026-11-18T09:05:07');
    // Excel は文字の日時を数（1900 起点の日数）に変えることがある
    expect(parseStamp(46344 + (9 * 3600 + 5 * 60 + 7) / 86400)).toBe('2026-11-18T09:05:07');
    expect(parseStamp('')).toBeUndefined();
    expect(parseStamp(null)).toBeUndefined();
    expect(parseStamp('あとで')).toBeUndefined();
  });

  it('もう記入済み（再送・Web で先に記入）は成功と同じ扱い', () => {
    expect(alreadyConfirmed(new ApiError(400, 'この伝票は既に出納帳へ記入済みです'))).toBe(true);
    expect(alreadyConfirmed(new ApiError(400, '伝票が見つかりません: 1'))).toBe(false);
    expect(alreadyConfirmed(new TypeError('Failed to fetch'))).toBe(false);
  });
});
