import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  companySettingsApi,
  type IdDocumentOcrProvider,
  type IdDocumentOcrProviderConfig,
} from '../../api/companySettings';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import SelectField from '../ui/SelectField';

/**
 * 会社設定 →「身分証の読み取りエンジン」（V92）。
 *
 * 切り替えは次の写しから効き、再起動は要らない（後端が毎回設定表を読む）。
 * 鍵そのものはこの画面に来ない —— 「設定されているか」だけを出す。
 * 鍵の無いエンジンも選べる（選んだ写しは SKIPPED になる。保存も閲覧も止まらない）が、
 * 画面はそれを黙って通さず、選んだ瞬間に一言出す。
 */
const ENGINES: readonly IdDocumentOcrProvider[] = ['anthropic', 'google'];

function configured(config: IdDocumentOcrProviderConfig, engine: IdDocumentOcrProvider): boolean {
  return engine === 'anthropic' ? config.anthropicConfigured : config.googleConfigured;
}

/** ISO の時刻を「YYYY-MM-DD HH:mm」へ。ロケールに依存させない（表示だけ、業務出力ではない）。 */
function whenLabel(iso: string): string {
  return iso.replace('T', ' ').slice(0, 16);
}

export default function IdDocumentOcrProviderPanel() {
  const { t } = useI18n();
  const [config, setConfig] = useState<IdDocumentOcrProviderConfig | null>(null);
  const [draft, setDraft] = useState<IdDocumentOcrProvider | null>(null);
  /** 選ばれているモデル（V107）。空文字 = 設定ファイルの既定。 */
  const [draftModel, setDraftModel] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);

  const load = useCallback(() => {
    setLoading(true);
    setLoadError(false);
    companySettingsApi
      .getIdDocumentOcrProvider()
      .then(({ data }) => {
        setConfig(data);
        setDraft(data.provider);
        setDraftModel(data.model ?? '');
      })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, []);

  useEffect(load, [load]);

  const changed = config !== null && draft !== null
    && (draft !== config.provider || draftModel !== (config.model ?? ''));

  const save = async () => {
    if (!draft || !changed) return;
    setSaving(true);
    try {
      // model は<b>常に</b>送る（画面が出している値がそのまま効く形にする）。
      // 省略＝触らないという後端の約束は、モデル欄を出さない画面のためのもの。
      const { data } = await companySettingsApi.saveIdDocumentOcrProvider({
        provider: draft, model: draftModel,
      });
      setConfig(data);
      setDraft(data.provider);
      setDraftModel(data.model ?? '');
      toast.success(t('companySettings.ocrProvider.success'));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('companySettings.ocrProvider.saveError')));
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
        <h2 className="system-section-title text-sm font-semibold text-content">{t('companySettings.ocrProvider.title')}</h2>
        <p className="mt-2 text-sm text-red-600" role="alert">{t('companySettings.ocrProvider.loadError')}</p>
        <button type="button" className="system-button mt-4 border border-line px-4 text-content" onClick={load}>
          {t('companySettings.ocrProvider.retry')}
        </button>
      </section>
    );
  }

  const draftConfigured = configured(config, draft);

  return (
    <section className="system-panel mb-6 overflow-hidden rounded-xl border border-line bg-surface-card shadow-lg">
      <div className="flex flex-col gap-2 border-b border-line bg-surface-alt px-5 py-3.5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 flex-1">
          <h2 className="system-section-title text-sm font-semibold text-content">{t('companySettings.ocrProvider.title')}</h2>
          <p className="system-note mt-0.5 text-xs text-content-tertiary">{t('companySettings.ocrProvider.subtitle')}</p>
        </div>
        <span data-testid="current-pill" className="w-fit shrink-0 whitespace-nowrap rounded-full bg-emerald-500/10 px-2.5 py-1 text-xs sm:w-56 sm:text-center font-semibold text-emerald-700 dark:text-emerald-300" role="status">
          {t('companySettings.ocrProvider.current', { engine: t(`companySettings.ocrProvider.engine.${config.provider}`) })}
        </span>
      </div>

      <div className="space-y-5 p-5">
        <fieldset>
          <legend className="sr-only">{t('companySettings.ocrProvider.title')}</legend>
          <div className="grid gap-3 md:grid-cols-2" role="radiogroup">
            {ENGINES.map((engine) => {
              const selected = draft === engine;
              const hasKey = configured(config, engine);
              return (
                <button
                  key={engine}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  className={`system-button flex min-h-touch flex-col items-start gap-1 rounded-lg border px-4 py-3 text-left ${selected ? 'border-blue-600 bg-blue-600 text-white' : 'border-line bg-surface-card text-content hover:bg-surface-hover'}`}
                  onClick={() => setDraft(engine)}
                >
                  <span className="flex w-full items-center justify-between gap-2 text-sm font-semibold">
                    <span>{t(`companySettings.ocrProvider.engine.${engine}`)}</span>
                    {!hasKey && (
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${selected ? 'bg-white/20 text-white' : 'bg-amber-500/10 text-amber-700 dark:text-amber-300'}`}>
                        {t('companySettings.ocrProvider.notConfigured')}
                      </span>
                    )}
                  </span>
                  <span className={`text-xs leading-5 ${selected ? 'text-white/90' : 'text-content-tertiary'}`}>
                    {t(`companySettings.ocrProvider.engineHint.${engine}`)}
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>

        {/* モデルは Claude のときだけ。Google Cloud Vision は API が 1 つで選ぶものが無い。
            一覧は後端が配る（DB の CHECK ではなくアプリが持っているので、
            前端に写しを置くと必ずずれる・V107 の注記）。 */}
        {draft === 'anthropic' && config.knownModels.length > 0 && (
          <div>
            <label htmlFor="ocr-model" className="block text-sm font-semibold text-content">
              {t('companySettings.ocrProvider.model.label')}
            </label>
            <p className="system-note mt-0.5 text-xs text-content-tertiary">
              {t('companySettings.ocrProvider.model.hint')}
            </p>
            <SelectField
              id="ocr-model"
              className="system-input mt-2 min-h-touch w-full rounded-lg border border-line bg-surface-card px-3 text-sm text-content sm:max-w-sm"
              value={draftModel}
              onChange={(e) => setDraftModel(e.target.value)}
            >
              <option value="">{t('companySettings.ocrProvider.model.useDefault')}</option>
              {config.knownModels.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </SelectField>
          </div>
        )}

        {!draftConfigured && (
          <p className="rounded-lg border border-amber-300 bg-amber-500/10 px-4 py-3 text-xs leading-5 text-amber-800 dark:text-amber-200" role="note">
            {t('companySettings.ocrProvider.notConfiguredHint')}
          </p>
        )}

        <div className="rounded-lg border border-line bg-surface-alt px-4 py-3 text-xs text-content-tertiary">
          {config.updatedAt && config.updatedBy
            ? t('companySettings.ocrProvider.updatedBy', { who: config.updatedBy, when: whenLabel(config.updatedAt) })
            : t('companySettings.ocrProvider.never')}
        </div>

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="system-button border border-line px-4 text-content disabled:opacity-50"
            disabled={!changed || saving}
            onClick={() => { setDraft(config.provider); setDraftModel(config.model ?? ''); }}
          >
            {t('companySettings.cancel')}
          </button>
          <button
            type="button"
            className="system-button bg-blue-600 px-5 text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
            disabled={!changed || saving}
            onClick={save}
          >
            {saving ? t('companySettings.saving') : t('companySettings.ocrProvider.save')}
          </button>
        </div>
      </div>
    </section>
  );
}
