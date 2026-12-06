import { describe, expect, it } from 'vitest';
import {
  DEFAULT_FAVORITES, FAVORITES_MAX, MENU_GROUP_ORDER, MENU_GROUP_PATHS, NAV_ENTRIES, ROUTE_ENTRIES,
  SETTINGS_HUB_PATH, SETTINGS_SECTIONS, visibleEntries,
} from '../navConfig';
import {
  activeMenuPath, buildSideMenu, clampFloatTop, DEFAULT_NAV_MENU_PREFS, groupHoldingPath, isStarrable,
  sanitizeNavMenuPrefs, scrollEdges, settingsHubSections, toggleFavorite, toggleOpenGroup, type NavMenuPrefs,
} from './navMenu';

const groupPaths = MENU_GROUP_ORDER.flatMap(g => MENU_GROUP_PATHS[g]);
const settingsPaths = SETTINGS_SECTIONS.flatMap(s => s.items.map(i => i.to));
const prefs = (over: Partial<NavMenuPrefs> = {}): NavMenuPrefs => ({ ...DEFAULT_NAV_MENU_PREFS, favorites: [...DEFAULT_FAVORITES], ...over });

describe('縦メニューの置き場所（navConfig の項目は組か設定のどちらか 1 か所だけ）', () => {
  it('ナビの全項目が、組と設定のどちらかにちょうど 1 回ずつ居る', () => {
    expect(NAV_ENTRIES.length).toBeGreaterThan(20); // 母数
    const places = [...groupPaths, ...settingsPaths];
    for (const e of NAV_ENTRIES) {
      expect(places.filter(p => p === e.to), e.to).toHaveLength(1);
    }
  });

  it('組・設定に書いた道はどれも実在する（消した項目の書き残しが無い）', () => {
    const known = new Set(ROUTE_ENTRIES.map(e => e.to));
    for (const p of [...groupPaths, ...settingsPaths]) expect(known.has(p), p).toBe(true);
  });

  it('既定の ★ は組の項目だけ・上限以内', () => {
    expect(DEFAULT_FAVORITES.length).toBeLessThanOrEqual(FAVORITES_MAX);
    for (const f of DEFAULT_FAVORITES) expect(isStarrable(f), f).toBe(true);
    expect(isStarrable('/settings/company')).toBe(false);
  });
});

describe('sanitizeNavMenuPrefs', () => {
  it('壊れた値・空は既定へ', () => {
    expect(sanitizeNavMenuPrefs(null)).toEqual(DEFAULT_NAV_MENU_PREFS);
    expect(sanitizeNavMenuPrefs('x')).toEqual(DEFAULT_NAV_MENU_PREFS);
    expect(sanitizeNavMenuPrefs([1])).toEqual(DEFAULT_NAV_MENU_PREFS);
  });
  it('知らない方式は自動・知らない道や重複は落とす・上限で切る', () => {
    const r = sanitizeNavMenuPrefs({
      mode: 'huge', favorites: ['/cash', '/cash', '/nope', '/settings/company', ...groupPaths], openGroups: ['money', 'x', 'money'],
    });
    expect(r.mode).toBe('auto');
    expect(r.favorites[0]).toBe('/cash');
    expect(new Set(r.favorites).size).toBe(r.favorites.length);
    expect(r.favorites).not.toContain('/nope');
    expect(r.favorites).not.toContain('/settings/company');
    expect(r.favorites).toHaveLength(FAVORITES_MAX);
    expect(r.openGroups).toEqual(['money']);
  });
  it('★ を全部外した人（空配列）は空のまま', () => {
    expect(sanitizeNavMenuPrefs({ mode: 'icons', favorites: [] })).toEqual({ mode: 'icons', favorites: [], openGroups: [] });
  });
});

describe('toggleFavorite', () => {
  it('付ける・外す', () => {
    const a = toggleFavorite(prefs(), '/payables');
    expect(a.rejected).toBeNull();
    expect(a.prefs.favorites[a.prefs.favorites.length - 1]).toBe('/payables');
    const b = toggleFavorite(a.prefs, '/payables');
    expect(b.prefs.favorites).not.toContain('/payables');
  });
  it('上限なら断って変えない', () => {
    const full = prefs({ favorites: groupPaths.slice(0, FAVORITES_MAX) });
    const r = toggleFavorite(full, groupPaths[FAVORITES_MAX]);
    expect(r.rejected).toBe('max');
    expect(r.prefs).toBe(full);
    // 外すのは上限でもできる
    expect(toggleFavorite(full, groupPaths[0]).rejected).toBeNull();
  });
  it('設定の札には付けられない', () => {
    expect(toggleFavorite(prefs(), '/settings/company').rejected).toBe('not-starrable');
  });
  it('組の開閉', () => {
    const o = toggleOpenGroup(prefs(), 'desk');
    expect(o.openGroups).toEqual(['desk']);
    expect(toggleOpenGroup(o, 'desk').openGroups).toEqual([]);
  });
});

describe('buildSideMenu', () => {
  it('ADMIN: ★ と組を合わせると、組に属する可視項目が過不足なく 1 回ずつ', () => {
    const visible = visibleEntries('ADMIN', { field: true });
    const menu = buildSideMenu(visible, prefs());
    const shown = [...menu.favorites, ...menu.groups.flatMap(g => g.items)].map(e => e.to);
    const expected = visible.map(e => e.to).filter(isStarrable);
    expect(shown.length).toBeGreaterThan(15);
    expect(new Set(shown).size).toBe(shown.length);
    expect([...shown].sort()).toEqual([...expected].sort());
    expect(menu.favorites.map(e => e.to)).toEqual([...DEFAULT_FAVORITES]);
  });
  it('★ を外した項目は組の元の位置へ戻る', () => {
    const visible = visibleEntries('ADMIN');
    const menu = buildSideMenu(visible, prefs({ favorites: [] }));
    expect(menu.groups.find(g => g.group === 'money')!.items.map(e => e.to)[0]).toBe('/ledger');
    expect(menu.groups.find(g => g.group === 'records')!.items.map(e => e.to)[0]).toBe('/history');
  });
  it('OPERATOR: 見えない項目は ★ にも組にも出ない・空の組は出さない', () => {
    const visible = visibleEntries('OPERATOR');
    const menu = buildSideMenu(visible, prefs({ favorites: ['/receivables', '/cash'] }));
    const shown = [...menu.favorites, ...menu.groups.flatMap(g => g.items)].map(e => e.to);
    expect(shown).not.toContain('/receivables');
    expect(shown).not.toContain('/tax-reports');
    expect(menu.favorites.map(e => e.to)).toEqual(['/cash']);
    for (const g of menu.groups) expect(g.items.length).toBeGreaterThan(0);
  });
  it('項目が 1 つも見えない組は見出しごと出さない（外場の開関・ロールで空になったとき）', () => {
    const visible = visibleEntries('ADMIN').filter(e => MENU_GROUP_PATHS.money.includes(e.to));
    expect(visible.length).toBeGreaterThan(0); // 母数
    const menu = buildSideMenu(visible, prefs({ favorites: [] }));
    expect(menu.groups.map(g => g.group)).toEqual(['money']);
  });
});

describe('activeMenuPath / groupHoldingPath', () => {
  const menu = buildSideMenu(visibleEntries('ADMIN', { field: true }), prefs());
  it('最長一致で行を決める', () => {
    expect(activeMenuPath('/cash', menu)).toBe('/cash');
    expect(activeMenuPath('/history/123', menu)).toBe('/history');
    expect(activeMenuPath('/settings/counter-today', menu)).toBe('/settings/counter-today');
  });
  it('前方一致で 2 行に当たるときは長い方（並び順に関わらない）', () => {
    const item = (to: string) => ({ to, label: to, labelKey: 'nav.menu.cash' as const, iconKey: 'cash' });
    for (const order of [['/a', '/a/b'], ['/a/b', '/a']]) {
      const m = { favorites: order.map(item), groups: [] };
      expect(activeMenuPath('/a/b/c', m), order.join(',')).toBe('/a/b');
      expect(activeMenuPath('/a/x', m), order.join(',')).toBe('/a');
    }
  });
  it('設定の頁は ⚙設定 の行・メニュー外は null', () => {
    expect(activeMenuPath(SETTINGS_HUB_PATH, menu)).toBe(SETTINGS_HUB_PATH);
    expect(activeMenuPath('/settings/company', menu)).toBe(SETTINGS_HUB_PATH);
    expect(activeMenuPath('/sync-health', menu)).toBe(SETTINGS_HUB_PATH);
    expect(activeMenuPath('/new-slip', menu)).toBeNull();
  });
  it('畳んだ組が今の頁を持っているか', () => {
    expect(groupHoldingPath(menu, '/payables')).toBe('money');
    expect(groupHoldingPath(menu, '/cash')).toBeNull(); // ★ に居る
    expect(groupHoldingPath(menu, null)).toBeNull();
  });
});

describe('settingsHubSections', () => {
  it('ADMIN は 4 区分・全部の札', () => {
    const s = settingsHubSections(visibleEntries('ADMIN'));
    expect(s.map(x => x.section)).toEqual(['personal', 'company', 'people', 'system']);
    expect(s.flatMap(x => x.items).length).toBe(settingsPaths.length);
  });
  it('OPERATOR は 個人 と システム だけ（会社・人・端末は出さない）', () => {
    const s = settingsHubSections(visibleEntries('OPERATOR'));
    expect(s.map(x => x.section)).toEqual(['personal', 'system']);
    expect(s.flatMap(x => x.items.map(i => i.entry.to))).not.toContain('/settings/company');
  });
});

describe('clampFloatTop（細い列の横の小窓を画面の中へ）', () => {
  it('収まるならその場', () => { expect(clampFloatTop(395, 329, 909)).toBe(395); });
  it('下へはみ出すぶんだけ上へ寄せる', () => { expect(clampFloatTop(527, 293, 768)).toBe(467); });
  it('画面より高い小窓は上端 8px（残りは小窓の中で巻く）', () => { expect(clampFloatTop(300, 900, 600)).toBe(8); });
});

describe('scrollEdges（まだ続きがあるか）', () => {
  it('溢れていなければどちらも無い', () => { expect(scrollEdges({ scrollTop: 0, clientHeight: 500, scrollHeight: 500 })).toEqual({ up: false, down: false }); });
  it('頭では下だけ・途中は両方・末尾は上だけ', () => {
    expect(scrollEdges({ scrollTop: 0, clientHeight: 500, scrollHeight: 900 })).toEqual({ up: false, down: true });
    expect(scrollEdges({ scrollTop: 100, clientHeight: 500, scrollHeight: 900 })).toEqual({ up: true, down: true });
    expect(scrollEdges({ scrollTop: 400, clientHeight: 500, scrollHeight: 900 })).toEqual({ up: true, down: false });
  });
  it('拡大表示の端数（1px 未満）で「続きあり」と言わない', () => {
    expect(scrollEdges({ scrollTop: 399.4, clientHeight: 500, scrollHeight: 900 }).down).toBe(false);
    expect(scrollEdges({ scrollTop: 0.4, clientHeight: 500, scrollHeight: 900 }).up).toBe(false);
  });
});
