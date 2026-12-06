// 開単頁は整頁で巻けない・巻けるのは品目明細だけ（大王 2026-11-25「允许上下滚动的只有明细部分啊」）。
// 右栏は中身の高さを決めて置くので、器より高い段を選ぶと頁ごと巻ける。段の表（ENTRY_RAIL_TIERS）と CSS の数字を足し算で突き合わせる。
import { describe, expect, it } from 'vitest';
import { cssOnly } from './testing/sourceGuards';
import compactSrc from '../styles/entry-compact.css?raw';
import indexSrc from '../styles/index.css?raw';
import checkoutSrc from '../styles/rail-checkout.css?raw';
import slipForm from '../components/SlipForm.tsx?raw';
import { ENTRY_RAIL_GAP_PX, ENTRY_RAIL_TIERS, entryRailTier } from './entryRail';

const compact = cssOnly(compactSrc);
const checkout = cssOnly(checkoutSrc);
const num = (m: RegExpMatchArray | null, what: string): number => {
  if (!m) throw new Error(`${what} が見つからない`);
  return Number(m[1]);
};
const SEGMENTS = ['status', 'money', 'hint', 'main', 'tools'] as const;
const BORDER = 2; // .rail-co の枠 上下 1px ずつ（box-sizing: border-box）

/** 素の規則（段が付かないとき）の塊。金額卡だけは余りを吸って伸びる（flex: 1 0）ので基準の高さを読む */
const base = (seg: string) => num(checkout.match(new RegExp(`(?:^|\\n)\\.rail-co__${seg} \\{[^}]*?flex: [01] 0 (\\d+)px`)), `素の ${seg}`);
const LOW = "\\.entry-form__rail:is\\(\\[data-rail-tier='low'\\], \\[data-rail-tier='tiny'\\], \\[data-rail-tier='scroll'\\]\\) ";
const low = (seg: string) => num(checkout.match(new RegExp(`${LOW}\\.rail-co__${seg} \\{ flex-basis: (\\d+)px;${seg === 'money' ? '' : ' height: \\1px;'}`)), `低い段の ${seg}`);
const baseBox = () => {
  const m = checkout.match(/(?:^|\n)\.rail-co \{[^}]*?gap: (\d+)px; padding: (\d+)px;/);
  return { gap: num(m, '素の gap'), pad: Number(m![2]) };
};
const lowBox = () => {
  const m = checkout.match(new RegExp(`${LOW}\\.rail-co \\{ gap: (\\d+)px; padding: (\\d+)px 14px; \\}`));
  return { gap: num(m, '低い段の gap'), pad: Number(m![2]) };
};
const total = (seg: (s: string) => number, box: { gap: number; pad: number }) =>
  SEGMENTS.reduce((sum, s) => sum + seg(s), 0) + box.gap * (SEGMENTS.length - 1) + box.pad * 2 + BORDER;

describe('右栏の段: 表の数字が CSS の足し算と合う', () => {
  const by = Object.fromEntries(ENTRY_RAIL_TIERS.map(x => [x.tier, x]));

  it('結算区: 素は 514・低い段は 436（回頭路行 44px を畳んだ後・2026-11-25）', () => {
    expect(by.tall.checkoutPx).toBe(514);
    expect(by.low.checkoutPx).toBe(436);
    expect(total(base, baseBox())).toBe(by.tall.checkoutPx);
    expect(by.mid.checkoutPx).toBe(by.tall.checkoutPx);
    expect(total(low, lowBox())).toBe(by.low.checkoutPx);
    expect(by.tiny.checkoutPx).toBe(by.low.checkoutPx);
  });

  it('余った高さは金額卡の大きい数の帯が吸う（状態で変わらない）・回頭路行は残っていない', () => {
    const money = checkout.match(/(?:^|\n)\.rail-co__money \{[^}]*\}/)?.[0] ?? '';
    const big = checkout.match(/(?:^|\n)\.rail-co__big \{[^}]*\}/)?.[0] ?? '';
    expect(money).toMatch(/flex: 1 0 262px;/);
    expect(big).toMatch(/flex: 1 0 84px;/);
    const lowRules = [...checkout.matchAll(new RegExp(`${LOW}\\.rail-co__(?:money|big) \\{[^}]*\\}`, 'g'))].map(m => m[0]);
    expect(lowRules).toHaveLength(2);
    for (const rule of [money, big, ...lowRules]) expect(rule).not.toMatch(/[^-]height: /);
    expect(checkoutSrc).not.toContain('rail-co__back');
  });

  it('状態行の右端の席は 32px（低い段は 30px）で、状態行の高さに収まる', () => {
    const slot = num(checkout.match(/(?:^|\n)\.rail-co__action \{[^}]*?height: (\d+)px;/), '素の席');
    const lowSlot = num(checkout.match(new RegExp(`${LOW}\\.rail-co__action \\{ height: (\\d+)px; \\}`)), '低い段の席');
    expect([slot, lowSlot]).toEqual([32, 30]);
    expect(slot).toBeLessThanOrEqual(base('status'));
    expect(lowSlot).toBeLessThanOrEqual(low('status'));
  });

  it('計量の格: tall 296 / mid・low 250 / tiny・scroll 200', () => {
    expect(num(compact.match(/\.entry-form--rail \{ --entry-rail-w: \d+px; --entry-rail-scale-h: (\d+)px; \}/), 'tall の格')).toBe(by.tall.scalePx);
    const step = (a: string, b: string) => num(compact.match(new RegExp(`:is\\(\\[data-rail-tier='${a}'\\], \\[data-rail-tier='${b}'\\]\\) \\{ --entry-rail-scale-h: (\\d+)px; \\}`)), `${a} の格`);
    expect(step('mid', 'low')).toBe(by.mid.scalePx);
    expect(by.low.scalePx).toBe(by.mid.scalePx);
    expect(step('tiny', 'scroll')).toBe(by.tiny.scalePx);
  });

  it('格と結算区の間は 8px', () => {
    const rail = compact.match(/\.entry-form\.entry-form--rail \.entry-form__rail \{[^}]*\}/)?.[0] ?? '';
    expect(rail).toMatch(/gap: var\(--slip-gap, 8px\);/);
    expect(num(cssOnly(indexSrc).match(/\n\.entry-form \{ --slip-gap: (\d+)px;/), '開単頁の --slip-gap')).toBe(ENTRY_RAIL_GAP_PX);
  });

  it('高い段から順に並び、どの段も器の高さに収まる（頁が巻けない）', () => {
    const needs = ENTRY_RAIL_TIERS.map(x => x.scalePx + ENTRY_RAIL_GAP_PX + x.checkoutPx);
    expect(needs).toEqual([818, 772, 694, 644]);
    for (let px = 644; px <= 1200; px++) {
      const t = by[entryRailTier(px)!];
      expect(t.scalePx + ENTRY_RAIL_GAP_PX + t.checkoutPx, `${px}px`).toBeLessThanOrEqual(px);
    }
  });
});

describe('entryRailTier', () => {
  it.each([[1009, 'tall'], [818, 'tall'], [817, 'mid'], [772, 'mid'], [771, 'low'], [694, 'low'], [693, 'tiny'], [644, 'tiny'], [643, 'scroll'], [1, 'scroll']] as const)('%d → %s', (px, tier) => {
    expect(entryRailTier(px)).toBe(tier);
  });
  it.each([0, -1, NaN, Infinity])('測れない（%s）ときは null＝前の段を保つ', px => {
    expect(entryRailTier(px)).toBeNull();
  });
});

describe('段は器の高さで決める', () => {
  it('画面の高さ（@media max-height）で計量の格を決めない —— 菜单が上／下だと 65px ずれて頁が巻けた', () => {
    expect(compact).not.toMatch(/@media[^{]*max-height[^{]*\{[^@]*--entry-rail-scale-h/);
  });
  it('測った段を柱に付けている', () => {
    expect(slipForm).toMatch(/<aside ref=\{railRef\} className="entry-form__rail"[^>]*data-rail-tier=\{railTier\}/);
    expect(slipForm).toMatch(/entryRailTier\(el\.clientHeight\)/);
  });
  it('一番低い段だけ柱の中が巻ける（釦を切らない）', () => {
    expect(compact).toMatch(/\.entry-form__rail\[data-rail-tier='scroll'\] \{ overflow-y: auto;/);
  });
});

describe('合計行の − ＝ は縦の罫線の上に置かない（大王 2026-11-25）', () => {
  const op = compact.match(/\.entry-form__total-row \.entry-form__total-op \{[^}]*\}/)?.[0] ?? '';
  it('格の左の内側 4px・横へずらさない', () => {
    expect(op).toMatch(/left: 4px;/);
    expect(op).toMatch(/transform: translateY\(-50%\);/);
    expect(op).not.toMatch(/translate\(-50%/);
  });
  it('欧文の半角の字体（和文だと全角になって長い数の頭に重なる）・正味は全角の ＝ を使わない', () => {
    expect(op).toMatch(/font-family: "Segoe UI", Arial/);
    expect(slipForm).not.toContain("'＝'");
  });
});
