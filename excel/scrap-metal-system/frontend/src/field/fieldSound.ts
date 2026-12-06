/**
 * 外場の音（手袋版 PR5・D 草稿 KhBhxsTwDTxJV5ApcJZmxm・大王 11-08 卡答「要按键音和保存成功音，设置里可关」・11-10 Q4「警告音不能关」）。
 *
 * <ul>
 *   <li>{@code key} 押した音・{@code save} 保存の音 —— 「⋯ → 音の設定」で消せる</li>
 *   <li>{@code warn} 警告の音（上の整幅の赤帯：通信切れ・送信失敗）・{@code officeChanged} 内場が自分の格を直した —— 消せない（Q4）</li>
 * </ul>
 *
 * <p>設定はこの端末の localStorage だけ（後端へ出さない）。読めない・壊れている・私用窓では既定（全部鳴らす）。
 * 音源ファイルは持たず WebAudio の発振器で鳴らす（{@code utils/arrivalChime.ts} と同じ考え）。</p>
 *
 * <p>🔴 ブラウザは頁が一度も押されていないと音を出させない。{@link armFieldSoundOnFirstGesture} を頁の起動時に 1 回呼び、
 * 最初の押下で起こしておく。起きていなければ {@code 'locked'} を返す（黙って鳴らなかったことにしない）。</p>
 *
 * <p>ここは API だけ。どこで鳴らすか（接線）は FieldPage.tsx 側（2.3）。</p>
 */

export type FieldSoundKind = 'key' | 'save' | 'warn' | 'officeChanged';
export const FIELD_SOUND_KINDS: readonly FieldSoundKind[] = ['key', 'save', 'warn', 'officeChanged'];

/** 消せる音だけの開関。既定はどちらも鳴らす */
export type FieldSoundPrefs = { key: boolean; save: boolean };
export const DEFAULT_FIELD_SOUND_PREFS: FieldSoundPrefs = { key: true, save: true };

/** played 鳴らした／off この端末で消してある／locked 頁がまだ押されていない／unsupported WebAudio が無い */
export type FieldSoundResult = 'played' | 'off' | 'locked' | 'unsupported';

export const FIELD_SOUND_PREFS_KEY = 'field_sound_prefs';

/** 連打（手袋で 2 度当たる）で押した音が重ならない間隔 */
export const KEY_SOUND_GAP_MS = 30;

/** 消せる音か（警告と内場の変更は消せない・Q4） */
export function fieldSoundSwitchable(kind: FieldSoundKind): kind is 'key' | 'save' {
  return kind === 'key' || kind === 'save';
}

/** 音の並び: [周波数 Hz, 始まりの遅れ 秒, 長さ 秒, 音量 0〜1]。屋外なので警告は大きめ・押した音は小さく短く */
export type Tone = readonly [number, number, number, number];
export const FIELD_SOUND_TONES: Record<FieldSoundKind, readonly Tone[]> = {
  key: [[1200, 0, 0.03, 0.12]],
  save: [[880, 0, 0.09, 0.25], [1320, 0.09, 0.14, 0.25]],
  warn: [[440, 0, 0.18, 0.5], [330, 0.18, 0.25, 0.5]],
  officeChanged: [[990, 0, 0.12, 0.35]],
};

export function parseFieldSoundPrefs(raw: string | null): FieldSoundPrefs {
  if (!raw) return { ...DEFAULT_FIELD_SOUND_PREFS };
  try {
    const v = JSON.parse(raw) as Partial<Record<keyof FieldSoundPrefs, unknown>> | null;
    return {
      key: typeof v?.key === 'boolean' ? v.key : DEFAULT_FIELD_SOUND_PREFS.key,
      save: typeof v?.save === 'boolean' ? v.save : DEFAULT_FIELD_SOUND_PREFS.save,
    };
  } catch {
    return { ...DEFAULT_FIELD_SOUND_PREFS };
  }
}

export function readFieldSoundPrefs(): FieldSoundPrefs {
  try {
    return parseFieldSoundPrefs(window.localStorage.getItem(FIELD_SOUND_PREFS_KEY));
  } catch {
    return { ...DEFAULT_FIELD_SOUND_PREFS };
  }
}

export function saveFieldSoundPrefs(p: FieldSoundPrefs): void {
  try {
    window.localStorage.setItem(FIELD_SOUND_PREFS_KEY, JSON.stringify({ key: !!p.key, save: !!p.save }));
  } catch {
    // 保存できない端末（私用窓など）では、この頁の間だけ既定に従う
  }
}

type AudioCtor = new () => AudioContext;

function audioCtor(): AudioCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

let ctx: AudioContext | null = null;
let armed = false;
let lastKeyAt = -Infinity;

function now(): number {
  return typeof performance !== 'undefined' ? performance.now() : Date.now();
}

/**
 * 最初の押下・打鍵で音を起こしておく。頁の起動時に 1 回（useEffect）。
 * @returns 外す関数
 */
export function armFieldSoundOnFirstGesture(): () => void {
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

/** 鳴らす。消せる音はこの端末の設定を毎回読む（設定画面で変えた直後から効く） */
export function playFieldSound(kind: FieldSoundKind): FieldSoundResult {
  if (fieldSoundSwitchable(kind) && !readFieldSoundPrefs()[kind]) return 'off';
  if (!audioCtor()) return 'unsupported';
  if (!ctx || ctx.state !== 'running') return 'locked';
  if (kind === 'key') {
    const t = now();
    if (t - lastKeyAt < KEY_SOUND_GAP_MS) return 'played';
    lastKeyAt = t;
  }
  try {
    const c = ctx;
    const start = c.currentTime;
    for (const [freq, offset, len, vol] of FIELD_SOUND_TONES[kind]) {
      const osc = c.createOscillator();
      const gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.0001, start + offset);
      gain.gain.exponentialRampToValueAtTime(vol, start + offset + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + offset + len);
      osc.connect(gain).connect(c.destination);
      osc.start(start + offset);
      osc.stop(start + offset + len + 0.02);
    }
    return 'played';
  } catch {
    return 'locked';
  }
}

/** 試験だけが使う：モジュールの状態を戻す */
export function __resetFieldSoundForTest(): void {
  ctx = null;
  armed = false;
  lastKeyAt = -Infinity;
}
