import { describe, it, expect } from 'vitest';
import { planInlineCount, FIT_SAFETY_PX } from './navFit';

describe('planInlineCount — 測れない入力は必ず 0（全部「その他」へ倒す）', () => {
  it('項目が無ければ 0', () => {
    expect(planInlineCount({ edges: [], avail: 800 })).toBe(0);
  });

  it('幅が 0 なら 0', () => {
    expect(planInlineCount({ edges: [100, 200], avail: 0 })).toBe(0);
  });

  it('幅が負なら 0', () => {
    expect(planInlineCount({ edges: [100, 200], avail: -50 })).toBe(0);
  });

  it('幅が NaN なら 0', () => {
    expect(planInlineCount({ edges: [100, 200], avail: NaN })).toBe(0);
  });

  it('⭐ jsdom のように右端が全部 0 なら 0 — 「測れない環境では何も並べない」を仕様として固定する', () => {
    expect(planInlineCount({ edges: [0, 0, 0, 0], avail: 0 })).toBe(0);
    // 幅だけ取れて項目が測れない、という中途半端な場合も 0 へ倒す
    expect(planInlineCount({ edges: [0, 0, 0, 0], avail: 900 })).toBe(0);
  });

  it('右端が単調増加でなければ 0（並べ替え途中の壊れた採寸）', () => {
    expect(planInlineCount({ edges: [100, 90, 300], avail: 900 })).toBe(0);
    expect(planInlineCount({ edges: [100, 100], avail: 900 })).toBe(0);
  });

  it('右端に NaN や負が混ざれば 0', () => {
    expect(planInlineCount({ edges: [100, NaN, 300], avail: 900 })).toBe(0);
    expect(planInlineCount({ edges: [-1, 200], avail: 900 })).toBe(0);
  });
});

describe('planInlineCount — 収まる個数', () => {
  it('全部入るなら全部', () => {
    expect(planInlineCount({ edges: [100, 200, 300], avail: 900 })).toBe(3);
  });

  it('途中で切れる', () => {
    // budget = 250 - 4 = 246 → 200 は入る、300 は入らない
    expect(planInlineCount({ edges: [100, 200, 300], avail: 250 })).toBe(2);
  });

  it('1 つも入らないなら 0', () => {
    expect(planInlineCount({ edges: [500, 600], avail: 100 })).toBe(0);
  });

  it('⭐ 境界: ちょうど budget なら入る / 1px 超えたら入らない', () => {
    const avail = 300;
    const budget = avail - FIT_SAFETY_PX; // 296
    expect(planInlineCount({ edges: [budget], avail })).toBe(1);
    expect(planInlineCount({ edges: [budget + 1], avail })).toBe(0);
  });

  it('⭐ 安全余白は「少なく出す」側に効く（外すと 1 個多く出てしまう）', () => {
    // 右端が幅ちょうどの項目は、余白が無ければ入ってしまう
    expect(planInlineCount({ edges: [300], avail: 300 })).toBe(0);
  });

  it('後ろが入らなくても前は数える（先頭からの連続）', () => {
    expect(planInlineCount({ edges: [50, 100, 5000, 5001], avail: 200 })).toBe(2);
  });
});
