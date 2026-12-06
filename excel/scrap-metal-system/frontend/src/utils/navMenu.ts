/**
 * PC 縦サイドバーの「★ よく使う ＋ 3 つの組 ＋ ⚙設定」を組み立てる純関数
 * （大王 2026-10-26・D 草稿 v2 VcZfGxNVBZVU7K6Ebg9ArR）。
 *
 * 判断は全部ここに置き、Layout の JSX は並べるだけ（並行窓口の作法 ⑦）。
 * 好みはログインした人ごとに後端 `/ui-prefs/nav.menu` へ保存する（`stores/useNavMenuStore.ts`）。
 */
import {
  DEFAULT_FAVORITES,
  FAVORITES_MAX,
  MENU_GROUP_ICON_KEYS,
  MENU_GROUP_ORDER,
  MENU_GROUP_PATHS,
  MENU_GROUP_TITLE_KEYS,
  SETTINGS_HUB_PATH,
  SETTINGS_SECTIONS,
  type MenuGroup,
  type NavEntry,
  type SettingsSection,
} from '../navConfig';
import type { TranslationKey } from '../i18n/types';

/** 自動＝ふだんは細い列・0.5 秒止まると浮いて開く／固定＝いつも開く／アイコン＝開かない */
export type NavMenuMode = 'auto' | 'pinned' | 'icons';

export const NAV_MENU_MODES: readonly NavMenuMode[] = ['auto', 'pinned', 'icons'];

export interface NavMenuPrefs {
  mode: NavMenuMode;
  /** ★ よく使う（並び順のまま） */
  favorites: string[];
  /** 開いている組 */
  openGroups: MenuGroup[];
}

export const DEFAULT_NAV_MENU_PREFS: NavMenuPrefs = {
  mode: 'auto',
  favorites: [...DEFAULT_FAVORITES],
  openGroups: [],
};

/** 0.5 秒止まったら開く・離れて 0.3 秒で閉じる（大王 2026-10-26） */
export const HOVER_OPEN_MS = 500;
export const HOVER_CLOSE_MS = 300;

/** 縦の細い列と開いた板の幅（草稿 v2） */
export const RAIL_PX = 56;
export const PANEL_PX = 232;

const STAR_PATHS: ReadonlySet<string> = new Set(MENU_GROUP_ORDER.flatMap(g => MENU_GROUP_PATHS[g]));

/** ★ を付けられる項目か（組に居る項目だけ。設定の札は付けない） */
export function isStarrable(to: string): boolean {
  return STAR_PATHS.has(to);
}

/**
 * 保存値を消毒する。壊れた値・知らない値は既定へ倒す（ここでの安全側は「メニューが出る」側）。
 * favorites が<b>空の配列</b>なら本人が全部外した、なので空のまま残す。
 */
export function sanitizeNavMenuPrefs(raw: unknown): NavMenuPrefs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return cloneDefault();
  const r = raw as Record<string, unknown>;
  const mode = NAV_MENU_MODES.includes(r.mode as NavMenuMode) ? (r.mode as NavMenuMode) : DEFAULT_NAV_MENU_PREFS.mode;
  const favorites = Array.isArray(r.favorites)
    ? dedupe(r.favorites.filter((v): v is string => typeof v === 'string' && isStarrable(v))).slice(0, FAVORITES_MAX)
    : [...DEFAULT_FAVORITES];
  const openGroups = Array.isArray(r.openGroups)
    ? dedupe(r.openGroups.filter((v): v is MenuGroup => MENU_GROUP_ORDER.includes(v as MenuGroup)))
    : [];
  return { mode, favorites, openGroups };
}

function cloneDefault(): NavMenuPrefs {
  return { mode: DEFAULT_NAV_MENU_PREFS.mode, favorites: [...DEFAULT_NAV_MENU_PREFS.favorites], openGroups: [] };
}

function dedupe<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

/**
 * ★ を付け外しする。上限を超えるときは変えずに `rejected: 'max'` を返す（呼ぶ側が toast）。
 * 外した項目は組の元の位置へ戻る（組の並びは {@link MENU_GROUP_PATHS} で決まるので、何もしなくてよい）。
 */
export function toggleFavorite(prefs: NavMenuPrefs, to: string): { prefs: NavMenuPrefs; rejected: 'max' | 'not-starrable' | null } {
  if (!isStarrable(to)) return { prefs, rejected: 'not-starrable' };
  if (prefs.favorites.includes(to)) {
    return { prefs: { ...prefs, favorites: prefs.favorites.filter(f => f !== to) }, rejected: null };
  }
  if (prefs.favorites.length >= FAVORITES_MAX) return { prefs, rejected: 'max' };
  return { prefs: { ...prefs, favorites: [...prefs.favorites, to] }, rejected: null };
}

export function toggleOpenGroup(prefs: NavMenuPrefs, group: MenuGroup): NavMenuPrefs {
  const open = prefs.openGroups.includes(group)
    ? prefs.openGroups.filter(g => g !== group)
    : [...prefs.openGroups, group];
  return { ...prefs, openGroups: open };
}

/** 縦メニューの 1 行に要るもの（NavEntry そのもの、または Layout の NavItem） */
export type MenuItemLike = Pick<NavEntry, 'to' | 'label' | 'labelKey' | 'iconKey' | 'opensNewTab'>;

export interface SideMenuGroup<T extends MenuItemLike = MenuItemLike> {
  group: MenuGroup;
  titleKey: TranslationKey;
  iconKey: string;
  items: T[];
}

export interface SideMenu<T extends MenuItemLike = MenuItemLike> {
  favorites: T[];
  /** 項目が 1 つ以上ある組だけ（ロール・外場の開関で空になった組は出さない） */
  groups: SideMenuGroup<T>[];
}

/**
 * 見えてよい項目（{@code visibleEntries(role, features)} の結果）と好みから、縦メニューを作る。
 * <b>不変条件: favorites と groups を合わせると、組に属する可視項目が過不足なく 1 回ずつ現れる。</b>
 */
export function buildSideMenu<T extends MenuItemLike>(visible: readonly T[], prefs: NavMenuPrefs): SideMenu<T> {
  const byPath = new Map(visible.map(e => [e.to, e]));
  const favorites = prefs.favorites.map(to => byPath.get(to)).filter((e): e is T => !!e);
  const starred = new Set(favorites.map(e => e.to));
  const groups = MENU_GROUP_ORDER
    .map(group => ({
      group,
      titleKey: MENU_GROUP_TITLE_KEYS[group],
      iconKey: MENU_GROUP_ICON_KEYS[group],
      items: MENU_GROUP_PATHS[group]
        .filter(to => !starred.has(to))
        .map(to => byPath.get(to))
        .filter((e): e is T => !!e),
    }))
    .filter(g => g.items.length > 0);
  return { favorites, groups };
}

/**
 * いま居る頁に当たるメニューの行。最長一致で決め、どれにも当たらない `/settings/…` は ⚙設定 の行。
 * 当たらなければ null（伝票入力などメニュー外の頁）。
 */
export function activeMenuPath(pathname: string, menu: SideMenu): string | null {
  const all = [...menu.favorites, ...menu.groups.flatMap(g => g.items)];
  const hit = all
    .filter(e => pathname === e.to || pathname.startsWith(e.to + '/'))
    .reduce<MenuItemLike | null>((best, e) => (!best || e.to.length > best.to.length ? e : best), null);
  if (hit) return hit.to;
  if (pathname === SETTINGS_HUB_PATH || pathname.startsWith(SETTINGS_HUB_PATH + '/')) return SETTINGS_HUB_PATH;
  if (SETTINGS_SECTIONS.some(s => s.items.some(i => pathname === i.to || pathname.startsWith(i.to + '/')))) return SETTINGS_HUB_PATH;
  return null;
}

/** 閉じた組の見出しに「いまここ」を出すため、その組が今の頁を持っているか */
export function groupHoldingPath(menu: SideMenu, activePath: string | null): MenuGroup | null {
  if (!activePath) return null;
  return menu.groups.find(g => g.items.some(e => e.to === activePath))?.group ?? null;
}

export interface SettingsHubSection {
  section: SettingsSection;
  titleKey: TranslationKey;
  items: { entry: NavEntry; descKey: TranslationKey }[];
}

/** 設定のまとめ頁の札。見えてよい項目だけ（空の区分は出さない＝操作員には 個人 と システム だけ） */
export function settingsHubSections(visibleRoutes: readonly NavEntry[]): SettingsHubSection[] {
  const byPath = new Map(visibleRoutes.map(e => [e.to, e]));
  return SETTINGS_SECTIONS
    .map(s => ({
      section: s.section,
      titleKey: s.titleKey,
      items: s.items
        .map(i => ({ entry: byPath.get(i.to), descKey: i.descKey }))
        .filter((x): x is { entry: NavEntry; descKey: TranslationKey } => !!x.entry),
    }))
    .filter(s => s.items.length > 0);
}

/** 巻く領域の、見えていない続き（上・下）。拡大表示では端数が出るので 1px 未満は「無い」 */
export interface ScrollEdges { up: boolean; down: boolean }

export function scrollEdges(el: { scrollTop: number; clientHeight: number; scrollHeight: number }): ScrollEdges {
  return { up: el.scrollTop >= 1, down: el.scrollHeight - el.clientHeight - el.scrollTop >= 1 };
}

/** 細い列の横に出す小窓の上端。画面の下へはみ出すぶんだけ上へ寄せる（はみ出した項目は押せない） */
export const FLOAT_MARGIN_PX = 8;
export function clampFloatTop(top: number, height: number, viewportHeight: number): number {
  return Math.max(FLOAT_MARGIN_PX, Math.min(top, viewportHeight - height - FLOAT_MARGIN_PX));
}
