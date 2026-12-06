import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { fetchVoiceSet, fetchVoiceSetOptions, updateVoiceSet } from '../../api/counterVoiceCues';
import { useI18n } from '../../i18n/useI18n';
import { useAuthStore } from '../../stores/useAuthStore';
import SelectMenu from '../ui/SelectMenu';
import {
  changedFields, formatUpdatedAt, isAudioResponse, isVoiceRecorded, optionsFor, previewUrl, VOICE_SET_FIELDS,
  type VoiceOption, type VoiceSetField, type VoiceSetState,
} from '../../utils/counterVoiceSet';

type Draft = Pick<VoiceSetState, VoiceSetField>;
type Probe = 'checking' | 'ok' | 'missing';

/**
 * 会社設定 →「OCR・受付」→ 声の人（大王 10-28 問答卡「引导配音也能后台切换・只换日语」／10-29 既定 Poppy）。
 *
 * <p>3 つの下拉（案内・スロット日本語・スロット英語）＋試聴。変えるのは管理者だけ（後端も PUT は ADMIN）、
 * 操作員は見るだけ。保存は「変えた欄だけ」送る。試聴は {@code public/voice/{key}/sample-{lang}.mp3}
 * （OCR配音の規格・例句は固定で後台だけで流れる）。録音が無ければ釦を灰にして「試聴準備中」——
 * 誤りにも toast にもしない（理由の行はいつも在る・裁定 111）。</p>
 *
 * <p>録音の無い声は一覧に残して「録音準備中」・押せない（大王 11-06）。録音の無い声が保存済みなら値は替えず札を添えて見せる
 * （端末は録音のある声で鳴らす）。</p>
 */
export default function CounterVoiceSetPanel() {
  const { t } = useI18n();
  const isAdmin = useAuthStore((s) => s.role) === 'ADMIN';
  const [saved, setSaved] = useState<VoiceSetState | null>(null);
  const [options, setOptions] = useState<VoiceOption[] | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [probes, setProbes] = useState<Record<string, Probe>>({});
  const [playing, setPlaying] = useState<VoiceSetField | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const load = useCallback(() => {
    setLoadError(false);
    Promise.all([fetchVoiceSet(), fetchVoiceSetOptions()])
      .then(([state, opts]) => {
        setSaved(state);
        setOptions(opts);
        setDraft({ guideVoice: state.guideVoice, slotVoice: state.slotVoice, slotVoiceEn: state.slotVoiceEn });
      })
      .catch(() => setLoadError(true));
  }, []);
  useEffect(load, [load]);

  // 選んでいる声の样句が在るかを確かめる（同じ URL は 1 回だけ）
  useEffect(() => {
    if (!draft) return;
    const asked = new Set<string>();
    for (const { field, lang } of VOICE_SET_FIELDS) {
      const url = previewUrl(draft[field], lang);
      if (probes[url] || asked.has(url)) continue;
      asked.add(url);
      setProbes((p) => ({ ...p, [url]: 'checking' }));
      fetch(url, { method: 'HEAD', cache: 'no-store' })
        .then((r) => setProbes((p) => ({ ...p, [url]: isAudioResponse(r.status, r.headers.get('content-type')) ? 'ok' : 'missing' })))
        .catch(() => setProbes((p) => ({ ...p, [url]: 'missing' })));
    }
  }, [draft, probes]);

  const stopPreview = useCallback(() => {
    try { audioRef.current?.pause(); } catch { /* 止められなくても画面は進む */ }
    setPlaying(null);
  }, []);
  useEffect(() => stopPreview, [stopPreview]);

  const preview = (field: VoiceSetField, url: string) => {
    const wasPlaying = playing === field;
    stopPreview();
    if (wasPlaying) return;
    const el = audioRef.current ?? new Audio();
    audioRef.current = el;
    const done = () => setPlaying((p) => (p === field ? null : p));
    el.src = url;
    el.onended = done;
    setPlaying(field);
    el.play()?.catch?.(done);
  };

  const save = async () => {
    if (!saved || !draft || !isAdmin || saving) return;
    const changes = changedFields(saved, draft);
    if (!changes) return;
    setSaving(true);
    try {
      const next = await updateVoiceSet(changes);
      setSaved(next);
      setDraft({ guideVoice: next.guideVoice, slotVoice: next.slotVoice, slotVoiceEn: next.slotVoiceEn });
      toast.success(t('counterVoiceSet.saved'));
    } catch (error) {
      toast.error(getApiErrorMessage(error, t('counterVoiceSet.saveError')));
    } finally {
      setSaving(false);
    }
  };

  if (loadError) {
    return (
      <section id="ocr-voice-set" className="system-panel mb-6 rounded-xl border border-line bg-surface-card p-5 shadow-lg">
        <h2 className="system-section-title text-sm font-semibold text-content">{t('counterVoiceSet.title')}</h2>
        <p className="mt-2 text-sm text-red-600" role="alert">{t('counterVoiceSet.loadError')}</p>
        <button type="button" className="system-button mt-4 border border-line px-4 text-content" onClick={load}>
          {t('counterVoiceSet.retry')}
        </button>
      </section>
    );
  }
  if (!saved || !options || !draft) {
    return <section className="system-panel mb-6 h-56 animate-pulse rounded-xl border border-line bg-surface-alt" aria-busy="true" />;
  }

  const changes = changedFields(saved, draft);
  const at = formatUpdatedAt(saved.updatedAt);

  return (
    <section id="ocr-voice-set" data-testid="ocr-voice-set-panel"
      className="system-panel mb-6 overflow-hidden rounded-xl border border-line bg-surface-card shadow-lg">
      {!isAdmin && (
        <p data-testid="ocr-voice-set-readonly" role="note"
          className="mx-5 mt-4 rounded-lg bg-amber-500/10 px-3 py-2.5 text-sm text-amber-800 dark:text-amber-300">
          {t('counterVoiceSet.readOnly')}
        </p>
      )}
      <div className="border-b border-line px-5 py-4">
        <h2 className="system-section-title text-base font-semibold text-content">{t('counterVoiceSet.title')}</h2>
        <p className="system-note mt-1 text-xs text-content-tertiary">{t('counterVoiceSet.hint')}</p>
        <p className="system-note text-xs text-content-tertiary">{t('counterVoiceSet.hint2')}</p>
      </div>

      {VOICE_SET_FIELDS.map(({ field, lang }) => {
        const list = optionsFor(options, lang);
        const key = draft[field];
        const picked = list.find((o) => o.key === key);
        const url = previewUrl(key, lang);
        const probe = probes[url] ?? 'checking';
        const label = t(`counterVoiceSet.field.${field}`);
        return (
          <div key={field} data-testid={`ocr-voice-set-row-${field}`}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 border-b border-line px-5 py-3 sm:grid-cols-[12rem_minmax(0,1fr)_auto]">
            <label htmlFor={`ocr-voice-set-${field}`} className="col-span-2 text-sm font-semibold text-content sm:col-span-1">{label}</label>
            {/* 一覧から外れた声が残っていても、今の値は名前のまま見せる（勝手に別の声へ見せ替えない） */}
            <SelectMenu id={`ocr-voice-set-${field}`} testId={`ocr-voice-set-select-${field}`} ariaLabel={label}
              className="min-h-11 w-full min-w-0" value={key} disabled={!isAdmin || saving}
              onChange={(v) => { stopPreview(); setDraft({ ...draft, [field]: v }); }}
              options={[...(picked ? [] : [{ value: key, label: key }]), ...list.map((o) => ({ value: o.key, label: o.labelJa }))].map((o) => (
                isVoiceRecorded(field, o.value) ? o : { ...o, disabled: true, hint: t('counterVoiceSet.notRecorded') }
              ))} />
            <button type="button" data-testid={`ocr-voice-set-play-${field}`}
              aria-label={`${t(playing === field ? 'counterVoiceSet.stop' : 'counterVoiceSet.play')}: ${label}`}
              disabled={probe !== 'ok'}
              className={`grid h-11 w-11 place-items-center rounded-full border text-sm text-blue-600 disabled:cursor-not-allowed disabled:border-line disabled:bg-surface-alt disabled:text-content-tertiary dark:text-blue-400 ${playing === field ? 'border-blue-600 bg-blue-500/10' : 'border-line'}`}
              onClick={() => preview(field, url)}>
              {playing === field ? '■' : '▶'}
            </button>
            {/* 理由の行はいつも 1 行ぶん在る（試聴の有無・署名の有無で下の行を動かさない） */}
            <p data-testid={`ocr-voice-set-note-${field}`} data-probe={probe}
              className="col-span-2 min-h-[1.25rem] truncate text-xs text-content-tertiary sm:col-span-2 sm:col-start-2">
              {probe === 'missing'
                ? t('counterVoiceSet.previewMissing')
                : picked?.credit ? t('counterVoiceSet.credit', { credit: picked.credit }) : ''}
            </p>
          </div>
        );
      })}

      <div className="flex flex-wrap items-center gap-3 px-5 py-4">
        <p data-testid="ocr-voice-set-updated" className="min-w-0 flex-1 text-xs tabular-nums text-content-secondary">
          {at && saved.updatedBy
            ? t('counterVoiceSet.updated', { at, by: saved.updatedBy })
            : t('counterVoiceSet.neverUpdated')}
        </p>
        {/* 釦はいつも在る（変えていなければ押せないだけ）。出入りで行を動かさない */}
        <button type="button" data-testid="ocr-voice-set-save"
          className="system-action min-h-11 rounded-lg bg-blue-600 px-5 text-sm font-semibold text-white disabled:opacity-45"
          disabled={!isAdmin || saving || !changes}
          onClick={() => { void save(); }}>
          {t('counterVoiceSet.save')}
        </button>
      </div>
    </section>
  );
}
