import { describe, expect, it } from 'vitest';
import { ENTRY_RAIL_MIN_WIDTH } from './entryRail';
import { DEFAULT_ORDER_LAYOUT, canChangeOrderLayout, orderLayoutView, sanitizeOrderLayout, toggledOrderLayout } from './orderLayout';

describe('開単頁の配置（元⇄新・大王 2026-11-18 問答卡）', () => {
  it('既定は新しい配置（大王 2026-11-29 問答卡「宽屏默认新版」・狭い画面は orderLayoutView が元の配置で描く）', () => {
    expect(DEFAULT_ORDER_LAYOUT).toBe('rail');
  });
  it('本人が元の配置を選んだ人だけ元の配置。無い・壊れている値は既定（新しい配置）へ落ちる', () => {
    expect(sanitizeOrderLayout({ layout: 'rail' })).toBe('rail');
    expect(sanitizeOrderLayout({ layout: 'classic' })).toBe('classic');
    for (const raw of [null, undefined, {}, { layout: 'RAIL' }, { layout: 'CLASSIC' }, { layout: 1 }, 'rail', 'classic', []]) {
      expect(sanitizeOrderLayout(raw)).toBe('rail');
    }
  });
  it('選んでいない人でも狭い画面（手機・平板・小さい筆記本）では元の配置で描く', () => {
    expect(orderLayoutView(DEFAULT_ORDER_LAYOUT, false).rail).toBe(false);
    expect(orderLayoutView(DEFAULT_ORDER_LAYOUT, true).rail).toBe(true);
  });
  it('切り替えは 1 手で往復する', () => {
    expect(toggledOrderLayout('classic')).toBe('rail');
    expect(toggledOrderLayout('rail')).toBe('classic');
  });
  it('新しい配置でも幅が足りなければ元の配置で描き、そのことを言う（narrowFallback）', () => {
    expect(orderLayoutView('rail', true)).toEqual({ rail: true, narrowFallback: false });
    expect(orderLayoutView('rail', false)).toEqual({ rail: false, narrowFallback: true });
    expect(orderLayoutView('classic', true)).toEqual({ rail: false, narrowFallback: false });
    expect(orderLayoutView('classic', false)).toEqual({ rail: false, narrowFallback: false });
  });
  it('配置を替えられるのは新しい配置を出せる幅（菜单を畳んで 1813）以上だけ。手機・平板・小さい筆記本では替えない（大王 2026-11-20）', () => {
    expect(ENTRY_RAIL_MIN_WIDTH).toBe(1813);
    expect(canChangeOrderLayout(ENTRY_RAIL_MIN_WIDTH)).toBe(true);
    expect(canChangeOrderLayout(1920)).toBe(true);
    for (const w of [ENTRY_RAIL_MIN_WIDTH - 1, 1366, 1024, 383, 0]) expect(canChangeOrderLayout(w)).toBe(false);
  });
});
