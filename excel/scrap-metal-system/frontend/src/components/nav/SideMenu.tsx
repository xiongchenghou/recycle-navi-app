import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { toast } from 'sonner';
import { CTA_ENTRY, FAVORITES_MAX, SETTINGS_HUB_PATH, navLinkTargetProps, type MenuGroup } from '../../navConfig';
import { NAV_ICONS as icons } from './navIcons';
import { useI18n } from '../../i18n/useI18n';
import { useNavMenuStore } from '../../stores/useNavMenuStore';
import { useHoverIntent } from '../../hooks/useHoverIntent';
import {
  activeMenuPath,
  buildSideMenu,
  clampFloatTop,
  groupHoldingPath,
  HOVER_CLOSE_MS,
  HOVER_OPEN_MS,
  NAV_MENU_MODES,
  PANEL_PX,
  RAIL_PX,
  type MenuItemLike,
  type NavMenuMode,
  type SideMenuGroup,
} from '../../utils/navMenu';
import type { TranslationKey } from '../../i18n/types';
import '../../styles/side-menu.css';
import { NavNewBuildSlot } from '../AppNewBuildNotice';
import NavScroll from './NavScroll';

/**
 * PC 縦サイドバー（大王 2026-10-26・D 草稿 v2 VcZfGxNVBZVU7K6Ebg9ArR）。
 *
 * <p>自動＝ふだんは 56px の細い列、0.5 秒止まると 232px の板が<b>頁の上に浮いて</b>開く（頁は 1px も動かない・裁定 111）。
 * 固定＝232px のまま頁はその右から。アイコン＝開かない・止めると名前、組の絵を押すと横に小さい一覧。</p>
 *
 * <p>⚙設定は巻く領域の<b>外</b>に固定する（大王 2026-11-25）。窓の高さがどれだけ低くても、
 * 組をいくつ開いても画面に残る。巻く領域は {@link NavScroll}（続きがある端に影）。</p>
 *
 * <p>判断（どの行が ★ か・どの組に居るか・今どこか）は `utils/navMenu.ts` の純関数が持つ。ここは並べるだけ。</p>
 */

const MODE_LABEL_KEYS: Record<NavMenuMode, { short: TranslationKey; long: TranslationKey; hint?: TranslationKey }> = {
  auto: { short: 'nav.mode.auto', long: 'nav.mode.autoLong', hint: 'nav.mode.autoHint' },
  pinned: { short: 'nav.mode.pinned', long: 'nav.mode.pinnedLong', hint: 'nav.mode.pinnedHint' },
  icons: { short: 'nav.mode.icons', long: 'nav.mode.iconsLong', hint: 'nav.mode.iconsHint' },
};

interface Floating { kind: 'tip' | 'group' | 'mode'; top: number; key: string }

export default function SideMenu({ items, side, brand, footer }: {
  /** 見えてよい項目（ロール・外場の開関で絞った後） */
  items: readonly MenuItemLike[];
  side: 'left' | 'right';
  brand: { logoSrc: string; name: string; slogan: string };
  /** 案内・言語・配色・配置・ログアウト。開いているかで形を変える */
  footer: (expanded: boolean) => ReactNode;
}) {
  const { t } = useI18n();
  const loc = useLocation();
  const prefs = useNavMenuStore(s => s.prefs);
  const setMode = useNavMenuStore(s => s.setMode);
  const toggleFavorite = useNavMenuStore(s => s.toggleFavorite);
  const toggleGroup = useNavMenuStore(s => s.toggleGroup);
  const mode = prefs.mode;
  const hover = useHoverIntent({ enabled: mode === 'auto', openMs: HOVER_OPEN_MS, closeMs: HOVER_CLOSE_MS });
  const expanded = mode === 'pinned' || hover.open;
  const floatingPanel = mode === 'auto' && hover.open;

  const menu = useMemo(() => buildSideMenu(items, prefs), [items, prefs]);
  const active = activeMenuPath(loc.pathname, menu);
  const holding = groupHoldingPath(menu, active);
  const activeItem = active ? [...menu.favorites, ...menu.groups.flatMap(g => g.items)].find(e => e.to === active) : undefined;

  // 細い列の上に浮かぶもの（名前・組の一覧・表示方式）。nav は縦に巻くので横へはみ出せない → fixed で出す
  const [floating, setFloating] = useState<Floating | null>(null);
  const tipTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const surfaceRef = useRef<HTMLDivElement>(null);
  const clearTip = () => { if (tipTimer.current) { clearTimeout(tipTimer.current); tipTimer.current = null; } };
  useEffect(() => () => clearTip(), []);
  // 頁を移ったら・開いたら・方式を変えたら、浮かんでいる物は閉じる
  useEffect(() => { setFloating(null); clearTip(); }, [loc.pathname, expanded, mode]);
  // 組の一覧・表示方式は外を押すと閉じる
  useEffect(() => {
    if (!floating || floating.kind === 'tip') return;
    const onDown = (e: PointerEvent) => {
      if (surfaceRef.current?.contains(e.target as Node)) return;
      setFloating(null);
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [floating]);

  // 組の小窓は押した絵の高さから下へ伸びる。画面の下へはみ出すなら、描く前に上へ寄せる
  const flyRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = flyRef.current;
    if (!el || floating?.kind !== 'group') return;
    el.style.top = `${clampFloatTop(floating.top, el.getBoundingClientRect().height, window.innerHeight)}px`;
  }, [floating]);

  const topOf = (el: HTMLElement) => el.getBoundingClientRect().top;
  const tipHandlers = (key: string) => mode !== 'icons' ? {} : {
    onPointerEnter: (e: React.PointerEvent<HTMLElement>) => {
      const el = e.currentTarget;
      clearTip();
      tipTimer.current = setTimeout(() => {
        tipTimer.current = null;
        setFloating(f => (f && f.kind !== 'tip') ? f : { kind: 'tip', top: topOf(el) + 8, key });
      }, HOVER_OPEN_MS);
    },
    onPointerLeave: () => {
      clearTip();
      setFloating(f => (f?.kind === 'tip' ? null : f));
    },
  };

  const onStar = (to: string) => {
    if (toggleFavorite(to) === 'max') toast(t('nav.star.max', { max: FAVORITES_MAX }));
  };

  const label = (e: MenuItemLike) => t(e.labelKey);
  const floatSide = side === 'left' ? { left: RAIL_PX + 6 } : { right: RAIL_PX + 6 };

  /* ── 細い列 ── */
  const rail = (
    <>
      <div className="side-menu__brand flex items-center justify-center h-14 shrink-0">
        {/* 新しい版が在ればロゴの席をその場で差し替える（箱は残すので何も動かない・AppNewBuildNotice） */}
        <NavNewBuildSlot variant="rail"><img src={brand.logoSrc} alt={brand.name} className="block w-9 h-9 rounded-xl object-cover" /></NavNewBuildSlot>
      </div>
      <nav className="flex-1 min-h-0 flex flex-col" aria-label={t('nav.menu.aria')}>
        <NavScroll className="nav-scroll nav-scroll--rail flex flex-col items-center gap-1 pt-2 pb-1">
          <NavLink to={CTA_ENTRY.to} aria-label={t(CTA_ENTRY.labelKey)} className="side-menu__ri side-menu__cta mb-1.5" {...tipHandlers(CTA_ENTRY.to)}>
            {icons[CTA_ENTRY.iconKey]}
          </NavLink>
          {menu.favorites.map(e => (
            <NavLink key={e.to} to={e.to} {...navLinkTargetProps(e)} aria-label={label(e)} data-active={active === e.to || undefined} className="side-menu__ri" {...tipHandlers(e.to)}>
              {icons[e.iconKey]}
            </NavLink>
          ))}
          {menu.groups.length > 0 && <div className="side-menu__rdiv" aria-hidden="true" />}
          {menu.groups.map(g => (
            <button
              key={g.group}
              type="button"
              aria-label={t(g.titleKey)}
              aria-expanded={mode === 'icons' ? (floating?.kind === 'group' && floating.key === g.group) : undefined}
              data-active={holding === g.group || undefined}
              data-group-icon={g.group}
              className="side-menu__ri side-menu__ri--group"
              {...tipHandlers(g.group)}
              onClick={e => {
                if (mode === 'icons') {
                  const top = topOf(e.currentTarget);
                  clearTip();
                  setFloating(f => (f?.kind === 'group' && f.key === g.group) ? null : { kind: 'group', top, key: g.group });
                } else {
                  if (!prefs.openGroups.includes(g.group)) toggleGroup(g.group);
                  hover.openNow();
                }
              }}
            >
              {icons[g.iconKey]}
            </button>
          ))}
          <div className="flex-1" />
          <button
            type="button"
            aria-label={t('nav.mode.title')}
            aria-expanded={floating?.kind === 'mode'}
            data-mode-button
            className="side-menu__ri"
            {...tipHandlers('mode')}
            onClick={e => {
              if (mode === 'auto') { hover.openNow(); return; }
              const top = e.currentTarget.getBoundingClientRect().bottom;
              clearTip();
              setFloating(f => (f?.kind === 'mode' ? null : { kind: 'mode', top, key: 'mode' }));
            }}
          >
            {icons.menuMode}
          </button>
        </NavScroll>
        <div className="side-menu__pin flex justify-center">
          <NavLink to={SETTINGS_HUB_PATH} end={false} aria-label={t('nav.menu.settingsHub')} data-active={active === SETTINGS_HUB_PATH || undefined} className="side-menu__ri" {...tipHandlers(SETTINGS_HUB_PATH)}>
            {icons.settings}
          </NavLink>
        </div>
      </nav>
      <div className="entry-nav__controls border-t border-line px-1 py-2 flex flex-col items-center gap-0.5">
        {footer(false)}
      </div>
    </>
  );

  /* ── 開いた板 ── */
  const row = (e: MenuItemLike, starred: boolean, inGroup: boolean) => (
    <div key={e.to} className={`side-menu__row group/row ${inGroup ? 'pl-3.5' : ''}`}>
      <NavLink to={e.to} {...navLinkTargetProps(e)} data-active={active === e.to || undefined} className="side-menu__pi">
        <span className="shrink-0">{icons[e.iconKey]}</span>
        <span className="side-menu__nm">{label(e)}</span>
      </NavLink>
      <button
        type="button"
        data-star={e.to}
        data-on={starred || undefined}
        aria-pressed={starred}
        title={starred ? t('nav.star.remove') : t('nav.star.add')}
        aria-label={`${label(e)}：${starred ? t('nav.star.remove') : t('nav.star.add')}`}
        className="side-menu__star"
        onClick={() => onStar(e.to)}
      >
        {icons.star}
      </button>
    </div>
  );

  const groupBlock = (g: SideMenuGroup) => {
    const open = prefs.openGroups.includes(g.group);
    const showCurrent = !open && holding === g.group && activeItem;
    return (
      <div key={g.group}>
        <button
          type="button"
          data-group={g.group}
          aria-expanded={open}
          onClick={() => toggleGroup(g.group)}
          className="side-menu__gh"
        >
          <svg className={`side-menu__cv ${open ? 'rotate-90' : ''}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" strokeLinejoin="round" d="M9 6l6 6-6 6" /></svg>
          <span className="side-menu__ghname">{t(g.titleKey)}</span>
          {showCurrent
            ? <span className="side-menu__cur">{label(activeItem)}</span>
            : <span className="side-menu__cnt">{g.items.length}</span>}
        </button>
        {open && g.items.map(e => row(e, false, true))}
      </div>
    );
  };

  const panel = (
    <>
      <div className="side-menu__brand flex items-center h-14 px-3 shrink-0 overflow-hidden">
        <NavNewBuildSlot variant="row" className="flex-1 min-w-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src={brand.logoSrc} alt={brand.name} className="shrink-0 w-9 h-9 rounded-xl object-cover" />
            <div className="min-w-0">
              <div className="text-sm font-bold truncate leading-tight text-content">{brand.name}</div>
              <div className="text-[10px] truncate leading-tight mt-0.5 text-content-secondary">{brand.slogan}</div>
            </div>
          </div>
        </NavNewBuildSlot>
      </div>
      <nav className="flex-1 min-h-0 flex flex-col" aria-label={t('nav.menu.aria')}>
        <NavScroll className="nav-scroll flex flex-col pl-2 py-2">
          <NavLink to={CTA_ENTRY.to} className="side-menu__pcta mb-2.5">
            <span className="shrink-0">{icons[CTA_ENTRY.iconKey]}</span>
            <span>{t(CTA_ENTRY.labelKey)}</span>
          </NavLink>
          {menu.favorites.length > 0 && (
            <div className="side-menu__plab">
              <span className="side-menu__plabstar" aria-hidden="true">{icons.star}</span>
              {t('nav.menu.favoritesTitle')}
            </div>
          )}
          {menu.favorites.map(e => row(e, true, false))}
          {menu.groups.map(groupBlock)}
          <div className="flex-1" />
          <div className="side-menu__modefoot">
            <div className="side-menu__seglab">{t('nav.mode.title')}</div>
            <div className="side-menu__seg" role="radiogroup" aria-label={t('nav.mode.title')}>
              {NAV_MENU_MODES.map(m => (
                <button
                  key={m}
                  type="button"
                  role="radio"
                  aria-checked={mode === m}
                  data-mode={m}
                  className="side-menu__segbtn"
                  onClick={() => { setMode(m); if (m !== 'pinned') hover.close(); }}
                >
                  {t(MODE_LABEL_KEYS[m].short)}
                </button>
              ))}
            </div>
          </div>
        </NavScroll>
        <div className="side-menu__pin px-2">
          <NavLink to={SETTINGS_HUB_PATH} end={false} data-active={active === SETTINGS_HUB_PATH || undefined} className="side-menu__pi">
            <span className="shrink-0">{icons.settings}</span>
            <span className="side-menu__nm">{t('nav.menu.settingsHub')}</span>
          </NavLink>
        </div>
      </nav>
      <div className="entry-nav__controls border-t border-line px-2 py-2 flex flex-col gap-0.5">
        {footer(true)}
      </div>
    </>
  );

  const flyGroup = floating?.kind === 'group' ? menu.groups.find(g => g.group === floating.key as MenuGroup) : undefined;

  return (
    <aside
      data-side-menu
      data-mode={mode}
      data-expanded={expanded || undefined}
      className="side-menu-slot no-print relative z-50 h-full shrink-0"
      style={{ width: mode === 'pinned' ? PANEL_PX : RAIL_PX }}
    >
      {/* 細い列の空き所の押下は「待たずに開く」の近道だけ（釦・リンクは各自が鍵盤で操作できる） */}
      {/* eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div
        ref={surfaceRef}
        className={`entry-nav nav-sidebar side-menu absolute inset-y-0 ${side === 'left' ? 'left-0' : 'right-0 side-menu--right'} flex flex-col ${floatingPanel ? 'side-menu--floating' : ''}`}
        style={{ width: expanded ? PANEL_PX : RAIL_PX }}
        onPointerEnter={hover.onPointerEnter}
        onPointerLeave={hover.onPointerLeave}
        onClick={e => {
          // 細い列の何も無い所を押したら、待たずに開く（自動のとき）
          if (mode === 'auto' && !hover.open && !(e.target as HTMLElement).closest('a,button')) hover.openNow();
        }}
      >
        {expanded ? panel : rail}

        {floating?.kind === 'tip' && (
          <div role="tooltip" className="side-menu__tip" style={{ top: floating.top, ...floatSide }}>
            {floating.key === CTA_ENTRY.to ? t(CTA_ENTRY.labelKey)
              : floating.key === SETTINGS_HUB_PATH ? t('nav.menu.settingsHub')
              : floating.key === 'mode' ? t('nav.mode.title')
              : menu.groups.find(g => g.group === floating.key) ? t(menu.groups.find(g => g.group === floating.key)!.titleKey)
              : (() => { const e = menu.favorites.find(f => f.to === floating.key); return e ? label(e) : ''; })()}
          </div>
        )}
        {flyGroup && floating && (
          <div ref={flyRef} className="side-menu__fly" data-fly={flyGroup.group} style={{ top: floating.top, ...floatSide }}>
            <div className="side-menu__ft">{t(flyGroup.titleKey)}</div>
            {flyGroup.items.map(e => (
              <NavLink key={e.to} to={e.to} {...navLinkTargetProps(e)} data-active={active === e.to || undefined} className="side-menu__pi" onClick={() => setFloating(null)}>
                <span className="shrink-0">{icons[e.iconKey]}</span>
                <span className="side-menu__nm">{label(e)}</span>
              </NavLink>
            ))}
          </div>
        )}
        {floating?.kind === 'mode' && (
          <div className="side-menu__pop" role="radiogroup" aria-label={t('nav.mode.title')} style={{ top: floating.top, transform: 'translateY(-100%)', ...floatSide }}>
            {NAV_MENU_MODES.map(m => (
              <button
                key={m}
                type="button"
                role="radio"
                aria-checked={mode === m}
                data-mode={m}
                className="side-menu__popitem"
                onClick={() => { setMode(m); setFloating(null); }}
              >
                <span>{t(MODE_LABEL_KEYS[m].long)}</span>
                {MODE_LABEL_KEYS[m].hint && <small>{t(MODE_LABEL_KEYS[m].hint!)}</small>}
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
