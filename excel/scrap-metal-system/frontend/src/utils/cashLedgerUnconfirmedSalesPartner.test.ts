import { describe, it, expect } from 'vitest';
import type { LedgerUnconfirmedSalesPartnerRow } from '../types';
import {
  canCorrectUnconfirmedSalesPartner,
  describeUnconfirmedSalesPartnerCorrection,
  summarizeUnconfirmedSalesPartner,
  unconfirmedSalesPartnerBlockedReason,
} from './cashLedgerUnconfirmedSalesPartner';
import { translate } from '../i18n';

/** 純関数へ渡す訳し手。日本語で引く — 既存の断言（日本語の文案）をそのまま活かすため */
const jt: Parameters<typeof describeUnconfirmedSalesPartnerCorrection>[1] = (key, params) =>
  translate('ja-JP', key, params);

/** 大王が本番で実際に見つけた実例そのままの形（北村金属・115日放置） */
function row(overrides: Partial<LedgerUnconfirmedSalesPartnerRow> = {}): LedgerUnconfirmedSalesPartnerRow {
  return {
    slipId: 7,
    slipNo: 43265,
    customerName: '北村金属',
    amount: 21721700,
    paymentMethod: 'CASH',
    printedAt: '2026-04-30 10:00:00',
    slipVersion: 2,
    ...overrides,
  };
}

describe('summarizeUnconfirmedSalesPartner', () => {
  it('空なら全部 0', () => {
    expect(summarizeUnconfirmedSalesPartner([])).toEqual({ count: 0, totalAmount: 0 });
  });

  it('件数と合計金額を数える', () => {
    const s = summarizeUnconfirmedSalesPartner([row(), row({ slipId: 8, slipNo: 43334, amount: 19600980 })]);
    expect(s.count).toBe(2);
    expect(s.totalAmount).toBe(21721700 + 19600980);
  });
});

describe('canCorrectUnconfirmedSalesPartner', () => {
  it('ADMIN・現金なら押せる', () => {
    expect(canCorrectUnconfirmedSalesPartner(row(), 'ADMIN')).toBe(true);
  });

  it('支払方法が未設定（旧行）も現金扱いで押せる', () => {
    expect(canCorrectUnconfirmedSalesPartner(row({ paymentMethod: null }), 'ADMIN')).toBe(true);
  });

  it.each(['OPERATOR', null, undefined])('ADMIN 以外は押せない: %s', (role) => {
    expect(canCorrectUnconfirmedSalesPartner(row(), role)).toBe(false);
  });

  it.each(['MONTHLY', 'TRANSFER'] as const)(
    '%s は押せない — 後端 correctSlipType が必ず断る（「後払いの約束」が黙って消えるのを防ぐ規則）',
    (method) => {
      expect(canCorrectUnconfirmedSalesPartner(row({ paymentMethod: method }), 'ADMIN')).toBe(false);
    }
  );
});

describe('unconfirmedSalesPartnerBlockedReason', () => {
  it('押せるときは理由なし', () => {
    expect(unconfirmedSalesPartnerBlockedReason(row(), 'ADMIN')).toBeNull();
  });

  it('権限が無い理由を黙らせない', () => {
    expect(unconfirmedSalesPartnerBlockedReason(row(), 'OPERATOR')).toBe('ledger.fix.blocked.adminOnly');
  });

  it('月結・振込は「先に支払方法を直す」と言う', () => {
    expect(unconfirmedSalesPartnerBlockedReason(row({ paymentMethod: 'TRANSFER' }), 'ADMIN'))
      .toBe('ledger.fix.blocked.paymentFirst');
  });
});

describe('describeUnconfirmedSalesPartnerCorrection', () => {
  const text = describeUnconfirmedSalesPartnerCorrection(row(), jt);

  it('取り消せないことを言う', () => {
    expect(text).toContain('取り消せません');
  });

  it('伝票番号と客先名と金額を言う', () => {
    expect(text).toContain('43265');
    expect(text).toContain('北村金属');
    expect(text).toContain('¥21,721,700');
  });

  it('金額が売鉄の口径で再計算されることを言う（大王の裁定 2026-09-02）', () => {
    expect(text).toContain('再計算');
    expect(text).toContain('外税');
    expect(text).not.toContain('金額は変わりません');
  });

  /**
   * misfiled 用（`describeMisfiledRepair`）との違いが要点。この伝票はまだ出納帳にも
   * 在庫にも買掛金にも触れていないので、それらを取り消すという嘘を書いてはいけない。
   */
  it('出納帳・在庫・買掛金の話を一切書かない（まだ何も起きていないので嘘になる）', () => {
    expect(text).not.toContain('出納帳から');
    expect(text).not.toContain('在庫');
    expect(text).not.toContain('買掛金');
  });

  it('まだ売上に計上しないことを言う（自動で計上まで進めない）', () => {
    expect(text).toContain('まだ売上には計上しません');
  });

  it('取引先名が無くても落ちない', () => {
    expect(describeUnconfirmedSalesPartnerCorrection(row({ customerName: null }), jt))
      .toContain('取引先不明');
  });
});
