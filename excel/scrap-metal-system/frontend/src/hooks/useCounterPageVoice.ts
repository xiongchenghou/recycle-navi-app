import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useI18n } from '../i18n/useI18n';
import { cancelCounterPageCueRecovery, claimCounterPageCue, counterVoiceLang, hushCounterPageCueOnLeave, isCounterPageVoiceArmed, playCounterPageCue, subscribeCounterPageVoiceArmed, type CounterPageCue } from '../utils/counterPageVoice';

/**
 * 頁の声を<b>その頁に入った瞬間に 1 回</b>鳴らす（大王 2026-10-16）。同じ受付で同じ声は 2 度言わない（10-17）。
 *
 * <p>鳴らすのは {@code cue} が変わったとき・{@code scopeKey}（受付の便）が変わったとき・
 * 客が言語を切り替えたとき（同じ頁を新しい言語で言い直す）・錠が外れたとき
 * （読み込み直した直後に途中の頁へ入った便は、客が最初に触った瞬間にその頁の声を言う）だけ。null は黙る。
 * どの頁で何を言うかは `utils/counterPageCue.ts` が決める。</p>
 *
 * <p>{@code jaUrl}: 日本語のときだけ同じ句を別の録音で言う（特典の看板娘 V225）。句の id・開関・熟客の扱いは変わらない。</p>
 */
export function useCounterPageVoice(cue: CounterPageCue | null, scopeKey = '', jaUrl: string | null = null): void {
  const { locale } = useI18n();
  const lang = counterVoiceLang(locale);
  const armed = useSyncExternalStore(subscribeCounterPageVoiceArmed, isCounterPageVoiceArmed, () => false);
  const shown = useRef<CounterPageCue | null>(null);
  useEffect(() => {
    // 頁を出た: 用済みになる声（P03「…青いボタンを押してください」）はまだ言っていれば止める（2026-10-26）
    if (shown.current && shown.current !== cue) hushCounterPageCueOnLeave(shown.current);
    shown.current = cue;
    // 🔴 1 受付に 1 回（読み取りの 2 つを除く・utils/counterPageVoice.ts の COUNTER_PAGE_CUE_REPEATS）
    if (cue && armed && claimCounterPageCue(cue, lang, scopeKey)) playCounterPageCue(cue, lang, undefined, undefined, lang === 'ja' ? jaUrl : null);
    // 頁を離れたら、止まっていた古い頁の声を後から拾い直さない（声の無い頁へ移っても鳴り出さない）
    return cancelCounterPageCueRecovery;
    // jaUrl は句と一緒にしか変わらない（同じ句の録音だけ差し替えて言い直さない）
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cue, scopeKey, lang, armed]);
}
