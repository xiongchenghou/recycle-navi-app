import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useLayoutStore, type ThemeMode } from '../stores/useLayoutStore';
import { PAGE_TRANSITIONS, pageTransitionOf } from '../utils/pageTransition';
import { useAuthStore } from '../stores/useAuthStore';
import {
  resolveEffectiveNavPrefs, resolveNavPrefs, withPersonalNavChannel,
  DEFAULT_NAV_ORDER, DEFAULT_MOBILE_ORDER, type NavPrefs,
} from '../navPrefs';
import NavOrderEditor from '../components/nav/NavOrderEditor';
import PageHeader from '../components/PageHeader';
import { useI18n } from '../i18n/useI18n';
import { LOCALES, type Locale, type TranslationKey } from '../i18n';
import { useCompanyNavigationDefaultsStore } from '../stores/useCompanyNavigationDefaultsStore';
import { companySettingsApi } from '../api/companySettings';
import { getApiErrorMessage } from '../api/client';
import { toast } from 'sonner';
import { useNavMenuStore } from '../stores/useNavMenuStore';
import { NAV_MENU_MODES, type NavMenuMode } from '../utils/navMenu';

/**
 * ⚠️ 「端末に合わせる」をここに置いてあるのが、`'system'` へ戻れる<b>唯一の入口</b>。
 * ヘッダの明暗トグルは押した時点で明示の指定になる（`'system'` から抜ける）ので、
 * この選択肢を消すと二度と端末追随に戻せなくなる。
 */
/**
 * 言語ボタンの翻訳キー対応表。<b>型騙し（`as 'language.zh-CN'`）の代わり</b> —
 * `satisfies Record<Locale, ...>` なので、言語を 4 つ目に増やして
 * ここへキーを足し忘れると <b>tsc で落ちる</b>（実行時まで隠れない）。
 */
const LOCALE_LABEL_KEYS = {
  'zh-CN': 'language.zh-CN',
  'ja-JP': 'language.ja-JP',
  'en-US': 'language.en-US',
} as const satisfies Record<Locale, `language.${Locale}`>;

const THEME_CHOICES: { value: ThemeMode; labelKey: TranslationKey }[] = [
  { value: 'system', labelKey: 'appearance.theme.system' },
  { value: 'light', labelKey: 'appearance.theme.light' },
  { value: 'dark', labelKey: 'appearance.theme.dark' },
];

const NAV_MODE_CARD_KEYS = {
  auto: { title: 'nav.mode.autoLong', hint: 'nav.mode.autoHint' },
  pinned: { title: 'nav.mode.pinnedLong', hint: 'nav.mode.pinnedHint' },
  icons: { title: 'nav.mode.iconsLong', hint: 'nav.mode.iconsHint' },
} as const satisfies Record<NavMenuMode, { title: TranslationKey; hint: TranslationKey }>;

const TRANSITION_LABEL_KEYS = {
  none: 'appearance.transition.none', fade: 'appearance.transition.fade', fall: 'appearance.transition.fall',
  zoom: 'appearance.transition.zoom', slide: 'appearance.transition.slide', blur: 'appearance.transition.blur',
  wipe: 'appearance.transition.wipe', flip: 'appearance.transition.flip',
} as const satisfies Record<(typeof PAGE_TRANSITIONS)[number]['id'], TranslationKey>;

const TRANSITION_DESCRIPTION_KEYS = {
  none: 'appearance.transition.none.description', fade: 'appearance.transition.fade.description',
  fall: 'appearance.transition.fall.description', zoom: 'appearance.transition.zoom.description',
  slide: 'appearance.transition.slide.description', blur: 'appearance.transition.blur.description',
  wipe: 'appearance.transition.wipe.description', flip: 'appearance.transition.flip.description',
} as const satisfies Record<(typeof PAGE_TRANSITIONS)[number]['id'], TranslationKey>;

/**
 * 外観設定 — いまは「ページ遷移エフェクト」だけ。
 *
 * <p>保存ボタンは置かない。テーマ切替と同じで、選んだ瞬間に効いて
 * zustand の persist がそのまま localStorage へ落とす。端末ごとの好みなので
 * 後端にも DB にも出さない。</p>
 *
 * <p>効果の一覧・class・時間は utils/pageTransition.ts が正本。
 * この画面には判定を書かないこと（この画面群は描画テストを持たない）。</p>
 */
export default function AppearanceSettingsPage() {
  const { locale, setLocale, t } = useI18n();
  const role = useAuthStore(s => s.role);
  const navPrefsRaw = useLayoutStore(s => s.navPrefs);
  const setNavPrefs = useLayoutStore(s => s.setNavPrefs);
  const companyNavDefaults = useCompanyNavigationDefaultsStore(s => s.defaults);
  const companyNavLoaded = useCompanyNavigationDefaultsStore(s => s.loaded);
  const fetchCompanyNavDefaults = useCompanyNavigationDefaultsStore(s => s.fetch);
  const replaceCompanyNavDefaults = useCompanyNavigationDefaultsStore(s => s.replace);
  // 個人の各端末順 → 全社既定 → 内蔵既定。PC と手機は別々に解決する。
  const prefs = resolveEffectiveNavPrefs(navPrefsRaw, companyNavDefaults);
  const [companyDraft, setCompanyDraft] = useState<NavPrefs>(() => resolveNavPrefs(null));
  const [savingCompanyNav, setSavingCompanyNav] = useState(false);

  useEffect(() => {
    void fetchCompanyNavDefaults();
  }, [fetchCompanyNavDefaults]);

  useEffect(() => {
    if (companyNavLoaded) setCompanyDraft(resolveNavPrefs(companyNavDefaults));
  }, [companyNavDefaults, companyNavLoaded]);

  const saveCompanyNavigation = async () => {
    setSavingCompanyNav(true);
    try {
      const response = await companySettingsApi.saveNavigationDefaults({
        order: companyDraft.order,
        mobileOrder: companyDraft.mobileOrder ?? [...DEFAULT_MOBILE_ORDER],
      });
      replaceCompanyNavDefaults(response.data);
      setCompanyDraft(resolveNavPrefs(response.data));
      toast.success(t('appearance.companyDefaultsSaved'));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('appearance.companyDefaultsError')));
    } finally {
      setSavingCompanyNav(false);
    }
  };

  const navMenuMode = useNavMenuStore(s => s.prefs.mode);
  const setNavMenuMode = useNavMenuStore(s => s.setMode);

  const theme = useLayoutStore(s => s.theme);
  const resolvedTheme = useLayoutStore(s => s.resolvedTheme);
  const setTheme = useLayoutStore(s => s.setTheme);
  const pageTransition = useLayoutStore(s => s.pageTransition);
  const setPageTransition = useLayoutStore(s => s.setPageTransition);
  const current = pageTransitionOf(pageTransition);

  const skipSlipTypeSwitchConfirm = useLayoutStore(s => s.skipSlipTypeSwitchConfirm);
  const setSkipSlipTypeSwitchConfirm = useLayoutStore(s => s.setSkipSlipTypeSwitchConfirm);
  const skippingSlipType = skipSlipTypeSwitchConfirm === true;

  // プレビュー枠を作り直してアニメーションを再生させるための連番
  const [previewTick, setPreviewTick] = useState(0);
  const replay = () => setPreviewTick(n => n + 1);

  const choose = (id: string) => {
    setPageTransition(id);
    replay();
  };

  return (
    <div className="system-page" data-system-page="AppearanceSettingsPage">
      <PageHeader title={t('appearance.title')} subtitle={t('appearance.subtitle')} />
      <div className="px-4 pb-8 md:px-6 [@media(min-width:768px)_and_(pointer:fine)]:pb-6 max-w-[1600px] space-y-5">
      {/* ── 表示言語 ──
          見出しを 3 言語併記にしてあるのは<b>意図</b>。日本語が読めない操作員にとって、
          言語切替の入口だけは「今の画面の言語」に依存せず見つけられなければならない
          （設定画面そのものはまだ日本語なので、ここが日本語だけだと辿り着けない）。
          ボタンの文字も各言語の自称なので、どの言語で見ても読める。 */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm p-5 space-y-4">
        <div>
          <h2 className="system-section-title text-sm font-bold text-content">
            表示言語 / 显示语言 / Display Language
          </h2>
          <p className="system-note text-xs text-content-tertiary mt-1">
            {t('language.hint')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {LOCALES.map((code) => (
            <button
              key={code}
              type="button"
              onClick={() => setLocale(code)}
              aria-pressed={locale === code}
              className="system-action system-option rounded-lg border px-4 py-2 text-sm max-md:min-h-touch"
            >
              {t(LOCALE_LABEL_KEYS[code])}
            </button>
          ))}
        </div>
      </div>

      {/* ── テーマ ── */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm p-5 space-y-4">
        <div>
          <h2 className="system-section-title text-sm font-bold text-content">{t('appearance.brightness')}</h2>
          <p className="system-note text-xs text-content-tertiary mt-1">
            {t('appearance.brightnessHint')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {THEME_CHOICES.map(c => (
            <button
              key={c.value}
              type="button"
              onClick={() => setTheme(c.value)}
              aria-pressed={theme === c.value}
              className="system-action system-option rounded-lg border px-4 py-2 text-sm max-md:min-h-touch"
            >
              {t(c.labelKey)}
            </button>
          ))}
        </div>
        {theme === 'system' && (
          <p className="system-note text-xs text-content-tertiary">
            {t('appearance.systemThemeLead')}<b>{t(resolvedTheme === 'dark' ? 'appearance.theme.dark' : 'appearance.theme.light')}</b>{t('appearance.systemThemeTail')}
          </p>
        )}
      </div>

      {/* ── メニューの表示（PC の縦サイドバー・大王 2026-10-26）──
          サイドバー底部の切替と同じ store を読む（どちらで変えても同じ値・人ごとに後端へ保存） */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm p-5 space-y-4" data-nav-menu-mode-panel>
        <div>
          <h2 className="system-section-title text-sm font-bold text-content">{t('nav.mode.title')}</h2>
          <p className="system-note text-xs text-content-tertiary mt-1">{t('nav.mode.note')}</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-3" role="radiogroup" aria-label={t('nav.mode.title')}>
          {NAV_MENU_MODES.map(m => (
            <button
              key={m}
              type="button"
              role="radio"
              aria-checked={navMenuMode === m}
              onClick={() => setNavMenuMode(m)}
              className="system-action system-option rounded-lg border px-4 py-3 text-left max-md:min-h-touch"
            >
              <span className="block text-sm font-semibold">{t(NAV_MODE_CARD_KEYS[m].title)}</span>
              <span className="system-caption block text-xs text-content-tertiary mt-0.5">{t(NAV_MODE_CARD_KEYS[m].hint)}</span>
            </button>
          ))}
        </div>
      </div>


      {/* ── 取引区分の手動切替確認（保存時の終検は対象外） ── */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm p-5 space-y-4">
        <div>
          <h2 className="system-section-title text-sm font-bold text-content">{t('appearance.slipTypeSwitchTitle')}</h2>
          <p className="system-note text-xs text-content-tertiary mt-1">{t('appearance.slipTypeSwitchHint')}</p>
        </div>
        <label className="system-choice flex items-start gap-3 cursor-pointer select-none">
          <input type="checkbox" role="switch" aria-checked={!skippingSlipType}
            aria-label={t('appearance.slipTypeSwitchAction')} checked={!skippingSlipType}
            onChange={e => setSkipSlipTypeSwitchConfirm(!e.target.checked)}
            className="w-4 h-4 mt-0.5 rounded accent-blue-600 cursor-pointer shrink-0" />
          <span className="text-sm text-content">
            {t('appearance.slipTypeSwitchAction')}
            <span className="system-caption block text-xs text-content-tertiary mt-0.5">
              {t(skippingSlipType ? 'appearance.slipTypeSwitchOff' : 'appearance.slipTypeSwitchOn')}
            </span>
          </span>
        </label>
      </div>

      {/* ── ページ遷移エフェクト ── */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm p-5 space-y-4">
        <div>
          <h2 className="system-section-title text-sm font-bold text-content">{t('appearance.pageTransition')}</h2>
          <p className="system-note text-xs text-content-tertiary mt-1">
            {t('appearance.pageTransitionHint')}
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          {/* 選択肢 */}
          <div role="radiogroup" aria-label={t('appearance.pageTransition')} className="space-y-1.5">
            {PAGE_TRANSITIONS.map(transition => {
              const selected = transition.id === current.id;
              return (
                <button
                  key={transition.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => choose(transition.id)}
                  className={`system-action ${
                    'w-full text-left rounded-lg border px-3.5 py-2.5 transition-colors ' +
                    (selected
                      ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/10'
                      : 'border-line bg-surface-alt hover:bg-surface-hover')
                  }`}
                >
                  <div className="flex items-baseline justify-between gap-3">
                    <span className={'text-sm font-semibold ' + (selected ? 'text-blue-700 dark:text-blue-300' : 'text-content')}>
                      {t(TRANSITION_LABEL_KEYS[transition.id])}
                    </span>
                    <span className="system-caption system-number text-[11px] tabular-nums text-content-tertiary shrink-0">
                      {transition.durationMs > 0 ? `${transition.durationMs}ms` : '—'}
                    </span>
                  </div>
                  <p className="system-note text-[11.5px] leading-relaxed text-content-secondary mt-0.5">{t(TRANSITION_DESCRIPTION_KEYS[transition.id])}</p>
                </button>
              );
            })}
          </div>

          {/* プレビュー */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="system-caption text-xs font-bold text-content-secondary">{t('appearance.preview')}</span>
              <button
                type="button"
                onClick={replay}
                className="system-action text-xs px-2.5 py-1 rounded-md border border-line bg-surface-alt hover:bg-surface-hover text-content-secondary transition-colors"
              >
                {t('appearance.replay')}
              </button>
            </div>

            <div className="rounded-lg border border-line bg-surface-alt overflow-hidden h-[260px]">
              <div key={previewTick} className={current.className ? `h-full ${current.className}` : 'h-full'}>
                <div className="p-4 space-y-2.5">
                  <div className="text-sm font-bold text-content">{t('appearance.previewHistory')}</div>
                  <div className="system-caption text-[11px] text-content-tertiary">{t('appearance.previewPeriod')}</div>
                  <div className="system-panel rounded-md border border-line bg-surface-card divide-y divide-line">
                    {[
                      ['231847', '丸和金属', '¥561,984'],
                      ['231846', '東和商事', '¥88,420'],
                      ['231845', '個人', '¥12,600'],
                      ['231844', '富山繁', '¥3,184,000'],
                    ].map(([no, name, amount]) => (
                      <div key={no} className="system-caption flex items-center justify-between px-3 py-2 text-[11.5px]">
                        <span className="system-number text-content-tertiary tabular-nums">{no}</span>
                        <span className="text-content flex-1 px-3 truncate">{name}</span>
                        <span className="system-number text-content tabular-nums">{amount}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            <p className="system-note text-[11px] text-content-tertiary leading-relaxed">
              {t('appearance.previewHint')}
            </p>
            <div className="flex flex-wrap gap-2">
              <Link
                to="/history"
                className="text-xs px-3 py-1.5 rounded-md border border-line bg-surface-alt hover:bg-surface-hover text-content-secondary transition-colors"
              >
                {t('appearance.openHistory')}
              </Link>
              <Link
                to="/settings/remarks"
                className="text-xs px-3 py-1.5 rounded-md border border-line bg-surface-alt hover:bg-surface-hover text-content-secondary transition-colors"
              >
                {t('appearance.openRemarks')}
              </Link>
            </div>
          </div>
        </div>

        <p className="system-note text-[11px] text-content-tertiary border-t border-line pt-3 leading-relaxed">
          {t('appearance.reducedMotionHint')}
        </p>
      </div>

      {/* ── メニューの並び ──
          ⚠️ 2本に分けているのは、同じ人が端末ごとに違う仕事をしているから
          （大王 2026-08-17: PC＝開単・印刷／手機＝写真・注文照会・売上と財務）。
          ⚠️ 下へ落としても**項目は消えない**。必ず「その他」に入る。 */}
      <div className="system-panel bg-surface-card rounded-xl shadow-sm p-5 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="system-section-title text-sm font-bold text-content">{t('appearance.menuOrder')}</h2>
            <p className="system-note text-xs text-content-tertiary mt-1 leading-relaxed">
              {t('appearance.menuOrderLead')}<b>{t('appearance.menuOrderNotHidden')}</b>{t('appearance.menuOrderMiddle')}<b>{t('appearance.menuOrderGroups')}</b>{t('appearance.menuOrderTail')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setNavPrefs(null)}
            className="system-action shrink-0 min-h-[48px] px-4 rounded-xl border border-line text-xs text-content-secondary hover:bg-surface-hover"
          >
            {t('appearance.restoreDefaults')}
          </button>
        </div>

        <div className="grid gap-5 md:grid-cols-2">
          <section>
            <h3 className="system-section-title text-xs font-bold text-content mb-2">{t('appearance.desktopSidebar')}</h3>
            <NavOrderEditor
              value={prefs.order}
              userRole={role}
              cutoff={5}
              cutoffNote={t('appearance.desktopCutoff')}
              onChange={(order) => setNavPrefs(withPersonalNavChannel(navPrefsRaw, 'order', order))}
            />
          </section>
          <section>
            <h3 className="system-section-title text-xs font-bold text-content mb-2">{t('appearance.mobileTabs')}</h3>
            <NavOrderEditor
              value={prefs.mobileOrder ?? [...DEFAULT_MOBILE_ORDER]}
              userRole={role}
              cutoff={4}
              cutoffNote={t('appearance.mobileCutoff')}
              onChange={(mobileOrder) => setNavPrefs(withPersonalNavChannel(navPrefsRaw, 'mobileOrder', mobileOrder))}
            />
          </section>
        </div>

        <p className="system-note text-[11px] text-content-tertiary border-t border-line pt-3 leading-relaxed">
          {t('appearance.localOnly')} {t('appearance.defaultCount', { count: DEFAULT_NAV_ORDER.length })}
          <b>{t('appearance.noItemsDisappear')}</b>
        </p>
      </div>

      {role === 'ADMIN' && (
        <div className="system-panel bg-surface-card rounded-xl shadow-sm p-5 space-y-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h2 className="system-section-title text-sm font-bold text-content">{t('appearance.companyDefaults')}</h2>
              <p className="system-note text-xs text-content-tertiary mt-1 leading-relaxed">
                {t('appearance.companyDefaultsHint')}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setCompanyDraft(resolveNavPrefs(null))}
                className="system-action min-h-[48px] px-4 rounded-xl border border-line text-xs text-content-secondary hover:bg-surface-hover"
              >
                {t('appearance.restoreBuiltIn')}
              </button>
              <button
                type="button"
                onClick={() => void saveCompanyNavigation()}
                disabled={savingCompanyNav}
                className="system-action min-h-[48px] px-4 rounded-xl bg-blue-600 text-white text-xs font-bold hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {savingCompanyNav ? t('appearance.companyDefaultsSaving') : t('appearance.companyDefaultsSave')}
              </button>
            </div>
          </div>

          <div className="grid gap-5 md:grid-cols-2">
            <section>
              <h3 className="system-section-title text-xs font-bold text-content mb-2">{t('appearance.desktopSidebar')}</h3>
              <NavOrderEditor
                value={companyDraft.order}
                userRole="ADMIN"
                cutoff={5}
                cutoffNote={t('appearance.desktopCutoff')}
                onChange={(order) => setCompanyDraft(current => ({ ...current, order }))}
              />
            </section>
            <section>
              <h3 className="system-section-title text-xs font-bold text-content mb-2">{t('appearance.mobileTabs')}</h3>
              <NavOrderEditor
                value={companyDraft.mobileOrder ?? [...DEFAULT_MOBILE_ORDER]}
                userRole="ADMIN"
                cutoff={4}
                cutoffNote={t('appearance.mobileCutoff')}
                onChange={(mobileOrder) => setCompanyDraft(current => ({ ...current, mobileOrder }))}
              />
            </section>
          </div>
        </div>
      )}
      </div>
    </div>
  );
}
