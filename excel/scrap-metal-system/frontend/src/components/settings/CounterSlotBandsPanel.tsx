import { useCallback, useEffect, useMemo, useState } from 'react';
import { getApiErrorMessage } from '../../api/client';
import { fetchSlotSettings, saveSlotSettings, type SlotSettings } from '../../api/counterSlotSettings';
import { useI18n } from '../../i18n/useI18n';
import { formatYen } from '../../utils/money';
import {
  addBand, digitsOnly, draftOf, hasErrors, hundredSplit, isDirty, MAX_SLOT_BANDS, MAX_SLOT_YEN_DIGITS, rangeEnd,
  removeBand, rowErrors, toSettings, type BandDraft, type BandError, type SlotDraft,
} from '../../utils/counterSlotBands';

type Status = { kind: 'saved'; count: number } | { kind: 'error'; message: string } | null;
type Field = keyof BandDraft;

/**
 * 会社設定 →「OCR・受付」→ 明細待ちスロットの金額の段（大王 2026-11-01 問答卡「照这版做」・D 草稿 v1 MiowF8St1Up4MLyw9juCcp）。
 * ルートが管理者だけ（/settings/company）・API も ADMIN。判断は utils/counterSlotBands.ts。
 * 🔴 裁定 111: 誤り・保存の結果は行の中／保存の左の決まった枠で差し替えるだけ。行の高さも下の物も動かさない。
 */
export default function CounterSlotBandsPanel() {
  const { t } = useI18n();
  const [loaded, setLoaded] = useState<SlotSettings | null>(null);
  const [draft, setDraft] = useState<SlotDraft | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<Status>(null);
  const [newIndex, setNewIndex] = useState(-1);

  const load = useCallback(() => {
    setLoadError(false);
    fetchSlotSettings()
      .then(s => { setLoaded(s); setDraft(draftOf(s)); })
      .catch(() => setLoadError(true));
  }, []);
  useEffect(load, [load]);

  const errs = useMemo(() => (draft ? rowErrors(draft.bands) : []), [draft]);

  if (loadError) {
    return (
      <section className="system-panel mb-6 rounded-xl border border-line bg-surface-card p-5 shadow-lg">
        <h2 className="system-section-title text-sm font-semibold text-content">{t('counterSlotBands.title')}</h2>
        <p className="mt-2 text-sm text-red-600" role="alert">{t('counterSlotBands.loadError')}</p>
        <button type="button" className="system-button mt-4 border border-line px-4 text-content" onClick={load}>
          {t('counterVoiceCues.retry')}
        </button>
      </section>
    );
  }
  if (!loaded || !draft) {
    return <section className="system-panel mb-6 h-64 animate-pulse rounded-xl border border-line bg-surface-alt" aria-busy="true" />;
  }

  const invalid = hasErrors(errs);
  const dirty = isDirty(draft, loaded);
  const edit = (next: SlotDraft) => { setDraft(next); setStatus(null); };
  const setField = (i: number, field: Field, raw: string) => {
    const value = digitsOnly(raw, field === 'fromYen' ? MAX_SLOT_YEN_DIGITS : 3);
    edit({ ...draft, bands: draft.bands.map((b, j) => (j === i ? { ...b, [field]: value } : b)) });
  };

  const save = async () => {
    if (saving || invalid || !dirty) return;
    setSaving(true);
    try {
      const s = await saveSlotSettings(toSettings(draft, loaded));
      setLoaded(s);
      setDraft(draftOf(s));
      setNewIndex(-1);
      setStatus({ kind: 'saved', count: s.bands.length });
    } catch (error) {
      setStatus({ kind: 'error', message: getApiErrorMessage(error, t('counterSlotBands.saveErrorFallback')) });
    } finally {
      setSaving(false);
    }
  };

  const errText = (e: BandError) => {
    switch (e.code) {
      case 'fromNotAbove': return t('counterSlotBands.err.fromNotAbove', { yen: formatYen(e.value ?? 0) });
      case 'sumOver': return t('counterSlotBands.err.sumOver', { sum: e.value ?? 0 });
      default: return t(`counterSlotBands.err.${e.code}`);
    }
  };
  const statusView: { cls: string; text: string } =
    status?.kind === 'saved' && !dirty ? { cls: 'bg-[#eaf7ee] text-[#1a7f37] dark:bg-[#10301a] dark:text-[#30d158]', text: t('counterSlotBands.status.saved', { count: status.count }) }
      : status?.kind === 'error' ? { cls: 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300', text: t('counterSlotBands.status.error', { message: status.message }) }
        : invalid ? { cls: 'bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-300', text: t('counterSlotBands.status.invalid') }
          : dirty ? { cls: 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300', text: t('counterSlotBands.status.dirty') }
            : { cls: '', text: '' };

  const box = 'flex h-[38px] items-center rounded-lg border bg-surface-card px-2';
  const bad = 'border-red-600 ring-2 ring-red-600/25';
  const inputCls = 'w-full min-w-0 border-0 bg-transparent text-right text-[15px] tabular-nums text-content outline-none';
  const mLabel = 'mb-0.5 block text-[11px] text-content-tertiary md:hidden';

  return (
    <section id="ocr-slot-bands" data-testid="slot-bands-panel"
      className="system-panel mb-6 overflow-hidden rounded-xl border border-line bg-surface-card shadow-lg">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface-alt px-5 py-3.5">
        <h2 className="system-section-title text-[15px] font-semibold text-content">
          {t('counterSlotBands.title')}
          <span className="ml-2 inline-block whitespace-nowrap rounded-full border border-line px-2 py-px text-[11px] font-bold text-content-secondary">{t('counterSlotBands.adminOnly')}</span>
        </h2>
        <label className="flex items-center gap-2 text-sm font-semibold text-content">
          {t('counterSlotBands.enabled')}
          <button type="button" role="switch" aria-checked={draft.enabled} aria-label={t('counterSlotBands.enabled')}
            data-testid="slot-bands-enabled" disabled={saving}
            onClick={() => edit({ ...draft, enabled: !draft.enabled })}
            className={`relative h-[26px] w-11 rounded-full transition-colors ${draft.enabled ? 'bg-[#0071e3]' : 'bg-line'}`}>
            <span className={`absolute top-[3px] h-5 w-5 rounded-full bg-white transition-[left] ${draft.enabled ? 'left-[21px]' : 'left-[3px]'}`} />
          </button>
        </label>
      </div>

      <div className="flex flex-col gap-3.5 p-3.5 md:p-5">
        <p className="text-[13px] text-content-secondary">{t('counterSlotBands.desc')}</p>

        <div className="flex flex-col overflow-hidden rounded-[10px] border border-line" data-testid="slot-bands-grid">
          <div className="hidden min-h-9 grid-cols-[236px_92px_92px_minmax(0,1fr)_40px] items-center gap-2.5 bg-surface-alt px-3 text-xs font-bold text-content-secondary md:grid">
            <span>{t('counterSlotBands.col.range')}</span><span>{t('counterSlotBands.col.normal')}</span>
            <span>{t('counterSlotBands.col.cola')}</span><span>{t('counterSlotBands.col.odds')}</span><span />
          </div>
          {draft.bands.map((b, i) => {
            const e = errs[i];
            const end = rangeEnd(draft.bands, i);
            const split = hundredSplit(b, i === 0);
            const first = i === 0;
            return (
              <div key={i} data-testid={`slot-band-row-${i}`}
                className={`grid grid-cols-[1fr_1fr_44px] items-center gap-x-2.5 gap-y-2 border-t border-line px-3 py-2.5 first:border-t-0 md:h-[58px] md:grid-cols-[236px_92px_92px_minmax(0,1fr)_40px] md:py-0 ${i === newIndex ? 'bg-[#e8f1fc] dark:bg-[#0b2a4a]' : ''}`}>
                <div className="col-span-2 row-start-1 flex min-w-0 items-center gap-1.5 text-sm md:col-span-1 md:row-start-auto">
                  <span className={`${box} w-28 flex-none ${first ? 'bg-surface-alt text-content-secondary' : ''} ${e.from ? bad : 'border-line'}`}>
                    ¥<input data-testid={`slot-band-from-${i}`} inputMode="numeric" className={inputCls}
                      value={b.fromYen === '' ? '' : Number(b.fromYen).toLocaleString('ja-JP')} disabled={first || saving}
                      placeholder={t('counterSlotBands.fromPlaceholder')} aria-label={t('counterSlotBands.fromLabel')}
                      aria-invalid={e.from} onChange={ev => setField(i, 'fromYen', ev.target.value)} />
                  </span>
                  <span className="whitespace-nowrap tabular-nums text-content-secondary" data-testid={`slot-band-to-${i}`}>
                    {end === 'open' ? t('counterSlotBands.toOpen') : end == null ? t('counterSlotBands.toUnknown') : t('counterSlotBands.to', { yen: formatYen(end) })}
                  </span>
                </div>
                <div className="col-start-1 row-start-2 md:col-start-auto md:row-start-auto">
                  <span className={mLabel}>{t('counterSlotBands.col.normal')}</span>
                  {first ? (
                    <span className={`${box} ${e.normal ? bad : 'border-line'}`}>
                      <input data-testid="slot-band-normal-0" inputMode="numeric" className={inputCls} value={b.normalRatePct}
                        disabled={saving} aria-label={t('counterSlotBands.normalLabel')} aria-invalid={e.normal}
                        onChange={ev => setField(0, 'normalRatePct', ev.target.value)} />
                      <i className="ml-0.5 not-italic text-content-secondary">%</i>
                    </span>
                  ) : (
                    <span className={`${box} justify-center border-line bg-surface-alt text-center text-[11px] leading-tight text-content-tertiary`}
                      title={t('counterSlotBands.normalOnlyFirst')} data-testid={`slot-band-normal-off-${i}`}>
                      {t('counterSlotBands.normalOnlyFirst')}
                    </span>
                  )}
                </div>
                <div className="col-span-2 col-start-2 row-start-2 md:col-span-1 md:col-start-auto md:row-start-auto">
                  <span className={mLabel}>{t('counterSlotBands.col.cola')}</span>
                  <span className={`${box} ${e.cola ? bad : 'border-line'}`}>
                    <input data-testid={`slot-band-cola-${i}`} inputMode="numeric" className={inputCls} value={b.colaRatePct}
                      disabled={saving} aria-label={t('counterSlotBands.colaLabel')} aria-invalid={e.cola}
                      onChange={ev => setField(i, 'colaRatePct', ev.target.value)} />
                    <i className="ml-0.5 not-italic text-content-secondary">%</i>
                  </span>
                </div>
                <div className="col-span-3 row-start-3 flex min-w-0 flex-col gap-1 md:col-span-1 md:row-start-auto">
                  <div className="flex h-2 overflow-hidden rounded-full bg-surface-alt" aria-hidden="true">
                    <span className="bg-[#0b6bcb] dark:bg-[#64b5ff]" style={{ width: `${split.normal}%` }} />
                    <span className="bg-[#b4001e] dark:bg-[#ff6b81]" style={{ width: `${split.cola}%` }} />
                  </div>
                  {e.message ? (
                    <span className="truncate text-xs font-bold text-red-700 dark:text-red-300" data-testid={`slot-band-msg-${i}`} title={errText(e.message)}>
                      ⚠ {errText(e.message)}
                    </span>
                  ) : (
                    <span className="truncate text-xs text-content-secondary" data-testid={`slot-band-msg-${i}`}>
                      {first ? t('counterSlotBands.oddsFirst', split) : t('counterSlotBands.odds', split)}
                    </span>
                  )}
                </div>
                <button type="button" data-testid={`slot-band-del-${i}`}
                  className="col-start-3 row-start-1 h-9 w-9 justify-self-end rounded-lg border border-line bg-surface-card text-lg text-content-secondary disabled:cursor-not-allowed disabled:opacity-30 md:col-start-auto md:row-start-auto md:justify-self-auto"
                  disabled={first || saving} title={t(first ? 'counterSlotBands.removeLocked' : 'counterSlotBands.remove')}
                  aria-label={t(first ? 'counterSlotBands.removeLocked' : 'counterSlotBands.remove')}
                  onClick={() => { edit({ ...draft, bands: removeBand(draft.bands, i) }); setNewIndex(-1); }}>
                  ×
                </button>
              </div>
            );
          })}
        </div>

        <div className="flex items-center">
          <button type="button" data-testid="slot-bands-add"
            className="h-10 rounded-[10px] border border-dashed border-[#0071e3] px-4 text-sm font-bold text-[#0071e3] disabled:cursor-not-allowed disabled:border-line disabled:text-content-secondary disabled:opacity-40"
            disabled={saving || draft.bands.length >= MAX_SLOT_BANDS}
            onClick={() => { edit({ ...draft, bands: addBand(draft.bands) }); setNewIndex(draft.bands.length); }}>
            {t('counterSlotBands.add')}
          </button>
          <span className="ml-2 text-xs tabular-nums text-content-tertiary" data-testid="slot-bands-count">
            {t('counterSlotBands.count', { count: draft.bands.length, max: MAX_SLOT_BANDS })}
          </span>
        </div>

        <p className="border-t border-line pt-2.5 text-xs text-content-tertiary">{t('counterSlotBands.note')}</p>

        <div className="flex flex-wrap items-center justify-end gap-3">
          <div role="status" aria-live="polite" data-testid="slot-bands-status"
            className={`flex h-10 min-w-[200px] flex-1 items-center truncate rounded-[10px] px-3 text-sm font-semibold ${statusView.cls}`}>
            {statusView.text}
          </div>
          <button type="button" data-testid="slot-bands-undo" disabled={!dirty || saving}
            className="h-10 rounded-[10px] border border-line bg-surface-card px-4 text-sm font-bold text-content disabled:cursor-not-allowed disabled:opacity-45"
            onClick={() => { edit(draftOf(loaded)); setNewIndex(-1); }}>
            {t('counterSlotBands.undo')}
          </button>
          <button type="button" data-testid="slot-bands-save" disabled={invalid || !dirty || saving}
            className="h-10 rounded-[10px] bg-[#0071e3] px-[22px] text-sm font-bold text-white disabled:cursor-not-allowed disabled:opacity-45"
            onClick={() => void save()}>
            {t('counterSlotBands.save')}
          </button>
        </div>
      </div>
    </section>
  );
}
