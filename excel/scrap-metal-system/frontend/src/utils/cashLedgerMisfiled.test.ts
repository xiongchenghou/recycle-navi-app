import { describe, it, expect } from 'vitest';
import type { LedgerMisfiledRow } from '../types';
import { translate } from '../i18n';

/** 純関数へ渡す訳し手。日本語で引く — 既存の断言（日本語の文案）をそのまま活かすため */
const jt = (key: Parameters<typeof describeMisfiledRepair>[1] extends (k: infer K, p?: infer P) => string ? K : never,
            params?: Parameters<typeof describeMisfiledRepair>[1] extends (k: infer K, p?: infer P) => string ? P : never) =>
  translate('ja-JP', key, params);

import {
  canRepairMisfiled,
  describeMisfiledRepair,
  misfiledBlockedReason,
  misfiledFace,
  summarizeMisfiled,
} from './cashLedgerMisfiled';

/** 本番の残骸そのままの形（V48 が名指しした 39979 富山繫 ¥282,920） */
function row(overrides: Partial<LedgerMisfiledRow> = {}): LedgerMisfiledRow {
  return {
    entryId: 11,
    entryDate: '2026-08-13',
    slipId: 7,
    slipNo: 39979,
    customerName: '富山繫',
    amount: 282920,
    paymentMethod: 'CASH',
    slipType: 'SALE',
    slipVersion: 3,
    customerSalesPartner: true,
    reason: 'SALE_IN_LEDGER',
    ...overrides,
  };
}

const suspect = row({
  slipNo: 40001,
  slipType: 'PURCHASE',
  reason: 'SALES_PARTNER_AS_PURCHASE',
  amount: 100000,
});

describe('summarizeMisfiled', () => {
  it('空なら全部 0', () => {
    expect(summarizeMisfiled([])).toEqual({ count: 0, totalAmount: 0, saleCount: 0, suspectCount: 0 });
  });

  it('2 つの理由を別々に数える（直し方が違うので混ぜない）', () => {
    const s = summarizeMisfiled([row(), suspect, row({ entryId: 12, slipNo: 39991, amount: 154500 })]);
    expect(s.count).toBe(3);
    expect(s.saleCount).toBe(2);
    expect(s.suspectCount).toBe(1);
    expect(s.totalAmount).toBe(282920 + 100000 + 154500);
  });
});

describe('misfiledFace', () => {
  it('売り伝票は error（確実に間違っている）', () => {
    expect(misfiledFace(row())).toEqual({ label: 'ledgerFix.face.saleSlip', tone: 'error' });
  });

  it('相手が売り先なだけなら warn（人が見て決める）', () => {
    expect(misfiledFace(suspect)).toEqual({ label: 'ledgerFix.face.partnerIsBuyer', tone: 'warn' });
  });
});

describe('canRepairMisfiled', () => {
  it('ADMIN・現金なら押せる', () => {
    expect(canRepairMisfiled(row(), 'ADMIN')).toBe(true);
  });

  it('支払方法が未設定（旧行）も現金扱いで押せる', () => {
    expect(canRepairMisfiled(row({ paymentMethod: null }), 'ADMIN')).toBe(true);
  });

  it.each(['OPERATOR', null, undefined])('ADMIN 以外は押せない: %s', (role) => {
    expect(canRepairMisfiled(row(), role)).toBe(false);
  });

  it.each(['MONTHLY', 'TRANSFER'] as const)(
    '%s は押せない — 後端が必ず断る（「後払いの約束」が黙って消えるのを防ぐ規則）',
    (method) => {
      expect(canRepairMisfiled(row({ paymentMethod: method }), 'ADMIN')).toBe(false);
    }
  );
});

describe('misfiledBlockedReason', () => {
  it('押せるときは理由なし', () => {
    expect(misfiledBlockedReason(row(), 'ADMIN')).toBeNull();
  });

  it('権限が無い理由を黙らせない', () => {
    expect(misfiledBlockedReason(row(), 'OPERATOR')).toBe('ledger.fix.blocked.adminOnly');
  });

  it('月結・振込は「先に支払方法を直す」と言う', () => {
    expect(misfiledBlockedReason(row({ paymentMethod: 'TRANSFER' }), 'ADMIN')).toBe('ledger.fix.blocked.paymentFirst');
  });
});

describe('describeMisfiledRepair', () => {
  const text = describeMisfiledRepair(row(), jt);

  it('取り消せないことを言う', () => {
    expect(text).toContain('取り消せません');
  });

  it('その日の買いがいくら減るかを金額で言う', () => {
    expect(text).toContain('2026-08-13');
    expect(text).toContain('¥282,920');
  });

  it('在庫・買掛金・売掛金に何が起きるかを列挙する', () => {
    expect(text).toContain('在庫の入庫を取り消します');
    expect(text).toContain('買掛金があれば取り消します');
    expect(text).toContain('売掛金');
  });

  /**
   * 一番間違えられやすい 2 点。売鉄記録の述語は判定境界（2026-09-01）より前の伝票を
   * 「相手が売り先なら売り」と数えるので、これらは**既に売上として計上されている**。
   * つまり今は同じ金額が売上にも仕入にも立っている二重計上で、この訂正はそれを解消する。
   * ここを書かないと「押したのに売鉄記録が変わらない＝何も起きていない」と読まれる。
   */
  it('金額が売鉄の口径で再計算されることを言う（大王の裁定 2026-09-02）', () => {
    expect(text).toContain('再計算');
    expect(text).not.toContain('金額は変わりません');
    expect(text).toContain('既に売上として数えられています');
  });

  it('相手が売り先でないときは売鉄記録の注記を出さない（嘘になる）', () => {
    const t = describeMisfiledRepair(row({ customerSalesPartner: false }), jt);
    expect(t).not.toContain('既に売上として数えられています');
  });

  it('取引先名が無くても落ちない', () => {
    expect(describeMisfiledRepair(row({ customerName: null }), jt)).toContain('取引先不明');
  });
});
