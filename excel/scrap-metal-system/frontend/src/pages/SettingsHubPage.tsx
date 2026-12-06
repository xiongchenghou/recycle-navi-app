import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import PageHeader from '../components/PageHeader';
import { NAV_ICONS as icons } from '../components/nav/navIcons';
import { useAuthStore } from '../stores/useAuthStore';
import { useI18n } from '../i18n/useI18n';
import { visibleEntries } from '../navConfig';
import { settingsHubSections } from '../utils/navMenu';
import CounterSettingsHubSection from '../components/settings/CounterSettingsHubSection';

/**
 * 設定のまとめ頁（大王 2026-10-26・D 草稿 v2）。縦サイドバーから設定の 11 項目を外し、ここへ札で並べる。
 *
 * <p>頁そのものにロールの門は無い（誰でも開ける）。中の札は {@link visibleEntries} と同じ門で絞る
 * ＝操作員には「個人」と「システム」だけが出る。各頁の門（RequireRole・後端 @RequireRole）は元のまま。</p>
 */
export default function SettingsHubPage() {
  const { t } = useI18n();
  const role = useAuthStore(s => s.role);
  const visible = useMemo(() => visibleEntries(role), [role]);
  const sections = useMemo(() => settingsHubSections(visible), [visible]);

  return (
    <div className="system-page" data-system-page="SettingsHubPage">
      <PageHeader title={t('settingsHub.title')} icon={icons.settings} />
      <div className="px-4 pb-8 md:px-6 [@media(min-width:768px)_and_(pointer:fine)]:pb-6 max-w-[1600px] space-y-6">
        {sections.map(sec => (
          <section key={sec.section} data-settings-section={sec.section}>
            <h2 className="system-section-title text-sm font-bold text-content mb-2">{t(sec.titleKey)}</h2>
            <div className="grid gap-3 grid-cols-1 sm:grid-cols-2 lg:grid-cols-4">
              {sec.items.map(({ entry, descKey }) => (
                <Link
                  key={entry.to}
                  to={entry.to}
                  data-settings-card={entry.to}
                  className="system-panel group flex items-start gap-3 rounded-xl border border-line bg-surface-card p-4 shadow-sm transition-colors hover:border-blue-500/60 hover:bg-surface-hover max-md:min-h-touch"
                >
                  <span className="shrink-0 inline-flex h-9 w-9 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400">
                    {icons[entry.iconKey]}
                  </span>
                  <span className="min-w-0">
                    <span className="block text-sm font-semibold text-content">{t(entry.labelKey)}</span>
                    <span className="block text-xs text-content-tertiary mt-0.5">{t(descKey)}</span>
                  </span>
                </Link>
              ))}
            </div>
          </section>
        ))}
        {/* OCR 受付の 6 格（/evolve v1 E1）。中の格は行き先の頁と同じ門で絞る */}
        <CounterSettingsHubSection visibleRoutes={visible} />
      </div>
    </div>
  );
}
