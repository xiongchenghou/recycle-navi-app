import DeviceGate from './components/DeviceGate';
import Disclaimer from './components/Disclaimer';
import LanguageToggle from './components/LanguageToggle';
import LockdownOverlay from './components/LockdownOverlay';
import { useI18n } from './i18n/useI18n';
import SearchView from './views/SearchView';

/**
 * 会社しらべ（kaisha.recycle-navi.co.jp）。
 * 便1 = 端末の門 + しらべる（1 行 = 即答）。ひかえ・一括・つかいかた は便2・便3。
 */
export default function App() {
  const { t } = useI18n();
  return (
    <div className="min-h-full flex flex-col bg-surface text-content">
      <header className="border-b border-line bg-surface-card">
        <div className="mx-auto w-full max-w-3xl px-4 py-3 flex items-center gap-3">
          <span aria-hidden className="inline-block w-6 h-6 rounded-md bg-accent relative">
            <span className="absolute inset-x-[5px] top-[6px] bottom-[5px] border-2 border-b-0 border-accent-ink rounded-t-[3px]" />
          </span>
          <div className="min-w-0">
            <h1 className="text-lg font-bold leading-tight">{t('app.name')}</h1>
            <p className="text-xs text-content-muted leading-tight">{t('app.tagline')}</p>
          </div>
          <div className="ml-auto">
            <LanguageToggle />
          </div>
        </div>
      </header>
      <main className="flex-1">
        <DeviceGate>
          <SearchView />
        </DeviceGate>
      </main>
      <Disclaimer />
      <LockdownOverlay />
    </div>
  );
}
