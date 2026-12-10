/**
 * 取り忘れの合図の声（大王 2026-10-16・草稿 v4「女声で 1 回」）。
 *
 * <p>作りは到着の声（`counterArrivalVoice.ts`）と同じ。違うのは文言と録音だけ:</p>
 * <ul>
 *   <li><b>録音</b>（BytePlus `ja_female_bv024_uranus_bigtts`・到着の声と同じ声）を鳴らす</li>
 *   <li>鳴らせなければ<b>端末の日本語の声</b>（おどけ声は除く）で同じ一文を読む</li>
 *   <li>それも無ければ 880Hz を鳴らさず<b>黙る</b> —— 合図の本体は画面（覆い・明細の帯）で、
 *       声は添え物。到着の声と違い「何か鳴ったが意味が分からない」電子音は足さない</li>
 * </ul>
 *
 * <p>🔴 <b>録音の要素は頁の声と共有の 1 個だけ</b>（`counterVoiceBus.counterVoiceAudio`・鳴らすときに src を差し替える）。
 * iOS の自動再生の錠は<b>要素ごと</b>に掛かるので、錠を外した要素と鳴らす要素が別物だと
 * 毎回拒否される。錠は {@link unlockCounterTakeBackVoice} で、客が最初に触った瞬間に外す。
 * 以前は 1 文 1 言語ごとに 4 個持ち、錠外しで 4 本とも満音量で鳴っていた（iOS は volume を書けない・2026-10-18）。</p>
 *
 * <p><b>声の言語は画面に従う</b>（大王 2026-10-16・頁ごとの声と同じ規則）: 画面が日本語なら日本語の録音、
 * それ以外（中文・English）は英語の録音（OpenAI `nova`・頁ごとの声の英語と同じ声）。
 * 判定は `counterPageVoice.counterVoiceLang` 1 か所。</p>
 *
 * <p>⚠️ 文言を変える便では<b>録り直しも同じ便で</b>（`counterTakeBack.test.ts` が画面と突き合わせる）。</p>
 */

import { COUNTER_ARRIVAL_LANG, pickJapaneseVoice } from './counterArrivalVoice';
import { pickEnglishVoice, type CounterVoiceLang } from './counterPageVoice';
import { COUNTER_FORGET_VOICE, COUNTER_TAKE_BACK_VOICE } from './counterTakeBack';
import { counterVoiceFileUrl } from './counterVoiceFiles';

const takeBackRecordingUrl = counterVoiceFileUrl('ocr-voice-takeback-ja.mp3');
const forgetRecordingUrl = counterVoiceFileUrl('ocr-voice-forget-ja.mp3');
const takeBackRecordingEnUrl = counterVoiceFileUrl('ocr-voice-takeback-en.mp3');
const forgetRecordingEnUrl = counterVoiceFileUrl('ocr-voice-forget-en.mp3');

export type CounterTakeBackCue = 'takeBack' | 'forget';

/** 英語の一文（録音と同じ文言。画面の文言は日本語のまま） */
export const COUNTER_TAKE_BACK_PHRASE_EN = 'Please take your ID back. Sign inside the white box, then press "Agree and send".';
export const COUNTER_FORGET_PHRASE_EN = 'Please check the details and press "Confirm". Don\'t forget your belongings.';

export const TAKE_BACK_CUES: Record<CounterTakeBackCue, Record<CounterVoiceLang, { url: string; phrase: string }>> = {
  takeBack: {
    ja: { url: takeBackRecordingUrl, phrase: COUNTER_TAKE_BACK_VOICE },
    en: { url: takeBackRecordingEnUrl, phrase: COUNTER_TAKE_BACK_PHRASE_EN },
  },
  forget: {
    ja: { url: forgetRecordingUrl, phrase: COUNTER_FORGET_VOICE },
    en: { url: forgetRecordingEnUrl, phrase: COUNTER_FORGET_PHRASE_EN },
  },
};

import { isCounterVoiceCueOn } from './counterVoiceSwitches';
import { isCurrentFamiliarSilent } from './counterVoiceFamiliar';
import { noteCounterVoiceBlocked, reportCounterVoiceAfterEffects, reportCounterVoiceSynth, watchCounterVoicePlay } from './counterVoiceTelemetry';
import { abandonCounterVoiceRoute, counterVoiceAudio, counterVoiceLeadMs, isCounterVoiceCurrent, noteCounterVoiceLead, prepareAudibleCounterVoice, takeCounterVoice, unlockCounterVoiceElement } from './counterVoiceBus';

/** OCR の録音の要素（頁の声と<b>同じ 1 個</b>）。鳴らすときに {@code src} を差し替える */
function cueAudio(cue: CounterTakeBackCue, lang: CounterVoiceLang, makeAudio?: ((url: string) => HTMLAudioElement) | null): HTMLAudioElement | null {
  return counterVoiceAudio(TAKE_BACK_CUES[cue][lang].url, makeAudio);
}

/**
 * 客が最初に触った瞬間に呼ぶ（受付頁の {@code unlockCounterVoice} の隣）。
 * 共有の録音の要素を黙らせて（muted）一瞬鳴らし、錠だけ外す —— 客には何も聞こえない。
 */
export function unlockCounterTakeBackVoice(makeAudio?: ((url: string) => HTMLAudioElement) | null): void {
  try {
    // 要素は頁の声と共有なので錠外しは 1 回（1 要素につき 1 回・2 回目以降は何もしない）
    const el = cueAudio('takeBack', 'ja', makeAudio);
    if (el) unlockCounterVoiceElement(el);
  } catch {
    // 錠が外せない端末でも受付は進む（声が合成音声へ落ちるだけ）
  }
}

/** 実際に鳴らした物（検査用） */
export type CounterTakeBackSound = 'recording' | 'voice' | 'silent';

function speakWithSynth(phrase: string, lang: CounterVoiceLang, synth?: SpeechSynthesis | null): CounterTakeBackSound {
  const s = synth ?? (typeof window === 'undefined' ? null : window.speechSynthesis);
  if (!s) return 'silent';
  const all = s.getVoices() ?? [];
  const voice = lang === 'ja' ? pickJapaneseVoice(all) : pickEnglishVoice(all);
  // 名簿が空 = まだ届いていない（到着の声の注記）。lang だけ渡して端末の既定の日本語に任せる
  if (all.length > 0 && !voice) return 'silent';
  try {
    takeCounterVoice(null, s);   // 録音も止める（取り消すのは合成音声だけでは足りない）
    const u = new SpeechSynthesisUtterance(phrase);
    u.lang = lang === 'ja' ? COUNTER_ARRIVAL_LANG : 'en-US';
    u.rate = 0.95;
    if (voice) u.voice = voice;
    s.speak(u);
    return 'voice';
  } catch {
    return 'silent';
  }
}

/**
 * 合図の声を 1 回鳴らす。録音 → 合成音声 → 無音 の順に落ちる。
 *
 * <p>⚠️ {@code play()} は失敗を投げずに約束の拒否で返すので、拒否の先を合成音声へ繋いでおく
 * （繋がないと例外も出ずにただ無音）。jsdom は {@code play()} を持たず投げる → 試験の既定は合成音声。</p>
 */
export function playCounterTakeBackCue(
  cue: CounterTakeBackCue,
  synth?: SpeechSynthesis | null,
  makeAudio?: ((url: string) => HTMLAudioElement) | null,
  lang: CounterVoiceLang = 'ja',
): CounterTakeBackSound {
  // 🔴 会社設定で切った合図は録音も合成音声も鳴らさない（大王 2026-10-18）
  // 統計の名前（大文字を含まない機械の語）
  const name = cue === 'takeBack' ? 'take_back' : cue;
  if (!isCounterVoiceCueOn(cue)) {
    reportCounterVoiceAfterEffects(name, lang, 'off');
    return 'silent';
  }
  // 🔴 刻意の静音（PC の喇叭）は取り忘れの声も出さない。札と覆いは画面に残る（大王 2026-11-06）
  if (isCurrentFamiliarSilent()) {
    reportCounterVoiceAfterEffects(name, lang, 'familiar');
    return 'silent';
  }
  const { url, phrase } = TAKE_BACK_CUES[cue][lang];
  try {
    const el = cueAudio(cue, lang, makeAudio);
    // 🔴 開口前の間（頁の声と同じ・counterVoiceBus.COUNTER_VOICE_LEAD_MS）。まだ一度も聞こえていなければ間は 0
    const lead = el ? counterVoiceLeadMs() : 0;
    // 🔴 鳴らす前に他の声を止める —— 同時に 1 つだけ（後から鳴らした声が勝つ）。間を置くときは淡出で止める
    const mine = takeCounterVoice(lead > 0 ? null : el, synth);
    if (el) {
      const start = (): CounterTakeBackSound => {
        const fallBack = (): CounterTakeBackSound => {
          noteCounterVoiceBlocked();
          const sound = speakWithSynth(phrase, lang, synth);
          reportCounterVoiceSynth(name, lang, sound);
          return sound;
        };
        let now: HTMLAudioElement | null = null;
        // 🔴 iPad の淡出用の要素で鳴らせなかったら、元の要素（今までの直放）で 1 回だけ鳴らし直す
        const viaPlain = (): CounterTakeBackSound | null =>
          abandonCounterVoiceRoute(now) && isCounterVoiceCurrent(mine) ? start() : null;
        try {
          // 要素は鳴らすこの瞬間に選ぶ（iPad の淡出用か元の要素か）
          now = cueAudio(cue, lang, makeAudio);
          if (!now) return fallBack();
          if (now.getAttribute?.('src') !== url) now.src = url;
          prepareAudibleCounterVoice(now);
          try { now.currentTime = 0; } catch { /* 読み込み前は触れないことがある */ }
          watchCounterVoicePlay(now, name, lang);
          const started = now.play();
          if (started && typeof started.then === 'function') {
            void started.catch(() => {
              if (!isCounterVoiceCurrent(mine)) return;
              if (viaPlain()) return;
              fallBack();
            });
          }
          return 'recording';
        } catch {
          if (!isCounterVoiceCurrent(mine)) return 'silent';
          return viaPlain() ?? fallBack();
        }
      };
      if (lead > 0) {
        // 間の終わりと言い始めの間に隙間を作らない（時計の遅れの分だけ長めに）
        noteCounterVoiceLead(mine, lead + 200);
        setTimeout(() => {
          // 間のあいだに次の声・静音が来れば番が進んでいる —— 言わない
          if (!isCounterVoiceCurrent(mine) || !isCounterVoiceCueOn(cue) || isCurrentFamiliarSilent()) return;
          start();
        }, lead);
        return 'recording';
      }
      return start();
    }
  } catch {
    // 録音を鳴らせない → 合成音声へ
    noteCounterVoiceBlocked();
  }
  const sound = speakWithSynth(phrase, lang, synth);
  reportCounterVoiceSynth(name, lang, sound);
  return sound;
}
