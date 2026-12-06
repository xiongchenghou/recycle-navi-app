import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { getPcTraceSettingsFull, putPcTraceSettings, type PcTraceSettingsFull } from '../../api/pcTrace';
import { useI18n } from '../../i18n/useI18n';

/** 'T' 区切りの時刻を「YYYY-MM-DD HH:mm」へ。空なら null */
function formatUpdatedAt(v?: string | null): string | null {
  return v ? v.replace('T', ' ').slice(0, 16) : null;
}

/**
 * 会社設定 →「開単の操作記録」（管理者だけ）。
 * 開関は押した瞬間に PUT。失敗したら Sonner で知らせ、表示は元の値のまま（画面の状態は応答でしか動かさない）。
 * 保存日数は表示のみ（変更は今期やらない）。
 */
export default function PcTracePanel() {
  const { t } = useI18n();
  const [settings, setSettings] = useState<PcTraceSettingsFull | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setLoadError(false);
    getPcTraceSettingsFull().then(setSettings).catch(() => setLoadError(true));
  }, []);
  useEffect(load, [load]);

  if (loadError) {
    return (
      <section id="pc-trace" className="system-panel mb-6 rounded-xl border border-line bg-surface-card p-5 shadow-lg">
        <h2 className="system-section-title text-sm font-semibold text-content">{t('pcTrace.settings.title')}</h2>
        <p className="mt-2 text-sm text-red-600" role="alert">{t('pcTrace.settings.loadError')}</p>
        <button type="button" className="system-button mt-4 border border-line px-4 text-content" onClick={load}>
          {t('companySettings.ocrProvider.retry')}
        </button>
      </section>
    );
  }
  if (!settings) {
    return <section className="system-panel mb-6 h-28 animate-pulse rounded-xl border border-line bg-surface-alt" aria-busy="true" />;
  }

  const toggle = async (enabled: boolean) => {
    setSaving(true);
    try {
      setSettings(await putPcTraceSettings({ enabled, retentionDays: settings.retentionDays }));
      toast.success(t(enabled ? 'pcTrace.settings.turnedOn' : 'pcTrace.settings.turnedOff'));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('pcTrace.settings.saveError')));
    } finally {
      setSaving(false);
    }
  };

  const updatedAt = formatUpdatedAt(settings.updatedAt);

  return (
    <section id="pc-trace" data-testid="pc-trace-panel"
      className="system-panel mb-6 overflow-hidden rounded-xl border border-line bg-surface-card shadow-lg">
      <div className="border-b border-line bg-surface-alt px-5 py-3.5">
        <h2 className="system-section-title text-sm font-semibold text-content">{t('pcTrace.settings.title')}</h2>
        <p className="system-note mt-0.5 text-xs text-content-tertiary">
          {t('pcTrace.settings.subtitle', { days: settings.retentionDays })}
        </p>
      </div>

      <div className="space-y-4 p-5">
        <label className="flex min-h-touch items-center justify-between gap-4">
          <span>
            <span className="block text-sm font-semibold text-content">{t('pcTrace.settings.enabled')}</span>
            <span className="system-note block text-xs text-content-tertiary">{t('pcTrace.settings.enabledHint')}</span>
          </span>
          <input type="checkbox" role="switch" data-testid="pc-trace-enabled" aria-label={t('pcTrace.settings.enabled')}
            className="h-6 w-6 accent-blue-600" checked={settings.enabled} disabled={saving}
            onChange={(e) => { void toggle(e.target.checked); }} />
        </label>

        <div className="flex items-baseline justify-between text-sm">
          <span className="font-semibold text-content">{t('pcTrace.settings.retention')}</span>
          <span data-testid="pc-trace-retention" className="tabular-nums text-content-secondary">
            {t('pcTrace.settings.retentionValue', { days: settings.retentionDays })}
          </span>
        </div>

        <p data-testid="pc-trace-updated" className="text-xs text-content-tertiary">
          {updatedAt
            ? t('pcTrace.settings.updated', { when: updatedAt, who: settings.updatedBy ?? '' })
            : t('pcTrace.settings.neverUpdated')}
        </p>
      </div>
    </section>
  );
}
