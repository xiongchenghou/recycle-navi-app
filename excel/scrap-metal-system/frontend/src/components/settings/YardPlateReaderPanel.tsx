import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { companySettingsApi, type YardPlateReaderConfig } from '../../api/companySettings';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import { plateReaderCards, plateReaderKey } from '../../utils/yardPlateReader';

/**
 * 会社設定 →「来場カメラのナンバー読み取り」（V234・大王 2026-12-05 問答卡「照这版做」・草稿 7oMCeDcSJMmB2N2FRRW7r4）。
 *
 * 「看车牌」・F8 で使うモデルを選ぶ。切り替えは次の読み取りから効き、再起動は要らない
 * （後端の RoutingYardPlateReader が読むたびに設定表を引き直す）。
 * Google Cloud Vision は読める数が Sonnet の半分ほどなので、追いつくまで「試験中」の灰色の札で押せない。
 * 形は身分証の読み取りエンジンの欄と同じ。
 */
function whenLabel(iso: string): string {
  return iso.replace('T', ' ').slice(0, 16);
}

export default function YardPlateReaderPanel() {
  const { t } = useI18n();
  const [config, setConfig] = useState<YardPlateReaderConfig | null>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setLoadError(false);
    companySettingsApi
      .getYardPlateReader()
      .then(({ data }) => {
        setConfig(data);
        setDraft(data.effectiveModel);
      })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  const changed = config !== null && draft !== null && draft !== config.effectiveModel;

  const save = async () => {
    if (!draft || !changed) return;
    setSaving(true);
    try {
      const { data } = await companySettingsApi.saveYardPlateReader({ model: draft });
      setConfig(data);
      setDraft(data.effectiveModel);
      toast.success(t('companySettings.plateReader.success'));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('companySettings.plateReader.saveError')));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <section className="system-panel mb-6 overflow-hidden rounded-xl border border-line bg-surface-card shadow-lg" aria-busy="true">
        <div className="h-36 animate-pulse bg-surface-alt" />
      </section>
    );
  }

  if (loadError || !config || !draft) {
    return (
      <section className="system-panel mb-6 rounded-xl border border-line bg-surface-card p-5 shadow-lg">
        <h2 className="system-section-title text-sm font-semibold text-content">{t('companySettings.plateReader.title')}</h2>
        <p className="mt-2 text-sm text-red-600" role="alert">{t('companySettings.plateReader.loadError')}</p>
        <button type="button" className="system-button mt-4 border border-line px-4 text-content" onClick={load}>
          {t('companySettings.plateReader.retry')}
        </button>
      </section>
    );
  }

  const cards = plateReaderCards(config.choices);

  return (
    <section className="system-panel mb-6 overflow-hidden rounded-xl border border-line bg-surface-card shadow-lg">
      <div className="flex flex-col gap-2 border-b border-line bg-surface-alt px-5 py-3.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <h2 className="system-section-title text-sm font-semibold text-content">{t('companySettings.plateReader.title')}</h2>
          <p className="system-note mt-0.5 text-xs text-content-tertiary">{t('companySettings.plateReader.subtitle')}</p>
        </div>
        <span data-testid="current-pill" className="w-fit shrink-0 whitespace-nowrap rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs sm:w-44 sm:text-center font-semibold text-emerald-700 dark:text-emerald-300" role="status">
          {t('companySettings.plateReader.current', { model: t(`companySettings.plateReader.model.${plateReaderKey(config.effectiveModel)}`) })}
        </span>
      </div>

      <div className="space-y-5 p-5">
        <fieldset>
          <legend className="sr-only">{t('companySettings.plateReader.title')}</legend>
          <div className="grid gap-3 md:grid-cols-3" role="radiogroup">
            {cards.map((card) => {
              const selected = !card.trial && draft === card.id;
              return (
                <button
                  key={card.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  disabled={card.trial}
                  data-testid={`plate-reader-${card.key}`}
                  className={`system-button flex min-h-touch flex-col items-start gap-1 rounded-lg border px-4 py-3 text-left disabled:cursor-not-allowed disabled:opacity-55 ${selected ? 'border-blue-600 bg-blue-600 text-white' : 'border-line bg-surface-card text-content hover:bg-surface-hover'}`}
                  onClick={() => { if (!card.trial) setDraft(card.id); }}
                >
                  <span className="flex w-full items-center justify-between gap-2 text-sm font-semibold">
                    <span>{t(`companySettings.plateReader.model.${card.key}`)}</span>
                    {card.trial && (
                      <span data-no-jump="initial" className="whitespace-nowrap rounded-full bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                        {t('companySettings.plateReader.trial')}
                      </span>
                    )}
                  </span>
                  <span className={`text-xs leading-5 ${selected ? 'text-white/90' : 'text-content-tertiary'}`}>
                    {t(`companySettings.plateReader.hint.${card.key}`)}
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* 鍵の有無も試験中の札も読み込み時に決まり、表示中に出入りしない（111: initial） */}
        {!config.configured && (
          <p data-no-jump="initial" className="rounded-lg border border-amber-300 bg-amber-500/10 px-4 py-3 text-xs leading-5 text-amber-800 dark:text-amber-200" role="note">
            {t('companySettings.plateReader.notConfiguredHint')}
          </p>
        )}

        <div className="rounded-lg border border-line bg-surface-alt px-4 py-3 text-xs text-content-tertiary">
          {config.updatedAt && config.updatedBy
            ? t('companySettings.plateReader.updatedBy', { who: config.updatedBy, when: whenLabel(config.updatedAt) })
            : t('companySettings.plateReader.never')}
        </div>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="system-button border border-line px-4 text-content disabled:opacity-50"
            disabled={!changed || saving}
            onClick={() => setDraft(config.effectiveModel)}
          >
            {t('companySettings.cancel')}
          </button>
          <button
            type="button"
            className="system-button bg-blue-600 px-5 text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!changed || saving}
            onClick={save}
          >
            {saving ? t('companySettings.saving') : t('companySettings.plateReader.save')}
          </button>
        </div>
      </div>
    </section>
  );
}
