import { describe, it, expect } from 'vitest';
import counterTabletPageSrc from '../pages/CounterTabletPage.tsx?raw';
import slipFormSrc from '../components/SlipForm.tsx?raw';

/**
 * G3（裁定 185 ②）の繋ぎ目を字面で釘付けにする。頁が件数を面へ渡し忘れても例外も赤も出ず、
 * iPad に「計量しています」が出ないだけになる。PC は管理だけの受付へ送らない（車牌の送りと同じ形）。
 */
function codeOnly(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}
const count = (src: string, needle: string) => codeOnly(src).split(needle).length - 1;

describe('G3 計量中の品目数の繋ぎ目', () => {
  it('読めている（母数）', () => {
    expect(counterTabletPageSrc.length).toBeGreaterThan(20_000);
    expect(slipFormSrc.length).toBeGreaterThan(100_000);
  });

  it('iPad の頁は display の件数を明細の面へ渡す', () => {
    // 明細の面は 2 か所（普通の頁と、拆単の「署名の前に自分の分」）
    expect(count(counterTabletPageSrc, 'weighingItems={display.weighingItems}')).toBe(2);
  });

  it('PC は管理だけの受付へ送らない', () => {
    expect(count(slipFormSrc,
      'const now: WeighingSent = { sessionId: counterSession?.managementOnly ? null : counterSession?.id ?? null, count: weighingCount };')).toBe(1);
  });
});
