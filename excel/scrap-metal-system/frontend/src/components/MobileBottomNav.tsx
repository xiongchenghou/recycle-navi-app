import React from 'react';
import LanguageQuickSwitch from './LanguageQuickSwitch';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { NavLink, useNavigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '../stores/useAuthStore';
import { useLayoutStore } from '../stores/useLayoutStore';
import { AREA_TITLE_KEYS, navLinkTargetProps, type NavArea } from '../navConfig';
import { mobileTabEntries, mobileMoreEntries, resolveEffectiveNavPrefs } from '../navPrefs';
import { NAV_ICONS as svgIcons } from './nav/navIcons';
import NavScroll from './nav/NavScroll';
import { useI18n } from '../i18n/useI18n';
import useTourStore from '../stores/useTourStore';
import { useCompanyNavigationDefaultsStore } from '../stores/useCompanyNavigationDefaultsStore';

/* Bottom navigation for mobile (< md breakpoint) */


export default function MobileBottomNav() {
  const { t } = useI18n();
  const [moreOpen, setMoreOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(true);
  const menuId = useId();
  const titleId = useId();
  // ⚠️ 表示（太陽/月のアイコン）は resolvedTheme を見る。theme だと 'system' で判定が壊れる
  const { resolvedTheme, toggleTheme } = useLayoutStore();
  const operatorName = useAuthStore(s => s.operatorName);
  const logout = useAuthStore(s => s.logout);
  const role = useAuthStore(s => s.role);
  const navigate = useNavigate();
  const location = useLocation();
  const closeMenu = useCallback((returnToTrigger = true) => {
    restoreFocus.current = returnToTrigger;
    setMoreOpen(false);
  }, []);

  useEffect(() => {
    // Also cover history/back and navigation initiated outside this menu.
    closeMenu(false);
  }, [location, closeMenu]);

  useEffect(() => {
    if (!moreOpen) return;
    const menu = menuRef.current;
    const trigger = triggerRef.current;
    // Match Layout's TOUCH_NAV_ONLY condition; a hidden menu must not retain a focus trap.
    const desktopNav = window.matchMedia('(min-width: 768px) and (pointer: fine)');
    if (desktopNav.matches) { closeMenu(false); return; }
    const onLayoutChange = (event: MediaQueryListEvent) => {
      if (event.matches) closeMenu(false);
    };
    menu?.focus({ preventScroll: true });
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || !menu) return;
      const focusedDialog = document.activeElement?.closest('[role="dialog"]');
      if (focusedDialog && focusedDialog !== menu) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeMenu();
        return;
      }
      if (event.key !== 'Tab') return;
      const controls = [...menu.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), [tabindex]:not([tabindex="-1"])')]
        .filter(element => element.tabIndex >= 0 && !element.closest('[hidden], [inert], [aria-hidden="true"]')
          && getComputedStyle(element).display !== 'none' && getComputedStyle(element).visibility !== 'hidden');
      const first = controls[0];
      const last = controls[controls.length - 1];
      const active = document.activeElement;
      if (!first) {
        event.preventDefault();
        menu.focus();
      } else if (!menu.contains(active) || active === menu) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    desktopNav.addEventListener('change', onLayoutChange);
    document.addEventListener('keydown', onKey, true);
    return () => {
      desktopNav.removeEventListener('change', onLayoutChange);
      document.removeEventListener('keydown', onKey, true);
      // Navigation owns the next page's focus; dismissing the menu returns to its trigger.
      if (restoreFocus.current && trigger?.isConnected
        && (document.activeElement === document.body || menu?.contains(document.activeElement))) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, [moreOpen, closeMenu]);

  // 並びは利用者のもの（`navPrefs`）。手機と PC は別の並びを持てる —
  // 大王 2026-08-17「PC＝開単・印刷／手機＝写真・注文照会・売上と財務」
  const personalNavPrefs = useLayoutStore(s => s.navPrefs);
  const companyNavDefaults = useCompanyNavigationDefaultsStore(s => s.defaults);
  const prefs = resolveEffectiveNavPrefs(personalNavPrefs, companyNavDefaults);
  const mainTabs = mobileTabEntries(role, prefs);
  const visibleMoreItems = mobileMoreEntries(role, prefs);
  // 畳んだ先に現在地があれば「メニュー」自体を光らせる（折り畳み UI の最低条件）
  const isMoreActive = visibleMoreItems.some(item => location.pathname.startsWith(item.to));

  // ⚠️ `replace: true` が要る。push だと履歴に「ログアウト後のログイン画面」が積まれ、
  // 戻るを押すと**認証済みの画面へ戻ろうとして弾かれ、またログインへ**という往復になる。
  const handleLogout = () => { closeMenu(false); logout(); navigate('/login', { replace: true }); };
  const isDark = resolvedTheme === 'dark';

  // 見出しで区切る。⚠️ 大王「展开后的其它项目…看不清楚，不好找」の「不好找」は
  // 寸法ではなく構造の問題だった（3列グリッドの押下寸法は実測 63px で足りていた）。
  const groups = (['daily', 'management', 'settings'] as NavArea[])
    .map(area => ({ area, titleKey: AREA_TITLE_KEYS[area], items: visibleMoreItems.filter(i => i.area === area) }))
    .filter(g => g.items.length > 0);

  return (
    <>
      {moreOpen && (
        <div role="presentation" className="fixed inset-0 z-[90] bg-black/50 backdrop-blur-[2px]" onClick={event => {
          if (event.target === event.currentTarget) closeMenu();
        }}>
          <div
            ref={menuRef}
            id={menuId}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            className="absolute inset-x-0 mx-3 mb-2 rounded-2xl shadow-2xl bg-surface-card border border-line overflow-hidden flex flex-col"
            style={{ bottom: 'calc(64px + env(safe-area-inset-bottom, 0px))', maxHeight: '72svh' }}
          >
            <div className="px-4 py-3 border-b border-line flex items-center justify-between flex-shrink-0">
              <span id={titleId} className="text-[15px] font-bold text-content">{t('nav.menu')}</span>
              <button
                type="button"
                onClick={() => closeMenu()}
                aria-label={t('nav.menu.close')}
                /* ⚠️ 48px は大王の裁定（2026-08-16「廃鉄場で手が汚れていても押せる大きさ」）。
                   正本は touch-48 枝の `--touch-min` / `TOUCH_MIN`。あちらが main に入ったら
                   `min-w-touch min-h-touch` へ寄せる。今の基点にそのクラスは存在しない。 */
                className="min-w-[48px] min-h-[48px] -mr-2 rounded-xl flex items-center justify-center text-content-secondary hover:bg-surface-hover"
              >
                <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>

            {/* ⚠️ 行を横いっぱいにする＝**狙わなくても押せる**。3列グリッドは的が小さくないが、
                指の狙いが要るぶん現場では遅い。字も 11 → 15px へ。 */}
            <NavScroll className="overflow-y-auto">
              {groups.map(g => (
                <div key={g.area}>
                  <div className="px-4 pt-3 pb-1 text-[11px] font-bold tracking-wider text-content-tertiary">{t(g.titleKey)}</div>
                  {g.items.map(item => (
                    <NavLink
                      key={item.to}
                      to={item.to} {...navLinkTargetProps(item)}
                      onClick={() => closeMenu(false)}
                      className={({ isActive }) =>
                        `flex items-center gap-3 px-4 min-h-[56px] text-[15px] transition-colors ${
                          isActive
                            ? 'bg-indigo-50 text-indigo-600 dark:bg-indigo-900/30 dark:text-indigo-400 font-bold'
                            : 'text-content'
                        }`
                      }
                    >
                      <span className="flex-shrink-0 opacity-70">{svgIcons[item.iconKey]}</span>
                      <span className="min-w-0 truncate">{t(item.labelKey)}</span>
                      <span className="ml-auto flex-shrink-0 text-content-tertiary">›</span>
                    </NavLink>
                  ))}
                </div>
              ))}
              <button type="button" data-leave-guard="" onClick={() => {
                closeMenu(false);
                useTourStore.getState().resetTour();
                navigate('/new-slip');
              }} className="flex min-h-[56px] w-full items-center gap-3 border-t border-line px-4 text-left text-base text-content hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400">
                <span aria-hidden="true" className="inline-flex h-6 w-6 items-center justify-center rounded-full border border-current text-sm font-semibold">?</span>
                <span>{t('tour.restart')}</span>
              </button>
            </NavScroll>

            <div className="border-t border-line px-2 py-2 flex items-center gap-2 flex-shrink-0">
              <LanguageQuickSwitch className="flex-1" />
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={t('nav.menu.themeToggle')}
                className="min-w-[48px] min-h-[48px] rounded-xl flex items-center justify-center text-content-secondary hover:bg-surface-hover"
              >
                {isDark
                  ? <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z" /></svg>
                  : <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" /></svg>
                }
              </button>
              {operatorName && <span className="min-w-0 truncate text-[13px] text-content-secondary">{operatorName}</span>}
              <button
                type="button"
                data-leave-guard=""
                onClick={handleLogout}
                className="nav-logout ml-auto flex items-center gap-2 px-4 min-h-[48px] rounded-xl text-[14px] text-red-500 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors"
              >
                {svgIcons.logout}
                <span>{t('nav.menu.logout')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ⚠️ 高さ 56 → 64px。大王「图标和字体都太小了」に対し
          アイコン 20→26px・ラベル 10→12px にすると縦が要る。内容が 8px 減る代償は承知の上。 */}
      <nav className="flex items-stretch border-t border-line bg-surface-card" style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
        {mainTabs.map(tab => (
          <NavLink
            key={tab.to}
            to={tab.to} {...navLinkTargetProps(tab)}
            onClick={() => closeMenu(false)}
            className={({ isActive }) =>
              `flex-1 flex flex-col items-center justify-center gap-1 py-2 min-h-[64px] transition-colors ${
                isActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-content-secondary'
              }`
            }
          >
            <span className="[&>svg]:w-[26px] [&>svg]:h-[26px]">{svgIcons[tab.iconKey]}</span>
            <span className="text-[12px] leading-tight">{t(tab.shortLabelKey ?? tab.labelKey)}</span>
          </NavLink>
        ))}
        <button
          ref={triggerRef}
          type="button"
          onClick={() => { restoreFocus.current = true; setMoreOpen(!moreOpen); }}
          aria-expanded={moreOpen}
          aria-haspopup="dialog"
          aria-controls={moreOpen ? menuId : undefined}
          className={`flex-1 flex flex-col items-center justify-center gap-1 py-2 min-h-[64px] transition-colors ${
            moreOpen || isMoreActive ? 'text-indigo-600 dark:text-indigo-400' : 'text-content-secondary'
          }`}
        >
          <span className="[&>svg]:w-[26px] [&>svg]:h-[26px]">{svgIcons.more}</span>
          <span className="text-[12px] leading-tight">{t('nav.menu')}</span>
        </button>
      </nav>
    </>
  );
}
