/**
 * Romaji <-> Kana conversion and fuzzy Japanese matching utilities.
 * Used for client-side customer search (~250 records).
 */

// Romaji-to-hiragana mapping, ordered longest-first so greedy matching works.
const ROMAJI_MAP: [string, string][] = [
  // Combo (4-char)
  ['shya', 'しゃ'], ['shyu', 'しゅ'], ['shyo', 'しょ'],
  ['chya', 'ちゃ'], ['chyu', 'ちゅ'], ['chyo', 'ちょ'],
  // Combo (3-char)
  ['kya', 'きゃ'], ['kyu', 'きゅ'], ['kyo', 'きょ'],
  ['sha', 'しゃ'], ['shi', 'し'],   ['shu', 'しゅ'], ['she', 'しぇ'], ['sho', 'しょ'],
  ['cha', 'ちゃ'], ['chi', 'ち'],   ['chu', 'ちゅ'], ['che', 'ちぇ'], ['cho', 'ちょ'],
  ['tya', 'ちゃ'], ['tyu', 'ちゅ'], ['tyo', 'ちょ'],
  ['tsu', 'つ'],
  ['nya', 'にゃ'], ['nyu', 'にゅ'], ['nyo', 'にょ'],
  ['hya', 'ひゃ'], ['hyu', 'ひゅ'], ['hyo', 'ひょ'],
  ['mya', 'みゃ'], ['myu', 'みゅ'], ['myo', 'みょ'],
  ['rya', 'りゃ'], ['ryu', 'りゅ'], ['ryo', 'りょ'],
  ['gya', 'ぎゃ'], ['gyu', 'ぎゅ'], ['gyo', 'ぎょ'],
  ['jya', 'じゃ'], ['jyu', 'じゅ'], ['jyo', 'じょ'],
  ['bya', 'びゃ'], ['byu', 'びゅ'], ['byo', 'びょ'],
  ['pya', 'ぴゃ'], ['pyu', 'ぴゅ'], ['pyo', 'ぴょ'],
  ['dzu', 'づ'],
  // 2-char
  ['ka', 'か'], ['ki', 'き'], ['ku', 'く'], ['ke', 'け'], ['ko', 'こ'],
  ['sa', 'さ'], ['si', 'し'], ['su', 'す'], ['se', 'せ'], ['so', 'そ'],
  ['ta', 'た'], ['ti', 'ち'], ['tu', 'つ'], ['te', 'て'], ['to', 'と'],
  ['na', 'な'], ['ni', 'に'], ['nu', 'ぬ'], ['ne', 'ね'], ['no', 'の'],
  ['ha', 'は'], ['hi', 'ひ'], ['hu', 'ふ'], ['fu', 'ふ'], ['he', 'へ'], ['ho', 'ほ'],
  ['ma', 'ま'], ['mi', 'み'], ['mu', 'む'], ['me', 'め'], ['mo', 'も'],
  ['ya', 'や'], ['yu', 'ゆ'], ['yo', 'よ'],
  ['ra', 'ら'], ['ri', 'り'], ['ru', 'る'], ['re', 'れ'], ['ro', 'ろ'],
  ['wa', 'わ'], ['wi', 'ゐ'], ['we', 'ゑ'], ['wo', 'を'],
  ['ga', 'が'], ['gi', 'ぎ'], ['gu', 'ぐ'], ['ge', 'げ'], ['go', 'ご'],
  ['za', 'ざ'], ['zi', 'じ'], ['zu', 'ず'], ['ze', 'ぜ'], ['zo', 'ぞ'],
  ['ja', 'じゃ'], ['ji', 'じ'], ['ju', 'じゅ'], ['je', 'じぇ'], ['jo', 'じょ'],
  ['da', 'だ'], ['di', 'ぢ'], ['du', 'づ'], ['de', 'で'], ['do', 'ど'],
  ['ba', 'ば'], ['bi', 'び'], ['bu', 'ぶ'], ['be', 'べ'], ['bo', 'ぼ'],
  ['pa', 'ぱ'], ['pi', 'ぴ'], ['pu', 'ぷ'], ['pe', 'ぺ'], ['po', 'ぽ'],
  ['nn', 'ん'],
  // 1-char vowels
  ['a', 'あ'], ['i', 'い'], ['u', 'う'], ['e', 'え'], ['o', 'お'],
];

// Consonants that can be doubled for っ
const DOUBLE_CONSONANTS = new Set([
  'b', 'c', 'd', 'f', 'g', 'h', 'j', 'k', 'm', 'p', 'r', 's', 't', 'w', 'z',
]);

// Consonants after which a standalone 'n' becomes ん
const N_BEFORE_CONSONANT = new Set([
  'b', 'c', 'd', 'f', 'g', 'h', 'j', 'k', 'm', 'p', 'r', 's', 't', 'w', 'y', 'z',
]);

/**
 * Convert romaji string to hiragana.
 * Partial/unconvertible romaji is left as-is.
 */
export function romajiToHiragana(input: string): string {
  const src = input.toLowerCase();
  let result = '';
  let i = 0;

  while (i < src.length) {
    // Double consonant → っ
    if (
      i + 1 < src.length &&
      src[i] === src[i + 1] &&
      DOUBLE_CONSONANTS.has(src[i])
    ) {
      result += 'っ';
      i++;
      continue;
    }

    // 'n' handling: ん before consonant (not vowel/y) or at end
    if (src[i] === 'n' && i + 1 < src.length && src[i + 1] !== 'n') {
      const next = src[i + 1];
      // n followed by a non-vowel, non-y character that is a consonant => ん
      if (N_BEFORE_CONSONANT.has(next) && next !== 'y') {
        result += 'ん';
        i++;
        continue;
      }
      // 'na','ni','nu','ne','no','ny*' fall through to normal mapping
    }

    // Try longest match first
    let matched = false;
    for (const [romaji, kana] of ROMAJI_MAP) {
      if (src.startsWith(romaji, i)) {
        result += kana;
        i += romaji.length;
        matched = true;
        break;
      }
    }

    if (!matched) {
      // Trailing 'n' at end of string → ん
      if (src[i] === 'n' && i === src.length - 1) {
        result += 'ん';
        i++;
      } else {
        // Leave unconvertible character as-is
        result += src[i];
        i++;
      }
    }
  }

  return result;
}

/**
 * Convert hiragana characters in a string to katakana.
 * Non-hiragana characters pass through unchanged.
 */
export function hiraganaToKatakana(input: string): string {
  let result = '';
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    // Hiragana range: U+3041 - U+3096, katakana offset = +0x60
    if (code >= 0x3041 && code <= 0x3096) {
      result += String.fromCharCode(code + 0x60);
    } else {
      result += input[i];
    }
  }
  return result;
}

/**
 * Fuzzy match a query against a target string with Japanese awareness.
 * Returns a relevance score: 0 = no match, higher = better.
 *
 * Scoring:
 *   100 - exact match
 *    80 - prefix match (direct)
 *    60 - contains match (direct)
 *    50 - prefix match (kana-converted)
 *    40 - contains match (kana-converted)
 *     0 - no match
 */
export function fuzzyMatchJapanese(query: string, target: string): number {
  if (!query || !target) return 0;

  const q = query.toLowerCase();
  const t = target.toLowerCase();

  // Direct match (works for kanji, kana, romaji, anything)
  if (t === q) return 100;
  if (t.startsWith(q)) return 80;
  if (t.includes(q)) return 60;

  // Convert query from romaji to hiragana
  const qHira = romajiToHiragana(q);
  // Also try katakana version
  const qKata = hiraganaToKatakana(qHira);

  // If conversion produced something different, try matching
  if (qHira !== q || qKata !== q) {
    // Try hiragana
    if (t === qHira || t === qKata) return 90;
    if (t.startsWith(qHira) || t.startsWith(qKata)) return 50;
    if (t.includes(qHira) || t.includes(qKata)) return 40;
  }

  // If query is already hiragana, also try katakana and vice versa
  const qAsKata = hiraganaToKatakana(q);
  if (qAsKata !== q) {
    if (t.startsWith(qAsKata)) return 50;
    if (t.includes(qAsKata)) return 40;
  }

  return 0;
}
