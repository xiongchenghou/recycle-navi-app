import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { counterFaceApi, type CounterFaceSearchSettings } from '../../api/counterFace';
import { useI18n } from '../../i18n/useI18n';
import { FACE_LOOKUP_ALIGN_CHOICES, faceCameraChoice, faceLookupAlignChoice, faceSearchSwitch } from '../../utils/counterFaceSearchView';
import { FACE_CAMERA_SETTINGS } from '../../utils/counterFaceScan';
import Switch from '../ui/Switch';

/**
 * 「顔で探す」（大王 2026-11-23）の設定。管理者だけ。
 * 🔴 告示（「証明書の写真も照合に使う」を足した版）を貼ったと記録するまで開けられない（後端の 400 と同じ線）。
 * 受付ごとにこっそり撮って比べる照合（V216）の開関は 11-23 に画面から外した（iPad はもう受付中に撮らない）。
 */
export default function CounterFaceLookupPanel() {
  const { t } = useI18n();
  const [v, setV] = useState<CounterFaceSearchSettings | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const load = useCallback(() => {
    setLoadError(false);
    counterFaceApi.searchSettings().then(({ data }) => setV(data)).catch(() => setLoadError(true));
  }, []);
  useEffect(load, [load]);

  if (loadError) {
    return (
      <section className="system-panel mb-6 rounded-xl border border-line bg-surface-card p-5 shadow-lg">
        <h2 className="system-section-title text-sm font-semibold text-content">{t('faceSearch.settings.title')}</h2>
        <p className="mt-2 text-sm text-red-600" role="alert">{t('faceCheck.settings.loadError')}</p>
        <button type="button" className="system-button mt-4 border border-line px-4 text-content" onClick={load}>{t('companySettings.ocrProvider.retry')}</button>
      </section>
    );
  }
  if (!v) return <section className="system-panel mb-6 h-56 animate-pulse rounded-xl border border-line bg-surface-alt" aria-busy="true" />;

  const save = async (enabled: boolean, noticePosted: boolean, seconds?: number, cameraSide?: string) => {
    setSaving(true);
    try { setV((await counterFaceApi.updateSearchSettings(enabled, noticePosted, seconds, cameraSide)).data); toast.success(t('faceCheck.settings.saved')); }
    catch (e) { toast.error(getApiErrorMessage(e, t('faceCheck.settings.saveError'))); }
    finally { setSaving(false); }
  };
  const noticed = v.searchNoticePostedAt != null;
  const sw = faceSearchSwitch(v);
  const seconds = faceLookupAlignChoice(v.lookupAlignSeconds);
  const camera = faceCameraChoice(v.lookupCameraSide);
  return (
    <section data-testid="counter-face-search-panel" className="system-panel mb-6 overflow-hidden rounded-xl border border-line bg-surface-card shadow-lg">
      <div className="border-b border-line bg-surface-alt px-5 py-3.5">
        <h2 className="system-section-title text-sm font-semibold text-content">{t('faceSearch.settings.title')}</h2>
        <p className="system-note mt-0.5 text-xs text-content-tertiary">{t('faceSearch.settings.subtitle')}</p>
      </div>
      <div className="space-y-4 p-5">
        <label htmlFor="counter-face-search-notice" className="flex min-h-touch items-center gap-3">
          <input id="counter-face-search-notice" type="checkbox" className="h-4 w-4" data-testid="counter-face-search-notice" checked={noticed}
            disabled={saving || v.searchEnabled} onChange={(e) => void save(false, e.target.checked)} />
          <span>
            <span className="block text-sm font-semibold text-content">{t('faceSearch.settings.notice')}</span>
            <span className="system-note block text-xs text-content-tertiary">
              {noticed ? t('faceCheck.settings.noticeAt', { at: (v.searchNoticePostedAt ?? '').slice(0, 16).replace('T', ' ') }) : t('faceSearch.settings.noticeHint')}
            </span>
          </span>
        </label>
        <label htmlFor="counter-face-search-enabled" className="flex min-h-touch items-center justify-between gap-4">
          <span>
            <span className="block text-sm font-semibold text-content">{t('faceSearch.settings.enabled')}</span>
            <span className="system-note block text-xs text-content-tertiary">{sw.reason === 'needNotice' ? t('faceSearch.settings.needNotice') : t('faceSearch.settings.enabledHint')}</span>
          </span>
          <Switch id="counter-face-search-enabled" testId="counter-face-search-enabled" ariaLabel={t('faceSearch.settings.enabled')}
            checked={v.searchEnabled} disabled={saving || !sw.switchable} onChange={(on) => void save(on, noticed)} />
        </label>
        {/* 顔が枠に合わないまま、この秒数たったら止める（照合しない）。一押しで保存 */}
        <div className="flex min-h-touch flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line pt-4">
          <span>
            <span className="block text-sm font-semibold text-content">{t('faceSearch.settings.seconds')}</span>
            <span className="system-note block text-xs text-content-tertiary">{t('faceSearch.settings.secondsHint')}</span>
          </span>
          <div role="radiogroup" aria-label={t('faceSearch.settings.seconds')} data-testid="counter-face-search-seconds"
            className="inline-flex shrink-0 overflow-hidden rounded-md border border-line bg-surface-card">
            {FACE_LOOKUP_ALIGN_CHOICES.map(n => (
              <button key={n} type="button" role="radio" aria-checked={seconds === n} disabled={saving} data-seconds={n}
                onClick={() => { if (seconds !== n) void save(v.searchEnabled, noticed, n); }}
                className={`h-9 border-r border-line px-3 text-sm font-semibold tabular-nums last:border-r-0 max-md:min-h-touch disabled:cursor-not-allowed
                  ${seconds === n ? 'bg-[#0071e3] text-white' : 'text-content-secondary hover:bg-surface-hover disabled:opacity-50'}`}>
                {t('faceSearch.settings.secondsUnit', { n })}
              </button>
            ))}
          </div>
        </div>
        {/* 受付 iPad の前面カメラの縁。iPad の読み取りの枠をその側へ寄せる（大王 2026-11-24）。一押しで保存 */}
        <div className="flex min-h-touch flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-line pt-4">
          <span>
            <span className="block text-sm font-semibold text-content">{t('faceSearch.settings.camera')}</span>
            <span className="system-note block text-xs text-content-tertiary">{t('faceSearch.settings.cameraHint')}</span>
          </span>
          <div role="radiogroup" aria-label={t('faceSearch.settings.camera')} data-testid="counter-face-search-camera"
            className="inline-flex shrink-0 overflow-hidden rounded-md border border-line bg-surface-card">
            {FACE_CAMERA_SETTINGS.map(side => (
              <button key={side} type="button" role="radio" aria-checked={camera === side} disabled={saving} data-camera-side={side}
                onClick={() => { if (camera !== side) void save(v.searchEnabled, noticed, undefined, side); }}
                className={`h-9 min-w-[3rem] border-r border-line px-3 text-sm font-semibold last:border-r-0 max-md:min-h-touch disabled:cursor-not-allowed
                  ${camera === side ? 'bg-[#0071e3] text-white' : 'text-content-secondary hover:bg-surface-hover disabled:opacity-50'}`}>
                {t(`faceSearch.settings.camera.${side}`)}
              </button>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
