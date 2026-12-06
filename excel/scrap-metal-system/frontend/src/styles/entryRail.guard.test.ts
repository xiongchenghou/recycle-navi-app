import { describe, expect, it } from 'vitest';
import entryCompactCss from './entry-compact.css?raw';
import printCueCss from './print-cue.css?raw';
import { ENTRY_RAIL_CHROME_PX, ENTRY_RAIL_MIN_WIDTH, ENTRY_RAIL_WIDTH_PX, entryRailMinWidth } from '../utils/entryRail';
import { PANEL_PX, RAIL_PX } from '../utils/navMenu';
import { TABLE_MIN_WIDTH_PX } from '../utils/slipItemColumns';

/**
 * 右栏（大王 2026-11-18 問答卡・D 稿 UxChLyCjfkcAqjBqm2xNsx）の守り。
 * ① 右栏を出しても明細表が 16px の列幅予算を丸ごと持てる（1600 では金額の列が単価の列に被さった）
 * ② CSS の右栏の幅と、しきい値の計算に使う幅が同じ数
 * ③ 窄い画面では split / main が display: contents（今までと同じ並び）
 */
describe('右栏のしきい値と幅', () => {
  it('CSS を読めている（母数）', () => {
    expect(entryCompactCss.length).toBeGreaterThan(10_000);
    expect(entryCompactCss).toContain('.entry-form--rail');
  });

  it('右栏を出した残りの明細の枠が TABLE_MIN_WIDTH_PX 以上', () => {
    expect(ENTRY_RAIL_MIN_WIDTH - ENTRY_RAIL_WIDTH_PX - ENTRY_RAIL_CHROME_PX).toBeGreaterThanOrEqual(TABLE_MIN_WIDTH_PX);
    // 生産の柜台 1920 では右栏が出る
    expect(ENTRY_RAIL_MIN_WIDTH).toBeLessThanOrEqual(1920);
  });

  it('菜单「固定」では菜单の幅を足しても明細が 16px の予算を持てる幅まで右栏を出さない（1920 は底部条へ戻る）', () => {
    expect(entryRailMinWidth('auto')).toBe(ENTRY_RAIL_MIN_WIDTH);
    expect(entryRailMinWidth('icons')).toBe(ENTRY_RAIL_MIN_WIDTH);
    expect(entryRailMinWidth('pinned') - PANEL_PX - ENTRY_RAIL_WIDTH_PX - (ENTRY_RAIL_CHROME_PX - RAIL_PX)).toBeGreaterThanOrEqual(TABLE_MIN_WIDTH_PX);
    expect(entryRailMinWidth('pinned')).toBeGreaterThan(1920);
  });

  it('CSS の --entry-rail-w が ENTRY_RAIL_WIDTH_PX と同じ', () => {
    const m = entryCompactCss.match(/--entry-rail-w:\s*(\d+)px/);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBe(ENTRY_RAIL_WIDTH_PX);
  });

  it('既定（窄い画面）は split / main が display: contents', () => {
    expect(entryCompactCss).toMatch(/\.entry-form__split,\s*\.entry-form__main\s*\{\s*display:\s*contents;\s*\}/);
  });

  it('印刷の合図は右栏の格にも付く', () => {
    expect(printCueCss).toContain('.entry-form__rail[data-print-cue]');
  });

  // 2026-11-21 実測: 新配置では合計の行が札の底に貼り付くので、札の下端から 80px の大印章が正味の合計へ 52px 被さった
  it('新配置の大印章は合計の行の高さぶん上げる（合計の数字に重ねない）', () => {
    expect(entryCompactCss).toMatch(
      /\.entry-form\.entry-form--rail \[data-trace-region='items'\] > \.slip-stamp\s*\{\s*bottom:\s*calc\(var\(--entry-rail-total-h, 62px\) \+ \d+px\);/,
    );
  });

  // 定義の無い --color-surface-alt に頼ると暗色でも明るい灰の箱になった（2026-11-21 実測）
  it('右栏の「大秤を使わない」格の地色は明暗両方で定義のある変数', () => {
    const rule = entryCompactCss.match(/\.entry-form__rail-scale-off\s*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule![1]).toContain('background: var(--entry-canvas');
    expect(entryCompactCss).not.toContain('--color-surface-alt');
  });
});
