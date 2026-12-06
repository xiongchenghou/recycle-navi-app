import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import {
  companySettingsApi,
  type ScannerConfiguration,
  type ScannerConfigurationUpdate,
} from '../../api/companySettings';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';

type ApplyState = 'applied' | 'pending' | 'legacy' | 'upgrade' | 'offline' | 'error';

function applyState(config: ScannerConfiguration): ApplyState {
  if (config.configError) return 'error';
  if (!config.agentOnline) return 'offline';
  if (!config.remoteConfigSupported) return config.version === 1 ? 'legacy' : 'upgrade';
  return config.appliedVersion === config.version ? 'applied' : 'pending';
}

/**
 * 機器名の行の見出し。心跳の表は最後に名乗った代理の 1 行だけなので、離線なら「いま繋がっている機器」ではない
 * （10-13 大王「明明在办公室却记成 MFC-J5630CDW」）。一度も心跳が無い環境（LEFT JOIN で機器名も版も null）は
 * 「最後に接続していた」とも言えないので別の文言。
 */
function agentLineKey(config: ScannerConfiguration): 'agent' | 'agentLast' | 'agentNever' {
  if (config.agentOnline) return 'agent';
  return config.scannerModel || config.agentVersion ? 'agentLast' : 'agentNever';
}

export default function ScannerConfigurationPanel() {
  const { t } = useI18n();
  const [config, setConfig] = useState<ScannerConfiguration | null>(null);
  const [draft, setDraft] = useState<ScannerConfigurationUpdate | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setLoadError(false);
    companySettingsApi
      .getScannerConfiguration()
      .then(({ data }) => {
        setConfig(data);
        setDraft({ scanDpi: data.scanDpi, printColorMode: data.printColorMode });
      })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  const changed = useMemo(
    () =>
      config !== null &&
      draft !== null &&
      (config.scanDpi !== draft.scanDpi || config.printColorMode !== draft.printColorMode),
    [config, draft],
  );

  const save = async () => {
    if (!draft || !changed) return;
    setSaving(true);
    try {
      const { data } = await companySettingsApi.saveScannerConfiguration(draft);
      setConfig(data);
      setDraft({ scanDpi: data.scanDpi, printColorMode: data.printColorMode });
      toast.success(t('companySettings.scanner.success'));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('companySettings.scanner.saveError')));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <section className="system-panel mb-6 overflow-hidden rounded-xl border border-line bg-surface-card shadow-lg" aria-busy="true">
        <div className="h-44 animate-pulse bg-surface-alt" />
      </section>
    );
  }

  if (loadError || !config || !draft) {
    return (
      <section className="system-panel mb-6 rounded-xl border border-line bg-surface-card p-5 shadow-lg">
        <h2 className="system-section-title text-sm font-semibold text-content">{t('companySettings.scanner.title')}</h2>
        <p className="mt-2 text-sm text-red-600" role="alert">{t('companySettings.scanner.loadError')}</p>
        <button type="button" className="system-button mt-4 border border-line px-4 text-content" onClick={load}>
          {t('companySettings.scanner.retry')}
        </button>
      </section>
    );
  }

  const state = applyState(config);
  const stateTone = state === 'applied' || state === 'legacy'
    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
    : state === 'error' || state === 'upgrade'
      ? 'bg-red-500/10 text-red-700 dark:text-red-300'
      : 'bg-amber-500/10 text-amber-700 dark:text-amber-300';

  return (
    <section className="system-panel mb-6 overflow-hidden rounded-xl border border-line bg-surface-card shadow-lg">
      <div className="flex flex-col gap-2 border-b border-line bg-surface-alt px-5 py-3.5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="system-section-title text-sm font-semibold text-content">{t('companySettings.scanner.title')}</h2>
          <p className="system-note mt-0.5 text-xs text-content-tertiary">{t('companySettings.scanner.subtitle')}</p>
        </div>
        <span className={`w-fit rounded-full px-2.5 py-1 text-xs font-semibold ${stateTone}`} role="status">
          {t(`companySettings.scanner.state.${state}`)}
        </span>
      </div>

      <div className="space-y-5 p-5">
        <div className="grid gap-5 md:grid-cols-2">
          <fieldset>
            <legend className="system-label mb-2 text-sm font-semibold text-content">{t('companySettings.scanner.dpi')}</legend>
            <div className="grid grid-cols-3 gap-2" role="radiogroup">
              {([200, 300, 600] as const).map((dpi) => (
                <button
                  key={dpi}
                  type="button"
                  role="radio"
                  aria-checked={draft.scanDpi === dpi}
                  className={`system-button min-h-12 border px-3 text-sm ${draft.scanDpi === dpi ? 'border-blue-600 bg-blue-600 text-white' : 'border-line bg-surface-card text-content hover:bg-surface-hover'}`}
                  onClick={() => setDraft({ ...draft, scanDpi: dpi })}
                >
                  {dpi} dpi
                </button>
              ))}
            </div>
            <p className="system-note mt-2 text-xs leading-5 text-content-tertiary">{t('companySettings.scanner.dpiHint')}</p>
          </fieldset>

          <fieldset>
            <legend className="system-label mb-2 text-sm font-semibold text-content">{t('companySettings.scanner.printColor')}</legend>
            <div className="grid grid-cols-2 gap-2" role="radiogroup">
              {(['color', 'monochrome'] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  role="radio"
                  aria-checked={draft.printColorMode === mode}
                  className={`system-button min-h-12 border px-3 text-sm ${draft.printColorMode === mode ? 'border-blue-600 bg-blue-600 text-white' : 'border-line bg-surface-card text-content hover:bg-surface-hover'}`}
                  onClick={() => setDraft({ ...draft, printColorMode: mode })}
                >
                  {t(`companySettings.scanner.color.${mode}`)}
                </button>
              ))}
            </div>
            <p className="system-note mt-2 text-xs leading-5 text-content-tertiary">{t('companySettings.scanner.colorHint')}</p>
          </fieldset>
        </div>

        <div className="rounded-lg border border-line bg-surface-alt px-4 py-3 text-sm text-content-secondary">
          {/* appliedVersion は Jackson non_null で欠けて届くので != null（!== null だと「適用 vundefined」） */}
          {agentLineKey(config) === 'agentNever'
            ? <p>{t('companySettings.scanner.agentNever')}</p>
            : <p>{t(`companySettings.scanner.${agentLineKey(config)}`)}{t('common.colon')}<span className="font-semibold text-content">{config.scannerModel || t('companySettings.scanner.unknownDevice')}</span></p>}
          <p className="mt-1 text-xs text-content-tertiary">
            {config.agentVersion ? `${t('companySettings.scanner.agentVersion')} ${config.agentVersion} · ` : ''}
            {t('companySettings.scanner.savedVersion', { version: config.version })}
            {config.appliedVersion != null ? ` · ${t('companySettings.scanner.appliedVersion', { version: config.appliedVersion })}` : ''}
          </p>
          {config.configError && <p className="mt-2 break-all text-xs font-medium text-red-600">{config.configError}</p>}
          <p className="mt-2 text-xs leading-5 text-content-tertiary">{t(`companySettings.scanner.stateHint.${state}`)}</p>
        </div>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="system-button border border-line px-4 text-content disabled:opacity-50"
            disabled={!changed || saving}
            onClick={() => setDraft({ scanDpi: config.scanDpi, printColorMode: config.printColorMode })}
          >
            {t('companySettings.cancel')}
          </button>
          <button
            type="button"
            className="system-button bg-blue-600 px-5 text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!changed || saving}
            onClick={save}
          >
            {saving ? t('companySettings.saving') : t('companySettings.scanner.save')}
          </button>
        </div>
      </div>
    </section>
  );
}
