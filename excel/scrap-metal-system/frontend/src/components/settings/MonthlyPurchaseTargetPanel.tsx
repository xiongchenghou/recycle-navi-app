import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { companySettingsApi, type MonthlyPurchaseTarget } from '../../api/companySettings';
import { getApiErrorMessage } from '../../api/client';
import { useI18n } from '../../i18n/useI18n';
import ReservedSlot from '../ui/ReservedSlot';
import {
  currentMonth,
  formatTargetInput,
  parseTargetInput,
  shiftMonth,
} from '../../utils/monthlyPurchaseTarget';

/**
 * 会社設定 →「月の仕入目標」（V174・大王 2026-10-22 Q1）。
 * 保存中は月送りを止める（保存の応答は送る前の月のもの）。
 * 日報メールの「今月」の進み % と「予定より先行／遅れ」はこの値から出す。
 * 空欄で保存すると目標を消す（日報は「目標 未設定」で先月同日比だけを出す）。
 */
function whenLabel(iso: string): string {
  return iso.replace('T', ' ').slice(0, 16);
}

export default function MonthlyPurchaseTargetPanel() {
  const { t } = useI18n();
  const [month, setMonth] = useState(currentMonth);
  const [saved, setSaved] = useState<MonthlyPurchaseTarget | null>(null);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  // 月を送った後に前の月の応答が遅れて届くと、別の月の目標を今の月の欄へ入れてしまう。最後に出した読み込みだけを採る
  const loadSeq = useRef(0);

  const load = useCallback((m: string) => {
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError(false);
    companySettingsApi
      .getMonthlyTarget(m)
      .then(({ data }) => {
        if (seq !== loadSeq.current) return;
        setSaved(data);
        setDraft(formatTargetInput(data.purchaseAmount));
      })
      .catch(() => { if (seq === loadSeq.current) setLoadError(true); })
      .finally(() => { if (seq === loadSeq.current) setLoading(false); });
  }, []);

  useEffect(() => load(month), [load, month]);

  const parsed = parseTargetInput(draft);
  const savedAmount = saved?.purchaseAmount ?? null;
  const changed = parsed.kind === 'empty' ? savedAmount != null
    : parsed.kind === 'amount' ? parsed.value !== savedAmount : true;
  const canSave = !loading && !saving && !loadError && parsed.kind !== 'invalid' && changed;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      const { data } = await companySettingsApi.saveMonthlyTarget({
        month, purchaseAmount: parsed.kind === 'amount' ? parsed.value : null,
      });
      setSaved(data);
      setDraft(formatTargetInput(data.purchaseAmount));
      toast.success(t('companySettings.monthlyTarget.success'));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('companySettings.monthlyTarget.saveError')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="system-panel mb-6 overflow-hidden rounded-xl border border-line bg-surface-card shadow-lg"
      data-testid="monthly-purchase-target-panel">
      <div className="border-b border-line bg-surface-alt px-5 py-3.5">
        <h2 className="system-section-title text-sm font-semibold text-content">{t('companySettings.monthlyTarget.title')}</h2>
        <p className="system-note mt-0.5 text-xs text-content-tertiary">{t('companySettings.monthlyTarget.subtitle')}</p>
      </div>

      <div className="space-y-4 p-5">
        <div className="flex items-center gap-2">
          <button type="button" className="system-button min-h-touch border border-line px-3 text-content"
            aria-label={t('companySettings.monthlyTarget.prev')} disabled={saving} onClick={() => setMonth((m) => shiftMonth(m, -1))}>
            ‹
          </button>
          <span className="min-w-[7rem] text-center text-sm font-semibold text-content" aria-live="polite">
            {t('companySettings.monthlyTarget.month', { year: month.slice(0, 4), month: String(Number(month.slice(5))) })}
          </span>
          <button type="button" className="system-button min-h-touch border border-line px-3 text-content"
            aria-label={t('companySettings.monthlyTarget.next')} disabled={saving} onClick={() => setMonth((m) => shiftMonth(m, 1))}>
            ›
          </button>
        </div>

        {loadError ? (
          <div>
            <p className="text-sm text-red-600" role="alert">{t('companySettings.monthlyTarget.loadError')}</p>
            <button type="button" className="system-button mt-3 border border-line px-4 text-content" onClick={() => load(month)}>
              {t('companySettings.ocrProvider.retry')}
            </button>
          </div>
        ) : (
          <>
            <div>
              <label htmlFor="monthly-purchase-target" className="block text-sm font-semibold text-content">
                {t('companySettings.monthlyTarget.label')}
              </label>
              <div className="mt-2 flex items-center gap-2 sm:max-w-sm">
                <span className="text-sm text-content-secondary">¥</span>
                <input id="monthly-purchase-target" inputMode="numeric" autoComplete="off"
                  className="system-input min-h-touch w-full rounded-lg border border-line bg-surface-card px-3 text-right text-sm tabular-nums text-content"
                  value={draft} disabled={loading}
                  placeholder={t('companySettings.monthlyTarget.placeholder')}
                  aria-invalid={parsed.kind === 'invalid'}
                  onChange={(e) => setDraft(e.target.value)}
                  onBlur={() => { if (parsed.kind === 'amount') setDraft(formatTargetInput(parsed.value)); }}
                  onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) void save(); }} />
              </div>
              <ReservedSlot heightClass="h-5" className="mt-1">
                {parsed.kind === 'invalid' && (
                  <p className="text-xs text-red-600" role="alert" data-no-jump="reserved">{t('companySettings.monthlyTarget.invalid')}</p>
                )}
              </ReservedSlot>
              <p className="system-note mt-1 text-xs text-content-tertiary">{t('companySettings.monthlyTarget.hint')}</p>
            </div>

            <div className="rounded-lg border border-line bg-surface-alt px-4 py-3 text-xs text-content-tertiary">
              {saved?.updatedAt && saved.updatedBy
                ? t('companySettings.monthlyTarget.updatedBy', { who: saved.updatedBy, when: whenLabel(saved.updatedAt) })
                : t('companySettings.monthlyTarget.never')}
            </div>

            <div className="flex justify-end">
              <button type="button"
                className="system-button bg-blue-600 px-5 text-white hover:bg-blue-700 disabled:cursor-not-allowed disabled:opacity-50"
                disabled={!canSave} onClick={save}>
                {saving ? t('companySettings.saving') : t('companySettings.monthlyTarget.save')}
              </button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
