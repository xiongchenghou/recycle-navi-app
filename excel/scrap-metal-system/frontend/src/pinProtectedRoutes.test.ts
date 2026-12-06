import { describe, it, expect } from 'vitest';
import { DEFAULT_PIN_PROTECTED_PATHS, ALWAYS_PIN_PROTECTED, isPinProtected } from './pinProtectedRoutes';

describe('PIN 保護対象 — 既定と、方針から外せない画面', () => {
  it('既定は 金＋顧客資料 の 10 画面（大王裁定 2026-08-22）+ 仕入統計矩阵（2026-09-01 追補）', () => {
    expect([...DEFAULT_PIN_PROTECTED_PATHS]).toEqual([
      '/cash', '/ledger', '/petty-cash', '/payables', '/receivables',
      '/dashboard', '/reports', '/tax-reports', '/sales-records', '/purchase-matrix', '/customers',
    ]);
  });

  it('🔴 方針が空でも PIN 方針の設定画面は守る（保護を切りに来られない）', () => {
    expect(isPinProtected('/settings/pin-policy', [])).toBe(true);
  });

  it('🔴 自分の PIN を変える画面は ALWAYS に入れない（自己ロックになる）', () => {
    expect([...ALWAYS_PIN_PROTECTED]).not.toContain('/settings/pin');
    expect(isPinProtected('/settings/pin', [])).toBe(false);
  });

  it('🔴 引数を省くと既定で守る（fail-closed。空配列に倒さない）', () => {
    expect(isPinProtected('/cash')).toBe(true);
  });

  it('方針で渡した清单が効く（既定に焼き付いていない）', () => {
    expect(isPinProtected('/cash', ['/payables'])).toBe(false);
    expect(isPinProtected('/payables', ['/payables'])).toBe(true);
  });
});

describe('isPinProtected — 前方一致の境界', () => {
  it('完全一致は対象', () => { expect(isPinProtected('/cash')).toBe(true); });
  it('配下も対象', () => { expect(isPinProtected('/cash/detail')).toBe(true); });
  it('⚠️ 名前が伸びただけの別ルートは対象外', () => {
    expect(isPinProtected('/cashflow')).toBe(false);
    expect(isPinProtected('/customers-export')).toBe(false);
  });
  it('ルートと未登録は対象外', () => {
    expect(isPinProtected('/')).toBe(false);
    expect(isPinProtected('/new-slip')).toBe(false);
    expect(isPinProtected('/history')).toBe(false);
  });
});

describe('isPinProtected — 大小写・パーセントエンコードに関わらず判定する（最終査読 Fix 1）', () => {
  // React Router v6 はデフォルトで caseSensitive=false（大小文字を区別しない）かつ
  // パーセントエンコードを復号してからマッチする。生の文字列比較のままだと
  // 「実際に描画される画面」と「関所が守っていると思っている画面」がずれる。
  it('大文字化されたパスも対象（モバイルの自動大文字化を想定）', () => {
    expect(isPinProtected('/CASH')).toBe(true);
    expect(isPinProtected('/Cash')).toBe(true);
    expect(isPinProtected('/CaSh/detail')).toBe(true);
  });
  it('パーセントエンコードされたパスも対象（%63 = 小文字 c）', () => {
    expect(isPinProtected('/%63ash')).toBe(true);
  });
  it('⚠️ 大小文字を揃えても、名前が伸びただけの別ルートは対象外のまま', () => {
    expect(isPinProtected('/CASHFLOW')).toBe(false);
    expect(isPinProtected('/CUSTOMERS-EXPORT')).toBe(false);
  });
});
