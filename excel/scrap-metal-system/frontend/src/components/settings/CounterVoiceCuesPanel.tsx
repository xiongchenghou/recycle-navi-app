import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { getApiErrorMessage } from '../../api/client';
import { fetchVoiceCueState, updateVoiceCues } from '../../api/counterVoiceCues';
import { useI18n } from '../../i18n/useI18n';
import { useAuthStore } from '../../stores/useAuthStore';
import { CUES, type CounterPageCue } from '../../utils/counterPageVoice';
import { counterSlotVoiceUrl, SLOT_CUES, type CounterSlotCue } from '../../utils/counterSlotVoice';
import { TAKE_BACK_CUES, type CounterTakeBackCue } from '../../utils/counterTakeBackVoice';
import {
  bulkToggle, COUNTER_VOICE_GROUPS, COUNTER_VOICE_PROVISIONAL, COUNTER_VOICE_SWITCH_CUES, countOn,
  type CounterVoiceSwitchCue,
} from '../../utils/counterVoiceSwitches';

/** まだ録っていない句の仮の台詞（OCR 確認頁の窓から確定の文言が届いたら録って CUES へ移す） */
const PROVISIONAL_LINES: Partial<Record<CounterVoiceSwitchCue, string>> = {};

/** 句の日本語の台詞と録音（画面に出すのも試聴で鳴らすのも、客の前で鳴るのと同じ物） */
export function voiceCueLine(cue: CounterVoiceSwitchCue): { phrase: string; url: string | null } {
  if (cue === 'takeBack' || cue === 'forget') return TAKE_BACK_CUES[cue as CounterTakeBackCue].ja;
  if (cue in SLOT_CUES) return { phrase: SLOT_CUES[cue as CounterSlotCue].ja, url: counterSlotVoiceUrl(cue as CounterSlotCue, 'ja') };
  const entry = (CUES as Partial<Record<string, (typeof CUES)[CounterPageCue]>>)[cue];
  if (entry) return { phrase: entry.ja.phrase, url: entry.ja.url || null };
  return { phrase: PROVISIONAL_LINES[cue] ?? '', url: null };
}

/**
 * 会社設定 →「OCR・受付」→ OCR の音声案内（大王 2026-10-18 裁定・10-19 草稿 v1 承認）。
 * 一押しで保存（保存ボタンは無い）。変えるのは管理者だけ・ほかの人は見るだけ。
 */
export default function CounterVoiceCuesPanel() {
  const { t } = useI18n();
  const isAdmin = useAuthStore((s) => s.role) === 'ADMIN';
  const [off, setOff] = useState<ReadonlySet<string> | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [playing, setPlaying] = useState<CounterVoiceSwitchCue | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(() => {
    setLoadError(false);
    fetchVoiceCueState().then((s) => setOff(new Set(s.disabled))).catch(() => setLoadError(true));
  }, []);
  useEffect(load, [load]);

  const stopPreview = useCallback(() => {
    try { audioRef.current?.pause(); } catch { /* 止められなくても画面は進む */ }
    try { window.speechSynthesis?.cancel(); } catch { /* 同上 */ }
    setPlaying(null);
  }, []);
  useEffect(() => stopPreview, [stopPreview]);

  const preview = (cue: CounterVoiceSwitchCue) => {
    const wasPlaying = playing === cue;
    stopPreview();
    if (wasPlaying) return;
    const { phrase, url } = voiceCueLine(cue);
    setPlaying(cue);
    const done = () => setPlaying((p) => (p === cue ? null : p));
    if (url) {
      const el = audioRef.current ?? new Audio();
      audioRef.current = el;
      el.src = url;
      el.onended = done;
      el.play()?.catch?.(done);
      return;
    }
    // 録音が無い句（台詞が仮）は端末の声で読むだけ
    try {
      const u = new SpeechSynthesisUtterance(phrase);
      u.lang = 'ja-JP';
      u.onend = done;
      window.speechSynthesis.speak(u);
    } catch {
      done();
    }
  };

  // 🔴 保存は 1 本ずつ（並べて送ると、応答の順と DB の確定の順が食い違って画面が嘘をつく）
  const apply = async (changes: Record<string, boolean>, okMessage: string) => {
    if (!off || !isAdmin || saving) return;
    const before = off;
    const next = new Set(off);
    Object.entries(changes).forEach(([cue, on]) => (on ? next.delete(cue) : next.add(cue)));
    setOff(next);
    setSaving(true);
    try {
      const saved = await updateVoiceCues(changes);
      setOff(new Set(saved.disabled));
      toast.success(okMessage);
    } catch (error) {
      setOff(before);
      toast.error(getApiErrorMessage(error, t('counterVoiceCues.saveError')));
    } finally {
      setSaving(false);
    }
  };

  if (loadError) {
    return (
      <section id="ocr-voice-cues" className="system-panel mb-6 rounded-xl border border-line bg-surface-card p-5 shadow-lg">
        <h2 className="system-section-title text-sm font-semibold text-content">{t('counterVoiceCues.title')}</h2>
        <p className="mt-2 text-sm text-red-600" role="alert">{t('counterVoiceCues.loadError')}</p>
        <button type="button" className="system-button mt-4 border border-line px-4 text-content" onClick={load}>
          {t('counterVoiceCues.retry')}
        </button>
      </section>
    );
  }
  if (!off) {
    return <section className="system-panel mb-6 h-48 animate-pulse rounded-xl border border-line bg-surface-alt" aria-busy="true" />;
  }

  const all = COUNTER_VOICE_SWITCH_CUES;
  const onCount = countOn(all, off);
  const name = (cue: CounterVoiceSwitchCue) => t(`counterVoiceCues.cue.${cue}`);

  return (
    <section id="ocr-voice-cues" data-testid="ocr-voice-cues-panel"
      className="system-panel mb-6 overflow-hidden rounded-xl border border-line bg-surface-card shadow-lg">
      {!isAdmin && (
        <p data-testid="ocr-voice-cues-readonly" role="note"
          className="mx-5 mt-4 rounded-lg bg-amber-500/10 px-3 py-2.5 text-sm text-amber-800 dark:text-amber-300">
          {t('counterVoiceCues.readOnly')}
        </p>
      )}
      <div className="flex flex-col gap-3 border-b border-line px-5 py-4 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="system-section-title text-base font-semibold text-content">{t('counterVoiceCues.title')}</h2>
          <p className="system-note mt-1 text-xs text-content-tertiary">{t('counterVoiceCues.hint')}</p>
          <p className="system-note text-xs text-content-tertiary">{t('counterVoiceCues.hint2')}</p>
          <p data-testid="ocr-voice-cues-count" className="mt-2 text-sm font-semibold tabular-nums text-content">
            {t('counterVoiceCues.count', { total: all.length, on: onCount })}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2">
          <button type="button" data-testid="ocr-voice-cues-all-on"
            className="system-action min-h-11 rounded-lg bg-blue-600 px-4 text-sm font-semibold text-white disabled:opacity-45"
            disabled={!isAdmin || saving || onCount === all.length}
            onClick={() => { void apply(Object.fromEntries(all.map((c) => [c, true])), t('counterVoiceCues.allTurnedOn')); }}>
            {t('counterVoiceCues.allOn')}
          </button>
          <button type="button" data-testid="ocr-voice-cues-all-off"
            className="system-action min-h-11 rounded-lg border border-line px-4 text-sm font-semibold text-content disabled:opacity-45"
            disabled={!isAdmin || saving || onCount === 0}
            onClick={() => { void apply(Object.fromEntries(all.map((c) => [c, false])), t('counterVoiceCues.allTurnedOff')); }}>
            {t('counterVoiceCues.allOff')}
          </button>
        </div>
      </div>

      {COUNTER_VOICE_GROUPS.map((group) => {
        const groupOn = countOn(group.cues, off);
        const full = groupOn === group.cues.length;
        const groupName = t(`counterVoiceCues.group.${group.key}`);
        return (
          <div key={group.key} className="border-b border-line last:border-b-0" data-testid={`ocr-voice-group-${group.key}`}>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-surface-alt px-5 py-2.5">
              <h3 className="text-sm font-semibold text-content">{groupName}</h3>
              <span className="text-xs tabular-nums text-content-tertiary">
                {t('counterVoiceCues.count', { total: group.cues.length, on: groupOn })}
              </span>
              <button type="button" data-testid={`ocr-voice-group-toggle-${group.key}`}
                className="ml-auto min-h-9 text-xs font-medium text-blue-600 disabled:text-content-tertiary dark:text-blue-400"
                disabled={!isAdmin || saving}
                onClick={() => {
                  void apply(bulkToggle(group.cues, off),
                    t(full ? 'counterVoiceCues.groupTurnedOff' : 'counterVoiceCues.groupTurnedOn', { name: groupName }));
                }}>
                {t(full ? 'counterVoiceCues.groupOff' : 'counterVoiceCues.groupOn')}
              </button>
            </div>
            {group.key === 'takeBack' && (
              <p className="bg-surface-alt px-5 pb-2 text-xs text-content-tertiary">{t('counterVoiceCues.takeBackNote')}</p>
            )}
            {group.cues.map((cue) => {
              const on = !off.has(cue);
              const { phrase } = voiceCueLine(cue);
              return (
                <div key={cue} data-testid={`ocr-voice-row-${cue}`}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 border-t border-line px-5 py-3 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_auto_auto]">
                  <div className={`row-span-2 min-w-0 sm:row-span-1 ${on ? '' : 'opacity-50'}`}>
                    <div className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-content">
                      {name(cue)}
                      <span className="font-mono text-[11px] font-normal text-content-tertiary">{cue}</span>
                      {COUNTER_VOICE_PROVISIONAL.has(cue) && (
                        <span className="rounded bg-amber-500/10 px-1.5 py-px text-[11px] font-semibold text-amber-700 dark:text-amber-300">
                          {t('counterVoiceCues.provisional')}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-content-secondary">「{phrase}」</p>
                  </div>
                  <button type="button" data-testid={`ocr-voice-play-${cue}`}
                    aria-label={`${t(playing === cue ? 'counterVoiceCues.stop' : 'counterVoiceCues.play')}: ${name(cue)}`}
                    className={`grid h-10 w-10 place-items-center rounded-full border text-sm text-blue-600 dark:text-blue-400 ${playing === cue ? 'border-blue-600 bg-blue-500/10' : 'border-line'}`}
                    onClick={() => preview(cue)}>
                    {playing === cue ? '■' : '▶'}
                  </button>
                  <button type="button" role="switch" aria-checked={on} aria-label={name(cue)}
                    data-testid={`ocr-voice-switch-${cue}`} disabled={!isAdmin || saving}
                    className={`relative h-[31px] w-[51px] shrink-0 justify-self-end rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-55 ${on ? 'bg-green-600' : 'bg-gray-300 dark:bg-gray-600'}`}
                    onClick={() => {
                      void apply({ [cue]: !on },
                        t(on ? 'counterVoiceCues.turnedOff' : 'counterVoiceCues.turnedOn', { name: name(cue) }));
                    }}>
                    <span className={`absolute top-0.5 h-[27px] w-[27px] rounded-full bg-white shadow transition-[left] ${on ? 'left-[22px]' : 'left-0.5'}`} />
                  </button>
                </div>
              );
            })}
          </div>
        );
      })}
    </section>
  );
}
