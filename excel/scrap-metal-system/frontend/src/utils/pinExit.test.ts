import { describe, it, expect } from 'vitest';
import { safeExitPath } from './pinExit';
import { isPinProtected, DEFAULT_PIN_PROTECTED_PATHS } from '../pinProtectedRoutes';

/**
 * 「PIN を入れずに閉じる」の行き先。
 * 守るのは 1 つだけ: <b>返した先が必ず開けること</b>。
 * 保護対象を返したら、閉じるボタンを押しても関所が出続ける＝閉じられない。
 */
describe('safeExitPath — 閉じたときの行き先', () => {
  it('既定の方針なら伝票入力へ（全ロールの CTA・保護対象外）', () => {
    expect(safeExitPath(DEFAULT_PIN_PROTECTED_PATHS, 'ADMIN')).toBe('/new-slip');
    expect(safeExitPath(DEFAULT_PIN_PROTECTED_PATHS, 'OPERATOR')).toBe('/new-slip');
  });

  it('伝票入力も保護されたら、別の開ける画面を探す', () => {
    const paths = [...DEFAULT_PIN_PROTECTED_PATHS, '/new-slip'];
    const to = safeExitPath(paths, 'ADMIN');
    expect(to).not.toBe('/new-slip');
    expect(isPinProtected(to, paths)).toBe(false);
  });

  it('🔴 全部保護されても、必ず開ける先を返す（閉じるボタンが死なない）', () => {
    const everything = [
      '/new-slip', '/history', '/customers', '/products', '/cash', '/ledger',
      '/petty-cash', '/payables', '/receivables', '/dashboard', '/reports',
      '/tax-reports', '/sales-records', '/public-prices', '/sync-health',
      '/settings/appearance', '/settings/remarks', '/settings/company',
      '/settings/expense-accounts', '/settings/notifications', '/settings/operators',
      '/settings/pin-policy',
    ];
    for (const role of ['ADMIN', 'OPERATOR', null]) {
      const to = safeExitPath(everything, role);
      expect(isPinProtected(to, everything), `role=${role} の行き先 ${to} が保護されている`).toBe(false);
    }
  });

  it('ロールで見えない画面へは送らない（OPERATOR を ADMIN 専用画面へ落とさない）', () => {
    // 伝票入力だけ保護 → 次の候補は OPERATOR にも見える画面であること
    const paths = ['/new-slip'];
    const to = safeExitPath(paths, 'OPERATOR');
    expect(['/dashboard', '/reports', '/tax-reports', '/sales-records',
            '/receivables', '/public-prices', '/settings/company',
            '/settings/expense-accounts', '/settings/notifications',
            '/settings/operators', '/settings/pin-policy']).not.toContain(to);
  });

  it('role が null（restore 失敗）でも落ちない', () => {
    expect(typeof safeExitPath(DEFAULT_PIN_PROTECTED_PATHS, null)).toBe('string');
  });
});
