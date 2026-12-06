/**
 * 明細待ちスロットの声（大王 2026-10-31「好，就照这个效果开发」・試聴頁 v5 TC7F39tJpVwah2nbzFX7ud・台詞 v3 DyrokpqLqvLs4ZDyP7vNXL）。
 *
 * <p>8 句 × 日英。録音は {@code public/voice/{声}/slot_{句}-{ja|en}.mp3}（声の組 V188 と同じ置き方）。
 * いま録ってある声は Poppy（{@code bp_poppy}）だけ —— 会社設定の slotVoice／slotVoiceEn が録音の無い声を指していたら Poppy で鳴らす。</p>
 *
 * <p>🔴 <b>自動の熟練（AUTO）では鳴る</b>（OCR改善と 10-31 に確定）。黙らせるのは会社設定の逐句開関の「スロット」と、
 * <b>刻意の静音</b>（PC の喇叭・一括で固定・大王 2026-11-06「一直静音」＝効果音も一緒に止まる）だけ。
 * 鳴らす<b>時刻</b>（レバーの 0.55 秒後・当たりの効果音の 0.8 秒後・外れの 0.5 秒後）は画面側（スロットの部品）が決める。ここは鳴らすだけ。</p>
 *
 * <p>要素は頁の声と<b>共有の 1 個</b>（`counterVoiceBus`・iOS の錠は要素ごと）。録音が鳴らなければ<b>黙る</b>
 * —— スロットは画面が本体で、端末の合成音声の「当たり！」は安っぽい（大王 10-11「5 毛钱特效」）ので代わりに読まない。</p>
 */

import type { CounterVoiceLang } from './counterPageVoice';
import { isCounterVoiceCueOn } from './counterVoiceSwitches';
import { isCurrentFamiliarSilent } from './counterVoiceFamiliar';
import { noteCounterVoiceBlocked, reportCounterVoiceAfterEffects, watchCounterVoicePlay } from './counterVoiceTelemetry';
import { abandonCounterVoiceRoute, counterVoiceAudio, isCounterVoiceCurrent, prepareAudibleCounterVoice, takeCounterVoice } from './counterVoiceBus';

export type CounterSlotCue =
  'slot_start' | 'slot_reach' | 'slot_cola_under' | 'slot_cola_over' | 'slot_normal' | 'slot_miss_under' | 'slot_miss_over' | 'slot_miss_perk' | 'slot_details';

/** 台詞（録音と同じ文言。試聴頁 v5 で大王が聞いたもの） */
export const SLOT_CUES: Record<CounterSlotCue, Record<CounterVoiceLang, string>> = {
  // 2026-11-07 全画面スロット（D 草稿 Kxt825kFGg3Y9XnxVhmEd7）の招牌と同じ文言で録り直した
  slot_start: { ja: 'レバーを引いて運試し！', en: 'Pull the lever and try your luck!' },
  slot_reach: { ja: 'リーチ！ドキドキ…！', en: 'Almost there... so exciting!' },
  slot_cola_under: { ja: '当たり！コーラ！', en: 'You won! A cola!' },
  slot_cola_over: { ja: '当たり！コーラをもう1本！', en: 'You won! One more cola!' },
  slot_normal: { ja: '当たり！棚からお好きな1本をどうぞ！', en: 'You won! Pick any drink you like from the shelf!' },
  slot_miss_under: { ja: 'ざんねん…！', en: 'Aww, so close!' },
  slot_miss_over: { ja: 'お飲み物は棚からどうぞ！', en: 'Please take a drink from the shelf!' },
  // 10 万以上ではずれ＝特典を選んでもらう（大王 2026-11-01 問答卡・5 千〜10 万は slot_miss_over のまま）
  slot_miss_perk: { ja: '残念！特典のお飲み物をお選びください', en: 'Too bad! Please choose your special drink.' },
  slot_details: { ja: '明細ができたよ！確認してね。', en: 'Your statement is ready! Please check it.' },
};

/** 録音を置いてある声。足したら {@code public/voice/{声}/slot_*} の 18 本も同じ便で */
export const SLOT_RECORDED_VOICES: ReadonlySet<string> = new Set(['bp_poppy']);
export const SLOT_DEFAULT_VOICE = 'bp_poppy';

let voices: Record<CounterVoiceLang, string> = { ja: SLOT_DEFAULT_VOICE, en: SLOT_DEFAULT_VOICE };
/** 最後に鳴らしたスロットの句の番。頁の声が後から鳴っていれば current でなくなる */
let lastToken: number | null = null;

function recordedOrDefault(v: unknown): string {
  return typeof v === 'string' && SLOT_RECORDED_VOICES.has(v) ? v : SLOT_DEFAULT_VOICE;
}

/** 会社設定（`/counter-agent/voice-cues` の slotVoice／slotVoiceEn）を入れる。録音の無い声・空は Poppy */
export function setCounterSlotVoices(ja: unknown, en: unknown): void {
  voices = { ja: recordedOrDefault(ja), en: recordedOrDefault(en) };
}

export function resetCounterSlotVoiceForTest(): void {
  lastToken = null;
  voices = { ja: SLOT_DEFAULT_VOICE, en: SLOT_DEFAULT_VOICE };
}

export function counterSlotVoiceUrl(cue: CounterSlotCue, lang: CounterVoiceLang, voice: string = voices[lang]): string {
  return `/voice/${recordedOrDefault(voice)}/${cue}-${lang}.mp3`;
}

export type CounterSlotSound = 'recording' | 'silent';

/**
 * スロットの句を 1 回鳴らす。切ってある句・録音が鳴らない端末は黙る（合成音声へ落とさない）。
 * 鳴らす前に他の声を止める（同時に 1 つだけ・後から鳴らした声が勝つ）。
 */
export function playCounterSlotCue(
  cue: CounterSlotCue,
  lang: CounterVoiceLang = 'ja',
  makeAudio?: ((url: string) => HTMLAudioElement) | null,
): CounterSlotSound {
  if (!isCounterVoiceCueOn(cue)) {
    reportCounterVoiceAfterEffects(cue, lang, 'off');
    return 'silent';
  }
  if (isCurrentFamiliarSilent()) {
    reportCounterVoiceAfterEffects(cue, lang, 'familiar');
    return 'silent';
  }
  const url = counterSlotVoiceUrl(cue, lang);
  try {
    const first = counterVoiceAudio(url, makeAudio);
    if (!first) return 'silent';
    const mine = takeCounterVoice(first, null);
    lastToken = mine;
    const start = (el: HTMLAudioElement | null): CounterSlotSound => {
      // 🔴 iPad の淡出用の要素で鳴らせなかったら、元の要素（今までの直放）で 1 回だけ鳴らし直す（頁の声と同じ退路）
      const viaPlain = (): CounterSlotSound | null =>
        abandonCounterVoiceRoute(el) && isCounterVoiceCurrent(mine) ? start(counterVoiceAudio(url, makeAudio)) : null;
      try {
        if (!el) return 'silent';
        if (el.getAttribute?.('src') !== url) el.src = url;
        prepareAudibleCounterVoice(el);
        try { el.currentTime = 0; } catch { /* 読み込み前は触れないことがある */ }
        watchCounterVoicePlay(el, cue, lang);
        const started = el.play();
        if (started && typeof started.then === 'function') {
          void started.catch(() => {
            if (!isCounterVoiceCurrent(mine)) return;
            if (viaPlain()) return;
            noteCounterVoiceBlocked();
          });
        }
        return 'recording';
      } catch {
        if (!isCounterVoiceCurrent(mine)) return 'silent';
        const again = viaPlain();
        if (again) return again;
        noteCounterVoiceBlocked();
        return 'silent';
      }
    };
    return start(first);
  } catch {
    noteCounterVoiceBlocked();
    return 'silent';
  }
}

/**
 * 機械が外れた・受付が替わったときに呼ぶ。スロットの句がまだ自分の番なら止める（頁の声など、後から鳴った声には触らない）。
 * 番を進めるので、止めた句の拒否が後から何かを鳴らすこともない。
 */
export function stopCounterSlotCue(): boolean {
  if (lastToken == null || !isCounterVoiceCurrent(lastToken)) return false;
  lastToken = null;
  takeCounterVoice(null, null);
  return true;
}
