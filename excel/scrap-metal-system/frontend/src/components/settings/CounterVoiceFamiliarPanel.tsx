import { useCallback, useEffect, useMemo, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import {
  bulkVoicePeople, fetchAllVoicePeople, fetchVoiceFamiliarSettings, updateVoiceFamiliarSettings,
  type VoiceFamiliarMode, type VoiceFamiliarSettings, type VoicePeopleItem,
} from '../../api/counterVoiceFamiliar';
import { useI18n } from '../../i18n/useI18n';
import { useAuthStore } from '../../stores/useAuthStore';
import Switch from '../ui/Switch';
import {
  countPills, DEFAULT_IDLE_DAYS, FAMILIAR_PILLS, filterPeople, personKey, pillOf, platesLabel, type FamiliarPill,
} from '../../utils/counterVoiceFamiliarPc';

const MAX_BULK = 500;

const draftOf = (s: VoiceFamiliarSettings) => ({
  enabled: s.enabled, windowDays: String(s.windowDays), minVisits: String(s.minVisits), idleDays: String(s.idleDays ?? DEFAULT_IDLE_DAYS),
});

/**
 * 会社設定 →「OCR・受付」→ 音声案内 の熟練モードと熟客一覧（大王 2026-10-28 草稿 v10 FamiliarList）。
 * 設定と一括は管理者だけ・操作員は見るだけ（受付中の 1 人は開単の喇叭から）。判定はサーバ。
 */
export default function CounterVoiceFamiliarPanel() {
  const { t } = useI18n();
  const isAdmin = useAuthStore((s) => s.role) === 'ADMIN';
  const [settings, setSettings] = useState<VoiceFamiliarSettings | null>(null);
  const [draft, setDraft] = useState<{ enabled: boolean; windowDays: string; minVisits: string; idleDays: string } | null>(null);
  const [people, setPeople] = useState<VoicePeopleItem[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [pill, setPill] = useState<FamiliarPill>('ALL');
  const [q, setQ] = useState('');
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setLoadError(false);
    Promise.all([fetchVoiceFamiliarSettings(), fetchAllVoicePeople()])
      .then(([s, p]) => {
        setSettings(s);
        setDraft(draftOf(s));
        setPeople(p);
      })
      .catch(() => setLoadError(true));
  }, []);
  useEffect(load, [load]);

  const counts = useMemo(() => countPills(people ?? []), [people]);
  const shown = useMemo(() => filterPeople(people ?? [], pill, q), [people, pill, q]);

  if (loadError) {
    return (
      <section className="system-panel mb-6 rounded-xl border border-line bg-surface-card p-5 shadow-lg">
        <h2 className="system-section-title text-sm font-semibold text-content">{t('counterVoiceFamiliar.title')}</h2>
        <p className="mt-2 text-sm text-red-600" role="alert">{t('counterVoiceFamiliar.loadError')}</p>
        <button type="button" className="system-button mt-4 border border-line px-4 text-content" onClick={load}>
          {t('counterVoiceCues.retry')}
        </button>
      </section>
    );
  }
  if (!settings || !draft || !people) {
    return <section className="system-panel mb-6 h-64 animate-pulse rounded-xl border border-line bg-surface-alt" aria-busy="true" />;
  }

  const windowDays = Number(draft.windowDays);
  const minVisits = Number(draft.minVisits);
  const idleDays = Number(draft.idleDays);
  const inRange = (n: number, max: number) => Number.isInteger(n) && n >= 1 && n <= max;
  const draftValid = inRange(windowDays, 365) && inRange(minVisits, 100) && inRange(idleDays, 365);
  const dirty = draft.enabled !== settings.enabled || windowDays !== settings.windowDays || minVisits !== settings.minVisits
    || idleDays !== (settings.idleDays ?? DEFAULT_IDLE_DAYS);

  const saveSettings = async () => {
    if (!isAdmin || saving || !draftValid || !dirty) return;
    setSaving(true);
    try {
      const s = await updateVoiceFamiliarSettings({ enabled: draft.enabled, windowDays, minVisits, idleDays });
      setSettings(s);
      setDraft(draftOf(s));
      setPeople(await fetchAllVoicePeople());
      toast.success(t('counterVoiceFamiliar.saved'));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('counterVoiceFamiliar.saveError')));
    } finally {
      setSaving(false);
    }
  };

  const shownKeys = shown.map(personKey);
  const pickedShown = shown.filter(it => picked.has(personKey(it)));
  const applyBulk = async (mode: VoiceFamiliarMode) => {
    if (!isAdmin || saving || pickedShown.length === 0 || pickedShown.length > MAX_BULK) return;
    setSaving(true);
    try {
      await bulkVoicePeople(pickedShown.map(it => ({ personKind: it.personKind, personId: it.personId })), mode);
      setPeople(await fetchAllVoicePeople());
      setPicked(new Set());
      toast.success(t('counterVoiceFamiliar.bulkDone', { count: pickedShown.length }));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('counterVoiceFamiliar.saveError')));
    } finally {
      setSaving(false);
    }
  };
  const toggleOne = (key: string) => setPicked(prev => {
    const next = new Set(prev);
    if (next.has(key)) next.delete(key); else next.add(key);
    return next;
  });
  const fmtDate = (iso?: string | null) => (iso ? iso.slice(0, 10).replace(/-/g, '/') : '—');
  const numInput = 'h-9 w-16 rounded-md border border-line bg-surface-card px-2 text-right text-sm tabular-nums text-content disabled:opacity-55';

  return (
    <section id="ocr-voice-familiar" data-testid="voice-familiar-panel"
      className="system-panel mb-6 overflow-hidden rounded-xl border border-line bg-surface-card shadow-lg">
      <div className="border-b border-line px-5 py-4">
        <h2 className="system-section-title text-base font-semibold text-content">{t('counterVoiceFamiliar.title')}</h2>
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-content">
          <label className="flex items-center gap-2 font-semibold">
            <Switch testId="voice-familiar-enabled" checked={draft.enabled} disabled={!isAdmin || saving}
              ariaLabel={t('counterVoiceFamiliar.enabled')} onChange={on => setDraft({ ...draft, enabled: on })} />
            {t('counterVoiceFamiliar.enabled')}
          </label>
          <span className="flex items-center gap-1.5">
            {t('counterVoiceFamiliar.windowBefore')}
            <input type="number" inputMode="numeric" min={1} max={365} data-testid="voice-familiar-window" className={numInput}
              value={draft.windowDays} disabled={!isAdmin || saving} onChange={e => setDraft({ ...draft, windowDays: e.target.value })} />
            {t('counterVoiceFamiliar.windowAfter')}
            <input type="number" inputMode="numeric" min={1} max={100} data-testid="voice-familiar-min" className={numInput}
              value={draft.minVisits} disabled={!isAdmin || saving} onChange={e => setDraft({ ...draft, minVisits: e.target.value })} />
            {t('counterVoiceFamiliar.minAfter')}
          </span>
          <span className="flex items-center gap-1.5">
            {t('counterVoiceFamiliar.idleBefore')}
            <input type="number" inputMode="numeric" min={1} max={365} data-testid="voice-familiar-idle" className={numInput}
              value={draft.idleDays} disabled={!isAdmin || saving} onChange={e => setDraft({ ...draft, idleDays: e.target.value })} />
            {t('counterVoiceFamiliar.idleAfter')}
          </span>
          {isAdmin && (
            <button type="button" data-testid="voice-familiar-save"
              className="system-action min-h-9 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-45"
              disabled={saving || !draftValid || !dirty} onClick={() => void saveSettings()}>
              {t('counterVoiceFamiliar.save')}
            </button>
          )}
        </div>
        <p className="system-note mt-2 text-xs text-content-tertiary">{t('counterVoiceFamiliar.note')}</p>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-line px-5 py-3" role="tablist" aria-label={t('counterVoiceFamiliar.title')}>
        {FAMILIAR_PILLS.map(p => (
          <button key={p} type="button" role="tab" aria-selected={pill === p} data-testid={`voice-familiar-pill-${p}`}
            onClick={() => setPill(p)}
            className={`min-h-8 rounded-full border px-3 text-xs font-semibold tabular-nums ${pill === p ? 'border-[#0071e3] bg-[#0071e3] text-white' : 'border-line text-content-secondary hover:bg-surface-hover'}`}>
            {t(`counterVoiceFamiliar.pill.${p}`)} {counts[p]}
          </button>
        ))}
        <input type="search" data-testid="voice-familiar-search" value={q} onChange={e => setQ(e.target.value)}
          placeholder={t('counterVoiceFamiliar.search')} aria-label={t('counterVoiceFamiliar.search')}
          className="ml-auto h-9 w-56 max-w-full rounded-md border border-line bg-surface-card px-3 text-sm text-content" />
      </div>

      {isAdmin && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-surface-alt px-5 py-2.5 text-sm">
          <button type="button" data-testid="voice-familiar-select-all" className="min-h-8 rounded-md border border-line px-3 text-xs font-semibold text-content disabled:opacity-45"
            disabled={shown.length === 0} onClick={() => setPicked(new Set([...picked, ...shownKeys]))}>
            {t('counterVoiceFamiliar.selectAll')}
          </button>
          <button type="button" data-testid="voice-familiar-select-none" className="min-h-8 rounded-md border border-line px-3 text-xs font-semibold text-content disabled:opacity-45"
            disabled={pickedShown.length === 0} onClick={() => setPicked(new Set())}>
            {t('counterVoiceFamiliar.selectNone')}
          </button>
          <span data-testid="voice-familiar-picked" className="tabular-nums text-content-secondary">
            {t('counterVoiceFamiliar.picked', { count: pickedShown.length })}
          </span>
          <span className="ml-auto flex flex-wrap gap-2">
            {(['ALWAYS_MUTE', 'ALWAYS_PLAY', 'AUTO'] as const).map(mode => (
              <button key={mode} type="button" data-testid={`voice-familiar-bulk-${mode}`}
                className={`min-h-8 rounded-md px-3 text-xs font-semibold disabled:opacity-45 ${mode === 'AUTO' ? 'border border-line text-content' : 'bg-blue-600 text-white'}`}
                disabled={saving || pickedShown.length === 0 || pickedShown.length > MAX_BULK} onClick={() => void applyBulk(mode)}>
                {t(`counterVoiceFamiliar.bulk.${mode}`)}
              </button>
            ))}
          </span>
        </div>
      )}

      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm" data-testid="voice-familiar-table">
          <thead className="bg-surface-alt text-left text-xs text-content-tertiary">
            <tr>
              <th className="w-10 px-5 py-2"><span className="sr-only">{t('counterVoiceFamiliar.col.pick')}</span></th>
              <th className="px-2 py-2">{t('counterVoiceFamiliar.col.name')}</th>
              <th className="px-2 py-2">{t('counterVoiceFamiliar.col.kind')}</th>
              <th className="px-2 py-2">{t('counterVoiceFamiliar.col.plates')}</th>
              <th className="px-2 py-2 text-right">{t('counterVoiceFamiliar.col.visits', { days: settings.windowDays })}</th>
              <th className="px-2 py-2">{t('counterVoiceFamiliar.col.last')}</th>
              <th className="px-2 py-2">{t('counterVoiceFamiliar.col.stuck')}</th>
              <th className="px-2 py-2 pr-5">{t('counterVoiceFamiliar.col.mode')}</th>
            </tr>
          </thead>
          <tbody>
            {shown.length === 0 && (
              <tr><td colSpan={8}className="px-5 py-6 text-center text-content-tertiary" data-testid="voice-familiar-empty">{t('counterVoiceFamiliar.empty')}</td></tr>
            )}
            {shown.map(it => {
              const key = personKey(it);
              return (
                <tr key={key} data-testid={`voice-familiar-row-${key}`} className="border-t border-line">
                  <td className="px-5 py-2">
                    <input type="checkbox" aria-label={it.name} checked={picked.has(key)} disabled={!isAdmin} onChange={() => toggleOne(key)}
                      className="h-4 w-4 cursor-pointer rounded accent-blue-600 disabled:cursor-not-allowed" />
                  </td>
                  <td className="px-2 py-2 font-semibold text-content">{it.name}</td>
                  <td className="px-2 py-2 text-content-secondary">
                    {it.personKind === 'CONTACT' ? t('counterVoiceFamiliar.kind.contact', { company: it.companyName ?? '' }) : t('counterVoiceFamiliar.kind.customer')}
                  </td>
                  <td className="px-2 py-2 tabular-nums text-content-secondary" data-testid={`voice-familiar-plates-${key}`}>{platesLabel(it)}</td>
                  <td className="px-2 py-2 text-right tabular-nums text-content">{t('counterVoiceFamiliar.visits', { count: it.visits })}</td>
                  <td className="px-2 py-2 tabular-nums text-content-secondary">{fmtDate(it.lastVisitAt)}</td>
                  <td className={`px-2 py-2 ${it.lastStuck ? 'text-amber-700 dark:text-amber-300' : 'text-content-secondary'}`}>
                    {t(it.lastStuck ? 'counterVoiceFamiliar.stuck.yes' : 'counterVoiceFamiliar.stuck.no')}
                  </td>
                  <td className="px-2 py-2 pr-5 font-semibold text-content" data-testid={`voice-familiar-mode-${key}`}>
                    {t(`counterVoiceFamiliar.pill.${pillOf(it)}`)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="border-t border-line px-5 py-3 text-xs text-content-tertiary" data-testid="voice-familiar-footer">{t('counterVoiceFamiliar.footer')}</p>
    </section>
  );
}
