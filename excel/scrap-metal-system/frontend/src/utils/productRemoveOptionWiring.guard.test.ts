import { describe, expect, it } from 'vitest';
import slipFormSrc from '../components/SlipForm.tsx?raw';
import newSlipSrc from '../pages/NewSlip.tsx?raw';
import selectorSrc from '../components/ProductSelector.tsx?raw';

/**
 * 右クリック「選択肢から外す…」の繋ぎ目（A の査読 #578）。1 つ外れても例外も赤も出ず、
 * 外しても品目一覧が変わらない／メニュー項目が出ない、になるので字面で固定する。
 */
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const count = (s: string, n: string) => code(s).split(n).length - 1;

describe('品目の「選択肢から外す」の配線', () => {
  it('母数', () => {
    expect(slipFormSrc.length).toBeGreaterThan(100_000);
    expect(selectorSrc.length).toBeGreaterThan(50_000);
  });
  it('NewSlip が一覧の取り直しを SlipForm へ渡し、SlipForm が ProductSelector へ転送する', () => {
    expect(count(newSlipSrc, 'onProductsChanged={reloadProducts}')).toBe(1);
    expect(count(slipFormSrc, 'onProductsChanged={onProductsChanged}')).toBe(1);
  });
  it('取り直しの失敗は黙らない', () => {
    expect(count(newSlipSrc, '.catch((error: unknown) => toast.error(getApiErrorMessage(error)))')).toBeGreaterThanOrEqual(1);
  });
});
