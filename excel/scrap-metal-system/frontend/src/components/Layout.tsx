import IpadArrivalCards from './counter/IpadArrivalCards';
import CounterDispatchPrompt from './counter/CounterDispatchPrompt';
import FieldArrivalCards from './counter/FieldArrivalCards';
import FieldOrderLink from './counter/FieldOrderLink';
import LanguageQuickSwitch from './LanguageQuickSwitch';
import CounterDetailsGateDialog from './counter/CounterDetailsGateDialog';
import CounterRecoveryDialog from './counter/CounterRecoveryDialog';
import { useState, useRef, useEffect, useMemo } from 'react';
import { NavLink, Outlet, useNavigate, useLocation } from 'react-router-dom';
import PageTransition from './PageTransition';
import { useLayoutStore, SidebarPosition } from '../stores/useLayoutStore';
import { useAuthStore } from '../stores/useAuthStore';
import { useCompanySettingsStore } from '../stores/useCompanySettingsStore';
import { sidebarBrandText } from '../utils/sidebarBrand';
import { applyCompanyDocumentTitle } from '../utils/companyDocumentTitle';
import { CTA_ENTRY, navLinkTargetProps, visibleGroups, type NavArea } from '../navConfig';
import type { TranslationKey } from '../i18n/types';
import { orderedNavEntries, resolveEffectiveNavPrefs, sortWithinGroup } from '../navPrefs';
import { useTrackFit } from '../hooks/useTrackFit';
import { useCompanyNavigationDefaultsStore } from '../stores/useCompanyNavigationDefaultsStore';
import { useFieldFeatureStore } from '../stores/useFieldFeatureStore';
import NavOverflowMenu from './nav/NavOverflowMenu';
import useTourStore from '../stores/useTourStore';
import MobileBottomNav from './MobileBottomNav';
import CounterScreenQuotaBanner from './CounterScreenQuotaBanner';
import AppNewBuildNotice, { AppNewBuildNoticeSpacer, NavNewBuildSlot, NewBuildNoticeProvider } from './AppNewBuildNotice';
import ShortcutHelpOverlay from './ShortcutHelpOverlay';
import { NAV_ICONS as icons } from './nav/navIcons';
import SideMenu from './nav/SideMenu';
import { useI18n } from '../i18n/useI18n';
import { useRouteScrollRestoration } from '../hooks/useRouteScrollRestoration';
import '../styles/entry-shell.css';
import '../styles/system-design.css';
import DemoBadge from './demo/DemoBadge';


/* ═══════════════════════════════════════════
   どちらのナビを出すか — 幅だけで決めない
   ═══════════════════════════════════════════

   ⚠️ 以前は `md`(768px) の**幅だけ**で切り替えていた。そのため
   **手機を横にした瞬間に 768px を超え、PC 用の横バーが出ていた**。
   大王は横向きで表をよく見る（2026-08-17）ので、これは毎日起きていた。そこで2つ壊れる:

   1. ADMIN で約 2000px 必要な横バーが、その半分以下の幅で出る
   2. 横バーの項目は `px-2.5 py-2` ＝ **約32px**。大王が決めた下限 48px を割る（指で押せない）

   加えて**回すたびにナビが丸ごと入れ替わる**ので、さっき親指が在った場所に何も無くなる。

   → 判定を「幅」から「**指で操作しているか**」へ変えた。
   `pointer: fine` はマウス/トラックパッド、`coarse` は指。
   これで手機は縦でも横でも底部ナビのままになり、押下寸法 56px が保たれ、
   溢れも構造的に起きない。

   ⚠️ **CSS だけで決める**（JS の状態にしない）。`matchMedia` を JS で購読すると
   CDP のリサイズで変化イベントが飛ばず固まる事故がある（他窓が偽物16件を掴んだ）。
   CSS のメディアクエリなら、その経路自体が無い。 */
const DESKTOP_NAV_ONLY = 'hidden [@media(min-width:768px)_and_(pointer:fine)]:block';
const TOUCH_NAV_ONLY = 'fixed bottom-0 inset-x-0 z-50 [@media(min-width:768px)_and_(pointer:fine)]:hidden';

/* ═══════════════════════════════════════════
   Navigation structure — navConfig.ts が唯一のデータソース（F6）
   ═══════════════════════════════════════════ */
interface NavItem {
  to: string;
  /** 呼び名の正本（日本語）。画面へ出すのは {@link NavItem.labelKey} を t() に通したほう */
  label: string;
  labelKey: TranslationKey;
  iconKey: string;
  /** 新しいタブで開く項目（相場のうごき）。NavLink へは navLinkTargetProps で渡す */
  opensNewTab?: true;
}

interface NavGroup {
  /** 折り畳み状態の保存キー。⚠️ 表示名ではなく area を使う（改名で迷子にならないように） */
  area: NavArea;
  /** 見出しの正本（日本語）。画面へ出すのは {@link NavGroup.titleKey} を t() に通したほう */
  title: string;
  titleKey: TranslationKey;
  items: NavItem[];
}

const ctaItem: NavItem = CTA_ENTRY;

/** ロールで絞ったナビグループ（メニュー可視性はここで一元決定） */
function useVisibleNavGroups(): NavGroup[] {
  const role = useAuthStore(s => s.role);
  const operatorId = useAuthStore(s => s.operatorId);
  const isAuthenticated = useAuthStore(s => s.isAuthenticated);
  const navPrefsRaw = useLayoutStore(s => s.navPrefs);
  const companyNavDefaults = useCompanyNavigationDefaultsStore(s => s.defaults);
  const fieldStatus = useFieldFeatureStore(s => s.status);
  const probeField = useFieldFeatureStore(s => s.probe);
  const resetField = useFieldFeatureStore(s => s.reset);
  // 外場の開関を一度だけ実測する。閉じている間は「FIELD 読取専用」を出さない（開いてから出る）
  useEffect(() => {
    if (isAuthenticated && operatorId != null && (role === 'ADMIN' || role === 'OPERATOR')) {
      void probeField(String(operatorId));
    } else {
      resetField();
    }
  }, [isAuthenticated, operatorId, role, probeField, resetField]);
  return useMemo(() => {
    const prefs = resolveEffectiveNavPrefs(navPrefsRaw, companyNavDefaults);
    // ⚠️ 束（業務/経営・分析/設定）は保つ。畳めるようにするための単位なので崩さない。
    //    利用者の並びは**束の中だけ**に効かせる。
    return visibleGroups(role, { field: fieldStatus === 'on' }).map(g => ({ ...g, items: sortWithinGroup(g.items, prefs) }));
  }, [role, navPrefsRaw, companyNavDefaults, fieldStatus]);
}

/* ═══════════════════════════════════════════
   Position Picker
   ═══════════════════════════════════════════ */
const positionIcons: Record<SidebarPosition, string> = { left: '◀', right: '▶', top: '▲', bottom: '▼' };
/** 配置の呼び名は言語ごとに変わるので、ここは<b>翻訳キー</b>だけを持つ（描画側で t() する） */
const positionLabelKeys = {
  left: 'nav.position.left',
  right: 'nav.position.right',
  top: 'nav.position.top',
  bottom: 'nav.position.bottom',
} as const satisfies Record<SidebarPosition, string>;

function PositionPicker({ current, onChange, onClose }: {
  current: SidebarPosition;
  onChange: (p: SidebarPosition) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [onClose]);

  const btn = (pos: SidebarPosition, icon: string) => (
    <button
      onClick={() => { onChange(pos); onClose(); }}
      aria-label={t(positionLabelKeys[pos])}
      aria-pressed={current === pos}
      className={`entry-nav__position w-7 h-7 rounded flex items-center justify-center text-xs transition-all ${
        current === pos
          ? 'bg-blue-500 text-white shadow-sm'
          : 'bg-surface-alt text-content-secondary hover:bg-surface-hover'
      }`}
    >{icon}</button>
  );

  return (
    <div ref={ref} className="z-50 backdrop-blur-sm rounded-xl p-2.5 shadow-2xl bg-surface-card border border-line">
      <div className="grid grid-cols-3 gap-1 w-24">
        <div />{btn('top', '▲')}<div />
        {btn('left', '◀')}
        <div className="w-7 h-7 rounded flex items-center justify-center text-[10px] bg-surface-alt text-content-tertiary">●</div>
        {btn('right', '▶')}
        <div />{btn('bottom', '▼')}<div />
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════
   Collapse Chevron
   ═══════════════════════════════════════════ */
function CollapseChevron({ position, collapsed }: { position: SidebarPosition; collapsed: boolean }) {
  let rotation = 0;
  if (position === 'left')   rotation = collapsed ? 0 : 180;
  if (position === 'right')  rotation = collapsed ? 180 : 0;
  if (position === 'top')    rotation = collapsed ? 90 : 270;
  if (position === 'bottom') rotation = collapsed ? 270 : 90;

  return (
    <svg
      width="14" height="14" viewBox="0 0 16 16" fill="currentColor"
      style={{ transform: `rotate(${rotation}deg)`, transition: 'transform 0.2s' }}
    >
      <path d="M6 3l5 5-5 5V3z" />
    </svg>
  );
}

/* ═══════════════════════════════════════════
   User Avatar (first character)
   ═══════════════════════════════════════════ */
function UserAvatar({ name, size = 'sm' }: { name: string; size?: 'sm' | 'md' }) {
  const initial = name.charAt(0);
  const sz = size === 'md' ? 'w-8 h-8 text-xs' : 'w-6 h-6 text-[10px]';
  return (
    <div className={`entry-nav__avatar ${sz} rounded-full bg-gradient-to-br from-blue-400 to-indigo-500 flex items-center justify-center text-white font-medium flex-shrink-0 shadow-sm`}>
      {initial}
    </div>
  );
}

/* ═══════════════════════════════════════════
   Company Logo Components (dynamic from settings)
   ═══════════════════════════════════════════ */
function CompanyLogoHorizontal({ compact = false }: { compact?: boolean }) {
  const { t } = useI18n();
  const settings = useCompanySettingsStore(s => s.settings);
  const { name } = sidebarBrandText(settings, { name: t('layout.company.fallbackName'), slogan: t('layout.company.fallbackSlogan') });
  const logo = settings?.logoImage;
  const logoSrc = logo || '/logo-128.png';

  return (
    <div className="entry-nav__brand flex items-center gap-2 flex-shrink-0">
      <img src={logoSrc} alt={name} className="w-7 h-7 flex-shrink-0 rounded-lg object-cover shadow-sm" />
      {/* ⚠️ 会社名は会社設定から**利用者が自由に打てる**値で、上限が無い。
          `whitespace-nowrap` のまま親が `flex-shrink-0` だと、長い社名を入れただけで
          ナビ項目を 1 つも増やさずにバーが溢れる（21文字 ≒ 295px を固定消費）。
          縦サイドバー(:258/:332) が既にやっている「min-w-0 の入れ物 + truncate」に揃える。
          ⚠️ overflow-hidden は切るだけで「…」は出ない。truncate は文字側に要る。 */}
      {/* ⚠️ 狭い幅では**装飾より導航を優先する**。実測（768px・ADMIN）で、
          この社名を含む固定消費が 668px あり、項目トラックには 68px しか残らず
          **1 項目も出せなかった**（項目1つ = 98px）。バーの本職は導航なので、
          先に落とすのは社名のほう。ロゴの絵は残すので所属は分かる。 */}
      {!compact && <div className="hidden lg:block min-w-0 max-w-[10rem]">
        <span className="block truncate text-sm font-bold text-content" title={name}>{name}</span>
      </div>}
    </div>
  );
}

/* ═══════════════════════════════════════════
   Vertical Sidebar (left / right)
   ═══════════════════════════════════════════ */
function VerticalSidebar() {
  const { t } = useI18n();
  const { position, setPosition, resolvedTheme, toggleTheme } = useLayoutStore();
  const [showPicker, setShowPicker] = useState(false);
  const operatorName = useAuthStore(s => s.operatorName);
  const logout = useAuthStore(s => s.logout);
  const visibleNavGroups = useVisibleNavGroups();
  const navigate = useNavigate();
  // 束（業務/経営・分析/設定）は縦では使わない。並びは SideMenu が navConfig の組で決める（大王 2026-10-26）
  const visibleItems = useMemo(() => visibleNavGroups.flatMap(g => g.items), [visibleNavGroups]);

  // ⚠️ `replace: true` が要る。push だと履歴に「ログアウト後のログイン画面」が積まれ、
  // 戻るを押すと**認証済みの画面へ戻ろうとして弾かれ、またログインへ**という往復になる。
  const handleLogout = () => { logout(); navigate('/login', { replace: true }); };
  const isRight = position === 'right';
  const isDark = resolvedTheme === 'dark';

  const themeIcon = isDark
    ? <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z" /></svg>
    : <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" /></svg>;

  const settings = useCompanySettingsStore(s => s.settings);
  const brandText = sidebarBrandText(settings, { name: t('layout.company.fallbackName'), slogan: t('layout.company.fallbackSlogan') });
  const logoSrc = settings?.logoImage || '/logo-128.png';

  // 開いているかで形だけ変わる下段（案内・言語・配色・配置・ログアウト）。
  // 旧「固定/折り畳み」の釦は「メニューの表示」（自動・固定・アイコン）へ置き換えた
  const footer = (isExpanded: boolean) => (
    <>
      {/* Tour guide restart */}
      <button
        data-leave-guard=""
        onClick={() => {
          useTourStore.getState().resetTour();
          navigate('/new-slip');
        }}
        title={t('tour.restart')}
        aria-label={t('tour.restart')}
        className={`w-full min-h-10 flex items-center ${!isExpanded ? 'justify-center' : 'gap-2 px-2'} py-1.5 rounded-lg text-sm text-content-tertiary hover:bg-surface-hover transition-colors`}
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="w-5 h-5">
          <path strokeLinecap="round" strokeLinejoin="round" d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 5.25h.008v.008H12v-.008Z" />
        </svg>
        {isExpanded && <span>{t('tour.restart')}</span>}
      </button>

      {/* 言語の熱切替（大王 2026-10-12）。畳んだ栏では押すたびに次の言語へ */}
      {isExpanded ? <LanguageQuickSwitch className="w-full" /> : <LanguageQuickSwitch compact className="mx-auto" />}

      {/* Theme toggle */}
      <button
        onClick={toggleTheme}
        title={t('nav.theme.tooltip', { mode: isDark ? t('nav.theme.dark') : t('nav.theme.light') })}
        className={`w-full flex items-center ${!isExpanded ? 'justify-center' : 'gap-2 px-2'} py-1.5 rounded-lg text-xs text-content-tertiary hover:bg-surface-hover transition-all`}
      >
        {themeIcon}
        {isExpanded && <span>{isDark ? t('nav.theme.toLight') : t('nav.theme.toDark')}</span>}
      </button>

      {/* Position picker */}
      <div className="relative w-full">
        <button
          onClick={() => setShowPicker(!showPicker)}
          title={t('nav.position.change')}
          className={`w-full flex items-center ${!isExpanded ? 'justify-center' : 'gap-2 px-2'} py-1.5 rounded-lg text-xs text-content-tertiary hover:bg-surface-hover transition-all`}
        >
          <span className="text-[11px]">{positionIcons[position]}</span>
          {isExpanded && <span>{t('nav.position.placement', { dir: t(positionLabelKeys[position]) })}</span>}
        </button>
        {showPicker && (
          <div className={`absolute ${isRight ? 'right-full mr-2' : 'left-full ml-2'} bottom-0`}>
            <PositionPicker current={position} onChange={setPosition} onClose={() => setShowPicker(false)} />
          </div>
        )}
      </div>

      {/* User info & logout */}
      {operatorName && (
        !isExpanded ? (
          <button
            data-leave-guard=""
            onClick={handleLogout}
            title={t('nav.logout.withName', { name: operatorName })}
            className="nav-logout w-full flex items-center justify-center py-2 rounded-lg text-content-tertiary hover:bg-red-500/10 hover:text-red-400 transition-all"
          >
            <span className="[&>svg]:w-4 [&>svg]:h-4">{icons.logout}</span>
          </button>
        ) : (
          <div className="flex items-center gap-2 px-2 py-2 mt-0.5">
            <div className="w-6 h-6 rounded-full bg-blue-500 flex items-center justify-center shrink-0">
              <span className="text-white text-[9px] font-bold">{operatorName.charAt(0)}</span>
            </div>
            <span className="text-xs truncate flex-1 text-content-secondary" title={operatorName}>{operatorName}</span>
            <button
              data-leave-guard=""
              onClick={handleLogout}
              title={t('nav.logout')}
              className="nav-logout text-content-tertiary hover:text-red-400 transition-colors p-1 rounded hover:bg-surface-hover"
            >
              <span className="[&>svg]:w-4 [&>svg]:h-4">{icons.logout}</span>
            </button>
          </div>
        )
      )}
    </>
  );

  return (
    <SideMenu
      items={visibleItems}
      side={isRight ? 'right' : 'left'}
      brand={{ logoSrc, name: brandText.name, slogan: brandText.slogan }}
      footer={footer}
    />
  );
}

/* ═══════════════════════════════════════════
   Horizontal Sidebar (top / bottom)
   ═══════════════════════════════════════════ */
function HorizontalSidebar() {
  const { t } = useI18n();
  const isEntry = useLocation().pathname === '/new-slip';
  const { collapsed, position, toggleCollapsed, setPosition, resolvedTheme, toggleTheme } = useLayoutStore();
  const [showPicker, setShowPicker] = useState(false);
  const operatorName = useAuthStore(s => s.operatorName);
  const role = useAuthStore(s => s.role);
  const logout = useAuthStore(s => s.logout);
  const visibleNavGroups = useVisibleNavGroups();
  const navigate = useNavigate();

  // 利用者の並びに従って全項目を出し、実測で入る分だけを見せる。
  // 入りきらなかった分は「その他」に居るので、一つも到達不能にならない。
  const navPrefsRaw = useLayoutStore(s => s.navPrefs);
  const companyNavDefaults = useCompanyNavigationDefaultsStore(s => s.defaults);
  const fieldStatus = useFieldFeatureStore(s => s.status);
  const allBarEntries = useMemo(
    () => orderedNavEntries(role, resolveEffectiveNavPrefs(navPrefsRaw, companyNavDefaults), { features: { field: fieldStatus === 'on' } }),
    [role, navPrefsRaw, companyNavDefaults, fieldStatus],
  );
  const { trackRef, count: fitCount } = useTrackFit(allBarEntries.length);
  const menuItems = allBarEntries.slice(fitCount);

  // ⚠️ `replace: true` が要る。push だと履歴に「ログアウト後のログイン画面」が積まれ、
  // 戻るを押すと**認証済みの画面へ戻ろうとして弾かれ、またログインへ**という往復になる。
  const handleLogout = () => { logout(); navigate('/login', { replace: true }); };
  const isDark = resolvedTheme === 'dark';

  // Theme classes — accent colors kept as isDark ternaries, rest uses CSS variables
  const txtActive = isDark ? 'text-white' : 'text-slate-900';
  const activeBg = isDark ? 'bg-white/[0.1]' : 'bg-black/[0.06]';

  const hThemeIcon = isDark
    ? <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M21.752 15.002A9.718 9.718 0 0118 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 003 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 009.002-5.998z" /></svg>
    : <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" strokeWidth={1.5} stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M12 3v2.25m6.364.386l-1.591 1.591M21 12h-2.25m-.386 6.364l-1.591-1.591M12 18.75V21m-4.773-4.227l-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 11-7.5 0 3.75 3.75 0 017.5 0z" /></svg>;

  const tourControl = <button type="button" title={t('tour.restart')} aria-label={t('tour.restart')} data-leave-guard=""
    onClick={() => { useTourStore.getState().resetTour(); navigate('/new-slip'); }}
    className="min-h-12 min-w-12 flex shrink-0 items-center justify-center rounded-lg text-content-secondary hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 dark:focus-visible:outline-blue-400">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5} className="h-5 w-5" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M9.879 7.519c1.171-1.025 3.071-1.025 4.242 0 1.172 1.025 1.172 2.687 0 3.712-.203.179-.43.326-.67.442-.745.361-1.45.999-1.45 1.827v.75M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0Zm-9 5.25h.008v.008H12v-.008Z" />
    </svg>
  </button>;

  return (
    <aside className="entry-nav nav-sidebar-h no-print transition-all duration-200 relative z-50 overflow-visible">
      {collapsed ? (
        /* ── Collapsed: thin icon bar ── */
        <div className="entry-nav__compact flex items-center px-3 py-1.5 gap-1">
          {/* 新しい版が在ればロゴの席をその場で差し替える（箱は残すので何も動かない・AppNewBuildNotice） */}
          <NavNewBuildSlot variant="icon" className="flex-shrink-0">
            {isEntry ? <CompanyLogoHorizontal compact /> : <div className="w-7 h-7 rounded-lg bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-white font-bold text-[11px] shadow-md shadow-blue-500/20 mr-2 flex-shrink-0">金</div>}
          </NavNewBuildSlot>

          {/* CTA first */}
          <NavLink
            to={ctaItem.to}
            title={t(ctaItem.labelKey)}
            className={({ isActive }) =>
              `entry-nav__cta flex items-center justify-center w-9 h-9 rounded-lg text-base transition-all ${
                isActive
                  ? 'bg-blue-600 text-white shadow-md shadow-blue-600/30'
                  : 'bg-blue-600/60 text-white hover:bg-blue-600 hover:shadow-md hover:shadow-blue-500/20'
              }`
            }
          >
            {icons[ctaItem.iconKey]}
          </NavLink>

          <div className={`w-px h-6 t-divider-v mx-1`} />

          {/* 絵は縮めて 1 行に収め、それでも入らない幅では折り返す。折り返さないと右の操作
              （ログアウト・展開）が画面の外へ出て押せなくなる（1024px で実測・2026-11-25） */}
          <div className="flex flex-1 min-w-0 flex-wrap items-center gap-1">
          {visibleNavGroups.map((group, gi) => (
            <div key={group.area} className="contents">
              {gi > 0 && <div className={`w-[2px] h-5 rounded-full t-divider-v mx-1 opacity-60`} />}
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to} {...navLinkTargetProps(item)}
                  title={t(item.labelKey)}
                  className={({ isActive }) =>
                    `flex items-center justify-center grow basis-[22px] max-w-9 h-9 rounded-lg transition-all ${
                      isActive
                        ? `${activeBg} ${txtActive}`
                        : 'text-content-secondary hover:bg-surface-hover'
                    }`
                  }
                >
                  {icons[item.iconKey]}
                </NavLink>
              ))}
            </div>
          ))}

          </div>
          {tourControl}
          {operatorName && <span className="text-xs text-content-secondary mr-1">{operatorName}</span>}
          <LanguageQuickSwitch compact />
          <button
            data-leave-guard=""
            onClick={handleLogout}
            title={t('nav.logout')}
            className="nav-logout w-8 h-8 flex items-center justify-center rounded-lg text-content-secondary hover:bg-red-500/10 hover:text-red-400 transition-all"
          ><span className="[&>svg]:w-4 [&>svg]:h-4">{icons.logout}</span></button>
          <div className="relative">
            <button
              onClick={() => setShowPicker(!showPicker)}
              title={t('nav.position.change')}
              className="w-8 h-8 flex items-center justify-center rounded-lg text-xs text-content-tertiary hover:bg-surface-hover"
            >{positionIcons[position]}</button>
            {showPicker && (
              <div className={`absolute right-0 ${position === 'top' ? 'top-full mt-2' : 'bottom-full mb-2'}`}>
                <PositionPicker current={position} onChange={setPosition} onClose={() => setShowPicker(false)} />
              </div>
            )}
          </div>
          <button
            onClick={toggleCollapsed}
            title={t('nav.bar.expand')}
            className="w-8 h-8 flex items-center justify-center rounded-lg text-content-tertiary hover:bg-surface-hover"
          ><CollapseChevron position={position} collapsed={collapsed} /></button>
        </div>
      ) : (
        /* ── Expanded ── */
        <div className="entry-nav__expanded px-4 py-2.5">
          <div className="entry-nav__row flex items-center gap-3">
            <NavNewBuildSlot variant="row" className="flex-shrink-0"><CompanyLogoHorizontal /></NavNewBuildSlot>

            <div className={`h-6 w-px t-divider-v`} />

            {/* CTA */}
            <NavLink
              to={ctaItem.to}
              className={({ isActive }) =>
                `entry-nav__cta flex items-center gap-2 px-4 py-2 rounded-lg text-sm font-medium transition-all whitespace-nowrap ${
                  isActive
                    ? 'bg-gradient-to-r from-blue-600 to-blue-500 text-white shadow-md shadow-blue-600/30'
                    : 'bg-blue-600/70 text-white hover:bg-blue-600 hover:shadow-md hover:shadow-blue-500/20'
                }`
              }
            >
              {icons[ctaItem.iconKey]}
              <span>{t(ctaItem.labelKey)}</span>
            </NavLink>

            <div className={`h-6 w-px t-divider-v`} />

            {/* ── 項目トラック ──
                ⚠️ **ここが「二度と溢れない」の本体。**
                伸縮子はこの1つだけで、ロゴ・CTA・「その他」・右コントロールは全部 flex-shrink-0。
                `min-w-0` で箱が縮み、`overflow-hidden` で溢れた分が裁断されるので、
                採寸が全部外れても JS が1行も動かなくても、
                **文字が右コントロールへ重なる経路が構造的に存在しない**。
                ⚠️ この中に absolute のポップアップを描かないこと。黙って切られ、
                スクロールバーも出ないのでどの監視にも映らない（他窓が今日2件出した形）。 */}
            <nav ref={trackRef} className="entry-nav__track flex items-center gap-0.5 flex-1 min-w-0 overflow-hidden">
              {/* ⚠️ **入る分だけ描くのではなく、常に全部描いて溢れた分を視覚的に伏せる。**
                  消してしまうと幅が変わり、幅が変わると入る個数が変わり、
                  隠す⇄戻すの振動になる。箱が残っていれば右端の座標が個数に依存しない。 */}
              {allBarEntries.map((item, i) => {
                const hidden = i >= fitCount;
                return (
                  <NavLink
                    key={item.to}
                    to={item.to} {...navLinkTargetProps(item)}
                    data-nav-item
                    data-nav-area={item.area}
                    data-nav-group-start={i > 0 && allBarEntries[i - 1].area !== item.area || undefined}
                    aria-hidden={hidden || undefined}
                    tabIndex={hidden ? -1 : undefined}
                    className={({ isActive }) =>
                      `flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-[13px] transition-all whitespace-nowrap flex-shrink-0 ${
                        hidden ? 'invisible pointer-events-none ' : ''
                      }${
                        isActive
                          ? `${activeBg} ${txtActive}`
                          : 'text-content-secondary hover:bg-surface-hover'
                      }`
                    }
                  >
                    {icons[item.iconKey]}
                    <span>{t(item.labelKey)}</span>
                  </NavLink>
                );
              })}
            </nav>

            {/* 逃げ道は**クリップ容器の外**に置く。中に入れると、見積りが外れたときに
                切られてはいけない唯一の要素が切られ、隠れた項目へ行けなくなる */}
            <NavOverflowMenu
              items={menuItems}
              icons={icons}
              position={position}
              txtActive={txtActive}
              activeBg={activeBg}
            />

            {/* Right controls */}
            <div data-nav-controls className="entry-nav__controls flex items-center gap-1 flex-shrink-0">
              {tourControl}
              {operatorName && (
                <div className="flex items-center gap-1.5 mr-1 min-w-0 max-w-[7rem]">
                  <UserAvatar name={operatorName} />
                  {/* 操作員名も上限が無い。長い名前ほど症状が悪化していた。
                      ⚠️ 社名と同じ理由で、狭い幅では名前を落として導航に幅を返す。
                      顔（アバター）は残るので誰でログインしているかは分かる。 */}
                  <span className="hidden xl:block truncate text-xs text-content-secondary" title={operatorName}>{operatorName}</span>
                </div>
              )}
              <button
                data-leave-guard=""
                onClick={handleLogout}
                title={t('nav.logout')}
                className="nav-logout w-8 h-8 flex items-center justify-center rounded-lg text-content-secondary hover:bg-red-500/10 hover:text-red-400 transition-all"
              ><span className="[&>svg]:w-4 [&>svg]:h-4">{icons.logout}</span></button>
              <LanguageQuickSwitch />
              <button
                onClick={toggleTheme}
                title={t('nav.theme.tooltip', { mode: resolvedTheme === 'dark' ? t('nav.theme.dark') : t('nav.theme.light') })}
                className="w-8 h-8 flex items-center justify-center rounded-lg text-content-tertiary hover:bg-surface-hover transition-all"
              >{hThemeIcon}</button>
              <div className="relative">
                <button
                  onClick={() => setShowPicker(!showPicker)}
                  title={t('nav.position.change')}
                  className="w-8 h-8 flex items-center justify-center rounded-lg text-xs text-content-tertiary hover:bg-surface-hover"
                >{positionIcons[position]}</button>
                {showPicker && (
                  <div className={`absolute right-0 ${position === 'top' ? 'top-full mt-2' : 'bottom-full mb-2'}`}>
                    <PositionPicker current={position} onChange={setPosition} onClose={() => setShowPicker(false)} />
                  </div>
                )}
              </div>
              <button
                onClick={toggleCollapsed}
                title={t('nav.sidebar.collapse')}
                className="w-8 h-8 flex items-center justify-center rounded-lg text-content-tertiary hover:bg-surface-hover"
              ><CollapseChevron position={position} collapsed={collapsed} /></button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}

/* ═══════════════════════════════════════════
   Root Layout
   ═══════════════════════════════════════════ */
export default function Layout() {
  const location = useLocation();
  const isEntry = location.pathname === '/new-slip';
  const shellClass = isEntry ? 'system-shell entry-shell' : 'system-shell';
  const { position } = useLayoutStore();
  // ⚠️ <b>必ず resolvedTheme を見る。</b> ここは `theme === 'dark'` と書いてあり、
  // `'system'`（端末に従う）を足したときに false と判定して、
  // store が付けたばかりの dark クラスを<b>この effect が剥がしていた</b>
  // —— 端末が暗色でも白いまま、という症状（実機で踏んだ）。
  // 色を決める唯一の出どころは store の applyTheme で、ここはその取りこぼしを
  // 埋めるだけの保険。判定材料を間違えると保険が加害者になる。
  const resolvedTheme = useLayoutStore(s => s.resolvedTheme);
  const fetchCompanyNavDefaults = useCompanyNavigationDefaultsStore(s => s.fetch);
  const fetchCompanyBranding = useCompanySettingsStore(s => s.fetch);
  const isHorizontal = position === 'top' || position === 'bottom';
  const contentRef = useRouteScrollRestoration(location.key, location.pathname);

  useEffect(() => {
    const root = document.documentElement;
    if (resolvedTheme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
  }, [resolvedTheme]);

  useEffect(() => {
    void fetchCompanyNavDefaults();
  }, [fetchCompanyNavDefaults]);

  // 会社名・標語・ロゴ（会社設定）。⚠️ <b>ここで呼ばないと PC では誰も取りに行かない</b> ——
  // 2026-08-17 の掃除で、取得を呼んでいた部品（旧 CompanyLogo）ごと消え、DB に正しい社名が在るのに
  // 仮の「金属スクラップ／株式会社」が 3 か月出続けた（2026-11-21 大王指摘）。
  // 守りは Layout.companyBrand.render.test.tsx（store を空のまま描く）。
  useEffect(() => {
    void fetchCompanyBranding();
  }, [fetchCompanyBranding]);

  // タブ名も同じ社名にする（印刷などが一時的に差し替えた名前は上書きしない・utils/companyDocumentTitle.ts）
  const companyNameForTitle = useCompanySettingsStore(s => s.settings?.companyName);
  useEffect(() => {
    applyCompanyDocumentTitle(companyNameForTitle);
  }, [companyNameForTitle]);

  // 内容区は縦横どちらの配置でも同一。分岐ごとに書くと
  // 「片方だけ遷移が付く」形の食い違いが起きる — 導航で実際に2件出た形
  // （navConfig.ts の冒頭に経緯あり）。この定数のおかげで
  // このファイルに出口タグが1個しか無い状態を保てる（guard テストが個数を固定する）。
  const content = (
    <main ref={contentRef} className="system-content flex-1 min-w-0 overflow-auto pb-[calc(64px+env(safe-area-inset-bottom,0px))] [@media(min-width:768px)_and_(pointer:fine)]:pb-0">
      <CounterScreenQuotaBanner />
      {/* 演示套件の「デモ環境」札。fixed で右上に浮かぶ・押せない（111）。本番は何も描かない */}
      <DemoBadge />
      {/* 署名到着の札と F8（大王 2026-09-26）。fixed で右上に浮かぶので置き場所は流れに影響しない。
          PageTransition の外 —— 頁を移っても札が消えない・張り直されない */}
      <IpadArrivalCards />
      {/* 外場の来場を開単タブへ映す輪詢も全頁で回す（開単頁の外でも札と「チン」が出る・大王 2026-10-17） */}
      <FieldOrderLink />
      <FieldArrivalCards />
      {/* 門（お客様が確認した明細と伝票が合わない）の出口。どの画面で止められても出す（大王 2026-09-27） */}
      <CounterDetailsGateDialog />
      <CounterRecoveryDialog />
      {/* 「OCR へ渡す」の前の確かめ（大王 2026-10-19 草稿 v1）。画面に 1 つ */}
      <CounterDispatchPrompt />
      {/* 新しい版の知らせ・触る端末の分（2026-11-13）。fixed で下に浮かぶので流れに影響しない（111）。
          PC は菜单栏の会社ロゴの席（NavNewBuildSlot）が出す。見張りは下の NewBuildNoticeProvider の 1 つだけ */}
      <AppNewBuildNotice />
      {/* 触る端末の札が最後の行を隠さないよう、下にだけ余白を足す（Outlet の後ろ・前に置くと頁を押し下げる）。
          PageTransition の<b>中</b> —— 外だと入れ物（h-full）の直後＝長い頁の途中に重なり、末尾は空かない */}
      <PageTransition><Outlet /><AppNewBuildNoticeSpacer /></PageTransition>
    </main>
  );

  if (isHorizontal) {
    return (
      <NewBuildNoticeProvider>
      <div className={`${shellClass} flex flex-col h-screen transition-colors`} style={{ backgroundColor: 'rgb(var(--layout-bg))' }}>
        {position === 'top' && <div className={DESKTOP_NAV_ONLY}><HorizontalSidebar /></div>}
        {content}
        {position === 'bottom' && <div className={DESKTOP_NAV_ONLY}><HorizontalSidebar /></div>}
        <div className={`system-mobile-nav ${TOUCH_NAV_ONLY}`}>
          <MobileBottomNav />
        </div>
        <ShortcutHelpOverlay />
      </div>
      </NewBuildNoticeProvider>
    );
  }

  return (
    <NewBuildNoticeProvider>
    <div className={`${shellClass} flex h-screen transition-colors`} style={{ backgroundColor: 'rgb(var(--layout-bg))' }}>
      {position === 'left' && <div className={DESKTOP_NAV_ONLY}><VerticalSidebar /></div>}
      {content}
      {position === 'right' && <div className={DESKTOP_NAV_ONLY}><VerticalSidebar /></div>}
      <div className={`system-mobile-nav ${TOUCH_NAV_ONLY}`}>
        <MobileBottomNav />
      </div>
      <ShortcutHelpOverlay />
    </div>
    </NewBuildNoticeProvider>
  );
}
