import { describe, it, expect } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';

/**
 * 「証件は別の登録客と一致しました」で保存を止めた赤帯に、出口のボタンが結ばれていることを字面で固定する（2026-09-26）。
 * 判断は shouldOfferVerifiedOtherExit（単体で固定）。ここは SlipForm がそれを使い、ボタンが正しい動作へ繋がっているかだけ。
 */
function bodyOf(name: string): string {
  const start = slipFormSrc.indexOf(`const ${name} = useCallback(`);
  expect(start, `${name} が見つからない`).toBeGreaterThan(-1);
  return slipFormSrc.slice(start, slipFormSrc.indexOf('\n  }, [', start));
}

describe('証明書と別人で止めた赤帯の出口', () => {
  it('止めるときに出口の相手（証明書で確かめた方）を覚える', () => {
    expect(bodyOf('markCounterVerifiedOther')).toMatch(/setVerifiedOtherExit\(\{ customerId: verifiedOther, customer, name: who\.name \}\)/);
  });

  it('赤帯は shouldOfferVerifiedOtherExit で出口を出し、「切り替える」は選択の正規の入口 selectCustomer を通る', () => {
    const banner = slipFormSrc.slice(slipFormSrc.indexOf('{/* エラーバナー */}'), slipFormSrc.indexOf('{/* 印紙代警告は下部フッターに移動 */}'));
    expect(banner.length, 'エラーバナーの範囲が取れていない').toBeGreaterThan(200);
    expect(banner).toMatch(/shouldOfferVerifiedOtherExit\(tab, verifiedOtherExit\)/);
    expect(banner).toMatch(/void selectCustomer\(target\)\.then\(\(\) => clearError\(tabId\)\)/);
    expect(banner).toMatch(/slip\.customerIdentity\.switchToVerified/);
    expect(banner).toMatch(/slip\.customerIdentity\.repickCustomer/);
  });
});
