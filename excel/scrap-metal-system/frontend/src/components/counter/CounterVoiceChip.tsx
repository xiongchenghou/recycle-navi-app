import { useI18n } from '../../i18n/useI18n';
import { COUNTER_VOICE_CHIP_WIDTH_PX } from '../../utils/counterVoiceChip';

/**
 * iPad 右上の「音声あり／音声なし」札（大王 2026-11-24・D 稿 CuVCq8GW3CpZSKxrPxdgu3）。客が自分で押す。
 * 言語釦の左・高さ 56（言語釦と同じ・裁定 5-4）・両端の丸い形（言語釦の角 16 と変えて「4 つ目の言語」に見せない）・
 * 蓝底にしない（主釦と競わない）。幅は言語ごとに固定 —— 押して字が替わっても隣を動かさない（裁定 111）。
 * 認めない客も見た目は同じ（大王 11-24「外观一样」）。違いは押した後の一言だけ。
 */
export default function CounterVoiceChip({ muted, onToggle, className = '' }: {
  muted: boolean;
  onToggle: () => void;
  className?: string;
}) {
  const { t, locale } = useI18n();
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={muted}
      aria-label={t('counterTablet.voiceChip.aria')}
      data-testid="counter-voice-chip"
      data-muted={muted ? 'true' : 'false'}
      style={{ width: COUNTER_VOICE_CHIP_WIDTH_PX[locale] }}
      className={`counter-press flex h-14 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full border-2 px-3 text-xl font-bold ${
        muted ? 'border-slate-300 bg-slate-100 text-slate-500' : 'border-neutral-300 bg-white text-neutral-700'
      } ${className}`}
    >
      {muted ? (
        <svg viewBox="0 0 24 24" className="h-[26px] w-[26px] shrink-0" fill="none" stroke="#64748b" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 9h4l5-4v14l-5-4H4z" fill="#94a3b8" stroke="#94a3b8" />
          <path d="M17 9l5 6M22 9l-5 6" />
        </svg>
      ) : (
        <svg viewBox="0 0 24 24" className="h-[26px] w-[26px] shrink-0" fill="none" stroke="#0071e3" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M4 9h4l5-4v14l-5-4H4z" fill="#0071e3" />
          <path d="M16.5 8.5a5 5 0 0 1 0 7" />
          <path d="M19 6a8.5 8.5 0 0 1 0 12" />
        </svg>
      )}
      <span>{t(muted ? 'counterTablet.voiceChip.off' : 'counterTablet.voiceChip.on')}</span>
    </button>
  );
}
