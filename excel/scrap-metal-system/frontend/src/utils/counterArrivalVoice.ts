/**
 * 受付 iPad の<b>声の錠外し</b>と、合成音声の声選び。
 *
 * <p>🔴 <b>到着だけの挨拶（いらっしゃいませ）は 2026-10-18 に廃止した</b>（大王「交给 OCR 后真实出现哪个页面，用哪段配音」）。
 * 最初の声は<b>実際に最初に出た頁</b>の案内 —— `counterPageCue.ts` が決め、`counterPageVoice.ts` が鳴らす。
 * この文書は名前だけ旧来のまま残している（呼ぶ側の import を増やさないため）。</p>
 */


/** 読み上げる言語。画面の言語には<b>追随しない</b>（上の裁定）。 */
export const COUNTER_ARRIVAL_LANG = 'ja-JP';

/**
 * 🔴 <b>まともな日本語の声の名前</b>（この順に探す）。
 *
 * <p>Kyoko は macOS / iPadOS の標準の日本語女声。Otoya は男声。
 * Google 日本語 は Chrome が持ってくる（`localService=false`）。</p>
 */
const PREFERRED_VOICE_NAMES = [
  'Kyoko', 'Otoya', 'O-Ren', 'Hattori', 'Sayaka',
  'Nanami', 'Ayumi', 'Haruka', 'Ichiro',        // Microsoft 系
  'Google 日本語',
] as const;

/**
 * 🔴 <b>おどけ声（キャラクター音声）。客の前で絶対に使わない。</b>
 *
 * <p>2026-09-20 に本番で実際に踏んだ —— 大王の Mac には日本語の声が 10 個在り、
 * そのうち<b>8 個がこの仲間</b>だった。「最初の内蔵音を採る」という素朴な規則が
 * <b>Eddy</b> を引き当て、大王の感想は「声音很怪」。
 * 買取カウンターでふざけた声が客に喋りかけるのは、鳴らないより悪い。</p>
 *
 * <p>名前の後ろには言語名が付く（例: `Eddy (日语（日本）)`）ので<b>前方一致</b>で見る。</p>
 */
const NOVELTY_VOICE_NAMES = [
  // 新しいキャラクター音声（多言語に同じ名前で存在する）
  'Eddy', 'Flo', 'Grandma', 'Grandpa', 'Reed', 'Rocko', 'Sandy', 'Shelley',
  // 昔からある冗談音声
  'Albert', 'Bad News', 'Bahh', 'Bells', 'Boing', 'Bubbles', 'Cellos',
  'Good News', 'Jester', 'Organ', 'Superstar', 'Trinoids', 'Whisper',
  'Wobble', 'Zarvox', 'Junior', 'Ralph', 'Fred', 'Kathy',
] as const;

const startsWithAny = (name: string, list: readonly string[]) =>
  list.some((n) => name.trim().toLowerCase().startsWith(n.toLowerCase()));

/** おどけ声か（名前の前方一致で見る。後ろに言語名が付くため） */
export function isNoveltyVoiceName(name: string | null | undefined): boolean {
  return !!name && startsWithAny(name, NOVELTY_VOICE_NAMES);
}

/**
 * 端末が持っている声の中から、日本語の声を 1 つ選ぶ。
 *
 * <p>探す順:</p>
 * <ol>
 *   <li>{@link PREFERRED_VOICE_NAMES} に在る名前を<b>その順で</b>（Kyoko が最優先）</li>
 *   <li>それ以外の日本語の声。ただし<b>おどけ声は除く</b>。端末内蔵を先に</li>
 * </ol>
 *
 * <p>⚠️ <b>日本語の声が無い／おどけ声しか無い端末では null</b>。呼ぶ側は「嗒」へ落ちる ——
 * 英語の声で日本語を読ませるのも、ふざけた声で客に喋りかけるのも、
 * <b>鳴らないより悪い</b>。</p>
 *
 * <p>端末内蔵（`localService`）を先にするのは、ネットワーク越しの声が
 * <b>圏外や遅延で出ないことがある</b>から —— 接客の合図は遅れて鳴るくらいなら鳴らないほうがよい。</p>
 */
export function pickJapaneseVoice<T extends { lang: string; name?: string; localService?: boolean }>(
  voices: readonly T[] | null | undefined,
): T | null {
  if (!voices || voices.length === 0) return null;
  // `ja-JP` / `ja_JP` / `ja` のどれで名乗る端末も在る
  const japanese = voices.filter((v) => /^ja([-_]|$)/i.test(v.lang ?? ''));
  if (japanese.length === 0) return null;

  for (const wanted of PREFERRED_VOICE_NAMES) {
    const hit = japanese.filter((v) => (v.name ?? '').trim().toLowerCase().startsWith(wanted.toLowerCase()));
    if (hit.length > 0) return hit.find((v) => v.localService) ?? hit[0];
  }

  const plain = japanese.filter((v) => !isNoveltyVoiceName(v.name));
  if (plain.length === 0) return null;   // おどけ声しか無い → 喋らず「嗒」へ
  return plain.find((v) => v.localService) ?? plain[0];
}

/**
 * iOS は<b>人が一度触るまで</b>声を出せない。触った瞬間に呼んで錠を外す。
 *
 * <p>⚠️ 受付画面の {@code soundArmed} は「触られた」という<b>状態</b>を持つだけで、
 * それだけでは足りない —— iOS が見ているのは「この <b>speak</b> が人の操作の中で
 * 呼ばれたか」なので、<b>触ったその場で</b> 1 回 speak しておく必要がある。
 * 音量 0 の空読みで錠だけ外し、客には何も聞こえない。</p>
 */
export function unlockCounterVoice(
  synth?: SpeechSynthesis | null,
): void {
  const s = synth ?? (typeof window === 'undefined' ? null : window.speechSynthesis);
  if (!s) return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    u.lang = COUNTER_ARRIVAL_LANG;
    s.speak(u);
  } catch {
    // 声を出せない端末でも受付は進む（合図が無いだけ）
  }
}

