import { useEffect, useRef } from 'react';
import { useI18n } from '../i18n/useI18n';
import { SLOT_CUE_EVENT } from '../utils/counterSlot';
import { counterVoiceLang } from '../utils/counterPageVoice';
import { playCounterSlotCue, SLOT_CUES, stopCounterSlotCue, type CounterSlotCue } from '../utils/counterSlotVoice';

/**
 * 明細待ちスロットの声の配線（裁定 150 卡 4・少女声・自動の熟客も流す・刻意の静音だけ黙る）。機械と頁が {@code emitSlotCue} で知らせた句を鳴らす。
 * 言語は頁の声と同じ（日本語の画面は日本語・ほかは英語）。
 *
 * <p>🔴 機械が外れた・受付が替わったら、鳴っているスロットの句を止める（離れた頁で「当たり！」を言い続けない）。
 * 頁の声など、後から鳴った声には触らない。</p>
 */
export function useCounterSlotVoice(onScreen: boolean, sessionId: string | null): void {
  const { locale } = useI18n();
  const lang = useRef(counterVoiceLang(locale));
  useEffect(() => { lang.current = counterVoiceLang(locale); }, [locale]);
  useEffect(() => {
    const on = (e: Event) => {
      const cue = (e as CustomEvent<{ cue?: unknown }>).detail?.cue;
      if (typeof cue === 'string' && cue in SLOT_CUES) playCounterSlotCue(cue as CounterSlotCue, lang.current);
    };
    window.addEventListener(SLOT_CUE_EVENT, on);
    return () => window.removeEventListener(SLOT_CUE_EVENT, on);
  }, []);
  useEffect(() => () => { stopCounterSlotCue(); }, [onScreen, sessionId]);
}
