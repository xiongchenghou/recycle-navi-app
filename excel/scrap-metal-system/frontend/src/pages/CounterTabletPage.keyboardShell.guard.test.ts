import { describe, expect, it } from 'vitest';
import pageSrc from './CounterTabletPage.tsx?raw';

/**
 * iPad のキーボード（大王 2026-09-27 実機・Q-20260927-15 ①）。殻は高さだけでなく<b>位置</b>も
 * 見えている窓へ合わせる —— 合わせないと、記入欄がキーボードの線より下に在るとき iOS が窓を下へずらし
 * （visualViewport.offsetTop > 0）、殻は上に取り残されて窓に殻の下の白が映る（「その他」で上半分が真っ白）。
 * ⚠️ PC のブラウザでは再現できない。ここは配線（殻の style が offset を使っていること）を固定し、
 * 実機の確認は大王／店の iPad で行う。
 */
describe('受付 iPad の殻とキーボード', () => {
  it('🔴 殻は visualViewport の offsetTop だけ下げる（高さの追従だけでは白が出る）', () => {
    expect(pageSrc).toContain('setOffset(visibleShellOffset(vv))');
    expect(pageSrc).toMatch(/transform: `translateY\(\$\{visibleOffset\}px\)`/);
    // 母数: 高さの追従はこれまでどおり在る
    expect(pageSrc).toContain('visibleShellHeight(vv, window.innerHeight)');
  });
});
