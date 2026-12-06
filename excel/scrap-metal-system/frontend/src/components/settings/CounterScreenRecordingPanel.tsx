import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { fetchScreenStatus, updateScreenSettings, type ScreenStatus } from '../../api/counterScreen';
import { useI18n } from '../../i18n/useI18n';
import CounterScreenPurgeButton from '../counterScreen/CounterScreenPurgeButton';
import { bytesToGbInput, formatGb, parseQuotaGb, usageTone } from '../../utils/counterScreenStatus';
import Switch from '../ui/Switch';

const TONE_BAR = { ok: 'bg-blue-600', warn: 'bg-amber-500', full: 'bg-red-600' } as const;
const TONE_BADGE = {
  RECORDING: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  FULL: 'bg-red-500/10 text-red-700 dark:text-red-300',
  DISABLED: 'bg-surface-alt text-content-secondary',
} as const;

/**
 * 会社設定 →「OCR 画面の録画」（大王 2026-10-16 草稿 v1 承認・管理者だけ）。
 * 開関はその場で効く。容量の上限は「保存」で効く。削除は二度確認。
 */
export default function CounterScreenRecordingPanel() {
  const { t } = useI18n();
  const [status, setStatus] = useState<ScreenStatus | null>(null);
  const [quota, setQuota] = useState('');
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);

  const accept = useCallback((s: ScreenStatus) => {
    setStatus(s);
    setQuota(bytesToGbInput(s.quotaBytes));
  }, []);

  const load = useCallback(() => {
    setLoadError(false);
    fetchScreenStatus().then(accept).catch(() => setLoadError(true));
  }, [accept]);
  useEffect(load, [load]);

  if (loadError) {
    return (
      <section id="counter-screen-recording" className="system-panel mb-6 rounded-xl border border-line bg-surface-card p-5 shadow-lg">
        <h2 className="system-section-title text-sm font-semibold text-content">{t('counterScreen.settings.title')}</h2>
        <p className="mt-2 text-sm text-red-600" role="alert">{t('counterScreen.settings.loadError')}</p>
        <button type="button" className="system-button mt-4 border border-line px-4 text-content" onClick={load}>
          {t('companySettings.ocrProvider.retry')}
        </button>
      </section>
    );
  }
  if (!status) {
    return <section className="system-panel mb-6 h-36 animate-pulse rounded-xl border border-line bg-surface-alt" aria-busy="true" />;
  }

  const save = async (enabled: boolean, quotaBytes: number, okKey: 'counterScreen.settings.quotaSaved' | 'counterScreen.settings.turnedOn' | 'counterScreen.settings.turnedOff') => {
    setSaving(true);
    try {
      accept(await updateScreenSettings(enabled, quotaBytes));
      toast.success(t(okKey));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('counterScreen.settings.saveError')));
    } finally {
      setSaving(false);
    }
  };

  const quotaBytes = parseQuotaGb(quota);
  const quotaChanged = quotaBytes !== null && quotaBytes !== status.quotaBytes;
  const tone = usageTone(status);
  const percent = Math.min(100, status.percent);

  return (
    <section id="counter-screen-recording" data-testid="counter-screen-recording-panel"
      className="system-panel mb-6 overflow-hidden rounded-xl border border-line bg-surface-card shadow-lg">
      <div className="flex flex-col gap-2 border-b border-line bg-surface-alt px-5 py-3.5 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="system-section-title text-sm font-semibold text-content">{t('counterScreen.settings.title')}</h2>
          <p className="system-note mt-0.5 text-xs text-content-tertiary">
            {t('counterScreen.settings.subtitle', { hours: status.retentionHours })}
          </p>
        </div>
        <span data-testid="counter-screen-state" role="status"
          className={`w-fit rounded-full px-2.5 py-1 text-xs font-semibold ${TONE_BADGE[status.state]}`}>
          {t(`counterScreen.state.${status.state}`)}
        </span>
      </div>

      <div className="space-y-5 p-5">
        <label htmlFor="counter-screen-enabled" className="flex min-h-touch items-center justify-between gap-4">
          <span>
            <span className="block text-sm font-semibold text-content">{t('counterScreen.settings.enabled')}</span>
            <span className="system-note block text-xs text-content-tertiary">{t('counterScreen.settings.enabledHint')}</span>
          </span>
          <Switch id="counter-screen-enabled" testId="counter-screen-enabled" ariaLabel={t('counterScreen.settings.enabled')}
            checked={status.enabled} disabled={saving}
            onChange={(on) => { void save(on, status.quotaBytes,
              on ? 'counterScreen.settings.turnedOn' : 'counterScreen.settings.turnedOff'); }} />
        </label>

        <div>
          <div className="flex items-baseline justify-between text-sm">
            <span className="font-semibold text-content">{t('counterScreen.settings.usage')}</span>
            <span data-testid="counter-screen-usage" className="tabular-nums text-content-secondary">
              {formatGb(status.usedBytes)} / {formatGb(status.quotaBytes)}（{status.percent}%）
            </span>
          </div>
          <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-surface-alt">
            <div className={`h-full ${TONE_BAR[tone]}`} style={{ width: `${percent}%` }} />
          </div>
          {tone !== 'ok' && status.enabled && (
            <p className={`mt-2 text-xs ${tone === 'full' ? 'text-red-600' : 'text-amber-700 dark:text-amber-300'}`} role="note">
              {t(tone === 'full' ? 'counterScreen.banner.full' : 'counterScreen.banner.warn', { percent: status.percent })}
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <label className="block">
            <span className="block text-sm font-semibold text-content">{t('counterScreen.settings.quota')}</span>
            <span className="mt-2 flex items-center gap-2">
              <input type="number" inputMode="decimal" min={0.1} max={100} step={0.5}
                data-testid="counter-screen-quota"
                className="system-input min-h-touch w-28 rounded-lg border border-line bg-surface-card px-3 text-right text-sm text-content"
                value={quota} onChange={(e) => setQuota(e.target.value)} />
              <span className="text-sm text-content-secondary">GB</span>
            </span>
          </label>
          <button type="button" data-testid="counter-screen-quota-save"
            className="system-button bg-blue-600 px-5 text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!quotaChanged || saving}
            onClick={() => { if (quotaBytes !== null) void save(status.enabled, quotaBytes, 'counterScreen.settings.quotaSaved'); }}>
            {saving ? t('companySettings.saving') : t('counterScreen.settings.save')}
          </button>
          {quotaBytes === null && (
            <span data-no-jump="tail" className="text-xs text-red-600" role="alert">{t('counterScreen.settings.quotaInvalid')}</span>
          )}
        </div>

        <div className="flex flex-col gap-2 rounded-lg border border-line bg-surface-alt px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <span className="text-xs text-content-tertiary">
            {status.lastPurgedAt
              ? t('counterScreen.settings.lastPurged', {
                when: status.lastPurgedAt.replace('T', ' ').slice(0, 16),
                who: status.lastPurgedBy ?? '',
                size: formatGb(status.lastPurgedBytes ?? 0),
              })
              : t('counterScreen.settings.neverPurged')}
          </span>
          <CounterScreenPurgeButton onDone={accept}
            className="system-button border border-red-300 px-4 text-red-700 hover:bg-red-50 dark:text-red-300 dark:hover:bg-red-500/10" />
        </div>
      </div>
    </section>
  );
}
