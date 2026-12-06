/**
 * 署名が届いたときの「ピン」（大王 2026-09-26: 鳴らす・設定で消せる）。
 *
 * <p>音源ファイルは持たない（WebAudio の発振器で 2 音）。配布物が増えず、
 * 読み込みに失敗して黙る経路も無い。</p>
 *
 * <h2>🔴 ブラウザの決まり</h2>
 *
 * <p>Chrome は<b>その頁で人が一度でも押す・打つまで</b>音を出させない（自動再生の規制）。
 * 押される前に作った AudioContext は `suspended` のまま鳴らない。だから最初の
 * pointerdown / keydown で起こしておき、鳴らす時点で起きていなければ
 * <b>鳴らなかったことを呼び出し側へ返す</b>（札に「画面を一度押してください」と出す）——
 * 黙って鳴らないのは嘘になる（`degrade-silently-is-a-lie-on-screen`）。</p>
 */

export const CHIME_ENABLED_KEY = 'counter_arrival_chime';

/** この PC で鳴らすか。既定は鳴らす。localStorage が使えなければ既定のまま */
export function readChimeEnabled(): boolean {
  try {
    return window.localStorage.getItem(CHIME_ENABLED_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function saveChimeEnabled(enabled: boolean): void {
  try {
    if (enabled) window.localStorage.removeItem(CHIME_ENABLED_KEY);
    else window.localStorage.setItem(CHIME_ENABLED_KEY, 'off');
  } catch {
    // 保存できない環境（プライベート窓など）では、この頁の間だけ既定に従う
  }
}

type AudioCtor = typeof AudioContext;

let ctx: AudioContext | null = null;
let armed = false;

function audioCtor(): AudioCtor | null {
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

/**
 * 最初の操作で音を起こしておく。<b>アプリ起動時に 1 回</b>呼ぶ。
 * @returns 外す関数
 */
export function armChimeOnFirstGesture(): () => void {
  if (armed) return () => {};
  armed = true;
  const wake = () => {
    const Ctor = audioCtor();
    if (!Ctor) return;
    try {
      ctx = ctx ?? new Ctor();
      if (ctx.state === 'suspended') void ctx.resume();
    } catch {
      ctx = null;
    }
  };
  window.addEventListener('pointerdown', wake, true);
  window.addEventListener('keydown', wake, true);
  return () => {
    window.removeEventListener('pointerdown', wake, true);
    window.removeEventListener('keydown', wake, true);
    armed = false;
  };
}

/** 鳴らした結果。`locked` = まだ人が画面に触れていないので鳴らせなかった */
export type ChimeResult = 'played' | 'off' | 'locked';

/** 音の並び [周波数 Hz, 開始の遅れ 秒]。発振器で鳴らす（音源ファイルは持たない） */
function playTones(tones: readonly (readonly [number, number])[]): ChimeResult {
  if (!readChimeEnabled()) return 'off';
  if (!ctx || ctx.state !== 'running') return 'locked';
  try {
    const start = ctx.currentTime;
    tones.forEach(([freq, offset]) => {
      const osc = ctx!.createOscillator();
      const gain = ctx!.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(0.25, start + offset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + 0.35);
      osc.connect(gain).connect(ctx!.destination);
      osc.start(start + offset);
      osc.stop(start + offset + 0.4);
    });
    return 'played';
  } catch {
    return 'locked';
  }
}

/** 署名が届いた: 下がる 2 音（ピン・ポン）。短く、受付の会話を遮らない音量 */
export const ARRIVAL_TONES = [[1318.5, 0], [987.8, 0.16]] as const;

/**
 * 客が明細を確認した・印刷してよい: 上がる 3 音「ポン・ピン・ピーン」（大王 2026-10-13 方案 B）。
 * 「署名が届いた」の下がる 2 音と耳で分けられるように逆向きにした。開閉は同じ `counter_arrival_chime`。
 */
export const PRINT_READY_TONES = [[987.8, 0], [1318.5, 0.13], [1760, 0.26]] as const;

/**
 * 外場で自分が打った格を内場が後から変えた（被盖・2.0 11-09 ②）: 低めの短い 1 音。
 * 開閉は別に設けず同じ `counter_arrival_chime`（外場の音はこの開関ひとつ・2.0「不单独设开关」）
 */
export const OVERWRITTEN_TONES = [[659.3, 0]] as const;

export function playOverwrittenChime(): ChimeResult {
  return playTones(OVERWRITTEN_TONES);
}

export function playArrivalChime(): ChimeResult {
  return playTones(ARRIVAL_TONES);
}

export function playPrintReadyChime(): ChimeResult {
  return playTones(PRINT_READY_TONES);
}
