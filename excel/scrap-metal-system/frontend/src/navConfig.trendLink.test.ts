import { describe, expect, it } from 'vitest';
import { CTA_ENTRY, MENU_GROUP_PATHS, PUBLIC_TREND_PATH, ROUTE_ENTRIES, canAccess, navLinkTargetProps, visibleEntries } from './navConfig';
import { pinPolicyChoices } from './utils/pinPolicyChoices';
import { DEFAULT_SHORTCUTS, SHORTCUT_ACTIONS, SHORTCUT_LABEL_KEY } from './utils/orderShortcuts';
import { jaJP } from './i18n/locales/ja-JP';
import { zhCN } from './i18n/locales/zh-CN';
import { enUS } from './i18n/locales/en-US';

/**
 * 🔴 「相場のうごき」（客に見せる /trend）へ、訂单系统のメニューから 1 回で行ける（大王 2026-11-20 問答卡「左側菜单加一项（推荐）」）。
 * 点くと<b>新しいタブ</b>で開き、開単などいまの画面はそのまま残る。
 */
describe('メニューの「相場のうごき」', () => {
  const entry = ROUTE_ENTRIES.find(e => e.to === PUBLIC_TREND_PATH);

  it('項目が在り、全員（ADMIN・OPERATOR）に見え、新しいタブで開く', () => {
    expect(PUBLIC_TREND_PATH).toBe('/trend');
    expect(entry).toBeDefined();
    expect(entry!.opensNewTab).toBe(true);
    expect(entry!.roles).toBeUndefined();
    for (const role of ['ADMIN', 'OPERATOR']) {
      expect(visibleEntries(role).map(e => e.to), role).toContain(PUBLIC_TREND_PATH);
      expect(canAccess(PUBLIC_TREND_PATH, role)).toBe(true);
    }
  });

  it('縦メニューでは「店頭」の組（顧客・商品・官网価格の並び）に居る', () => {
    expect(MENU_GROUP_PATHS.desk).toContain(PUBLIC_TREND_PATH);
  });

  it('新しいタブの属性は「相場のうごき」だけに付く（他の項目は今までどおり同じタブ）', () => {
    expect(navLinkTargetProps(entry!)).toEqual({ target: '_blank', rel: 'noopener noreferrer' });
    for (const other of [CTA_ENTRY, ...ROUTE_ENTRIES].filter(e => e.to !== PUBLIC_TREND_PATH)) {
      expect(navLinkTargetProps(other), other.to).toEqual({});
    }
  });

  it('三言語の呼び名・短名がある', () => {
    for (const [name, dict] of [['ja', jaJP], ['zh', zhCN], ['en', enUS]] as const) {
      const d = dict as Record<string, string>;
      expect(d[entry!.labelKey], name).toBeTruthy();
      expect(d[entry!.shortLabelKey!], name).toBeTruthy();
    }
    expect((jaJP as Record<string, string>)[entry!.labelKey]).toBe(entry!.label);
  });

  it('PIN の方針の選択肢には出さない（ログインの外の頁なので守っても効かない）', () => {
    expect(pinPolicyChoices().map(c => c.to)).not.toContain(PUBLIC_TREND_PATH);
    expect(pinPolicyChoices().length).toBeGreaterThan(10);
  });

  it('本人が快捷键を録れる（裁定 234・既定のキーは持たない）', () => {
    expect(SHORTCUT_ACTIONS).toContain('openTrend');
    expect(DEFAULT_SHORTCUTS.openTrend).toBeNull();
    for (const dict of [jaJP, zhCN, enUS]) {
      expect((dict as Record<string, string>)[SHORTCUT_LABEL_KEY.openTrend]).toBeTruthy();
    }
  });
});

/**
 * メニューを描く部品は 4 つ在り（縦・横バー・その他・手機）、項目の NavLink が 8 か所ある。
 * 1 か所でも属性を渡し忘れると、その画面だけ開単が /trend に置き換わって客の前で消える。
 */
const sources = import.meta.glob(
  ['./components/Layout.tsx', './components/MobileBottomNav.tsx', './components/nav/NavOverflowMenu.tsx', './components/nav/SideMenu.tsx'],
  { query: '?raw', import: 'default', eager: true },
) as Record<string, string>;

describe('メニューの全部の描き手が新しいタブの属性を渡す', () => {
  it('母数: 4 部品が読める', () => {
    expect(Object.keys(sources)).toHaveLength(4);
  });

  for (const [file, code] of Object.entries(sources)) {
    it(file, () => {
      const links = code.match(/<NavLink\b[\s\S]*?>/g) ?? [];
      const itemLinks = links.filter(l => /to=\{(item|e|tab)\.to\}/.test(l));
      expect(itemLinks.length, '項目の NavLink が見つからない（形が変わったら守衛を直す）').toBeGreaterThan(0);
      for (const l of itemLinks) {
        expect(l, l.slice(0, 80)).toMatch(/\{\.\.\.navLinkTargetProps\((item|e|tab)\)\}/);
      }
    });
  }
});
