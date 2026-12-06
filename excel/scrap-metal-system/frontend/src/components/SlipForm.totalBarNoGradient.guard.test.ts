import { describe, expect, it } from 'vitest';
import slipFormSource from './SlipForm.tsx?raw';

/**
 * 合計金額の大条に Tailwind の勾配クラスを付けない（订单标签・纯色方案の基準「無渐变」・大王 2026-10-03）。
 * 勾配は background-image:none と透明地に打ち消され、実画面には出ていなかった（2026-10-06 実測）。
 * 死んだクラスを残すと、CSS の打ち消しを外した瞬間に勾配が復活する。
 */
describe('合計大条は勾配クラスを持たない', () => {
  it('SlipForm に totalBarGradient が無い', () => {
    expect(slipFormSource).not.toContain('totalBarGradient');
  });
  it('entry-form__amounts の className に bg-gradient / from- / to- が無い', () => {
    const line = slipFormSource.split('\n').find(l => l.includes('entry-form__amounts') && l.includes('rounded-b-xl'))  // 182: 買取は --handover を条件で足す;
    expect(line).toBeDefined();
    expect(line!).not.toMatch(/bg-gradient|\bfrom-|\bto-|via-/);
  });
  it('SlipForm のどこにも「買取は青→靛・販売は橙→琥珀」の勾配クラスを書かない', () => {
    expect(slipFormSource).not.toMatch(/from-orange-600 to-amber-700|from-blue-600 to-indigo-700/);
  });
});
