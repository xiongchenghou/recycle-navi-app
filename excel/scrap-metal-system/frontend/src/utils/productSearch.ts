/**
 * 品名スマート検索ユーティリティ
 * 対応入力: 漢字, ひらがな, カタカナ, 日本語ローマ字, 中国語拼音, 英語
 */

import { COMPOUND_READINGS, PRODUCT_TERMS } from './productSearchDict';
import { isAsciiQuery, normalizeRomaji, stripTones } from './productSearchRomaji';

// ========== ひらがな ↔ カタカナ ==========
export function toHiragana(str: string): string {
  return str.replace(/[\u30A1-\u30F6]/g, ch =>
    String.fromCharCode(ch.charCodeAt(0) - 0x60)
  ).replace(/\u30FC/g, 'ー'); // keep long vowel mark
}

function toKatakana(str: string): string {
  return str.replace(/[\u3041-\u3096]/g, ch =>
    String.fromCharCode(ch.charCodeAt(0) + 0x60)
  );
}

// ========== かな → ローマ字 (Hepburn) ==========
const KANA_ROMAJI: [string, string][] = [
  // 拗音 (2-char combos first)
  ['きゃ','kya'],['きゅ','kyu'],['きょ','kyo'],
  ['しゃ','sha'],['しゅ','shu'],['しょ','sho'],
  ['ちゃ','cha'],['ちゅ','chu'],['ちょ','cho'],
  ['にゃ','nya'],['にゅ','nyu'],['にょ','nyo'],
  ['ひゃ','hya'],['ひゅ','hyu'],['ひょ','hyo'],
  ['みゃ','mya'],['みゅ','myu'],['みょ','myo'],
  ['りゃ','rya'],['りゅ','ryu'],['りょ','ryo'],
  ['ぎゃ','gya'],['ぎゅ','gyu'],['ぎょ','gyo'],
  ['じゃ','ja'],['じゅ','ju'],['じょ','jo'],
  ['びゃ','bya'],['びゅ','byu'],['びょ','byo'],
  ['ぴゃ','pya'],['ぴゅ','pyu'],['ぴょ','pyo'],
  // 清音
  ['あ','a'],['い','i'],['う','u'],['え','e'],['お','o'],
  ['か','ka'],['き','ki'],['く','ku'],['け','ke'],['こ','ko'],
  ['さ','sa'],['し','shi'],['す','su'],['せ','se'],['そ','so'],
  ['た','ta'],['ち','chi'],['つ','tsu'],['て','te'],['と','to'],
  ['な','na'],['に','ni'],['ぬ','nu'],['ね','ne'],['の','no'],
  ['は','ha'],['ひ','hi'],['ふ','fu'],['へ','he'],['ほ','ho'],
  ['ま','ma'],['み','mi'],['む','mu'],['め','me'],['も','mo'],
  ['や','ya'],['ゆ','yu'],['よ','yo'],
  ['ら','ra'],['り','ri'],['る','ru'],['れ','re'],['ろ','ro'],
  ['わ','wa'],['ゐ','wi'],['ゑ','we'],['を','wo'],['ん','n'],
  // 濁音・半濁音
  ['が','ga'],['ぎ','gi'],['ぐ','gu'],['げ','ge'],['ご','go'],
  ['ざ','za'],['じ','ji'],['ず','zu'],['ぜ','ze'],['ぞ','zo'],
  ['だ','da'],['ぢ','di'],['づ','du'],['で','de'],['ど','do'],
  ['ば','ba'],['び','bi'],['ぶ','bu'],['べ','be'],['ぼ','bo'],
  ['ぱ','pa'],['ぴ','pi'],['ぷ','pu'],['ぺ','pe'],['ぽ','po'],
];

function kanaToRomaji(str: string): string {
  const hira = toHiragana(str);
  let result = '';
  let i = 0;
  while (i < hira.length) {
    // っ → double next consonant
    if (hira[i] === 'っ' || hira[i] === 'ッ') {
      if (i + 1 < hira.length) {
        const nextRom = findKanaRomaji(hira, i + 1);
        if (nextRom && /^[a-z]/.test(nextRom.romaji)) {
          result += nextRom.romaji[0]; // double first consonant
        }
      }
      i++;
      continue;
    }
    // ー → repeat last vowel
    if (hira[i] === 'ー') {
      if (result.length > 0 && 'aiueo'.includes(result[result.length - 1])) {
        result += result[result.length - 1];
      }
      i++;
      continue;
    }
    const match = findKanaRomaji(hira, i);
    if (match) {
      result += match.romaji;
      i += match.len;
    } else {
      result += hira[i];
      i++;
    }
  }
  return result;
}

function findKanaRomaji(str: string, pos: number): { romaji: string; len: number } | null {
  // Try 2-char first, then 1-char
  if (pos + 1 < str.length) {
    const two = str.substring(pos, pos + 2);
    for (const [kana, rom] of KANA_ROMAJI) {
      if (kana.length === 2 && kana === two) return { romaji: rom, len: 2 };
    }
  }
  const one = str[pos];
  for (const [kana, rom] of KANA_ROMAJI) {
    if (kana.length === 1 && kana === one) return { romaji: rom, len: 1 };
  }
  return null;
}

// ========== 漢字辞書: 日本語読み + 中国語拼音 ==========
// 金属リサイクル業界で使われる漢字を網羅
const KANJI_DICT: Record<string, { ja: string[]; zh: string[] }> = {
  // 金属
  '銅': { ja: ['どう'], zh: ['tong'] },
  '鉄': { ja: ['てつ'], zh: ['tie'] },
  '鋼': { ja: ['こう'], zh: ['gang'] },
  '鉛': { ja: ['えん','なまり'], zh: ['qian'] },
  '錫': { ja: ['すず'], zh: ['xi'] },
  '亜': { ja: ['あ'], zh: ['ya'] },
  '金': { ja: ['きん','かね'], zh: ['jin'] },
  '銀': { ja: ['ぎん'], zh: ['yin'] },
  '砲': { ja: ['ほう'], zh: ['pao'] },
  '鋳': { ja: ['ちゅう','い'], zh: ['zhu'] },
  '鍮': { ja: ['ちゅう'], zh: ['tou'] },
  '釜': { ja: ['かま'], zh: ['fu'] },
  // 状態・品質
  '真': { ja: ['しん','ま'], zh: ['zhen'] },
  '赤': { ja: ['あか'], zh: ['chi','hong'] },
  '白': { ja: ['しろ','はく'], zh: ['bai'] },
  '黒': { ja: ['くろ'], zh: ['hei'] },
  '上': { ja: ['じょう','うえ'], zh: ['shang'] },
  '下': { ja: ['げ','した'], zh: ['xia'] },
  '大': { ja: ['だい','おお'], zh: ['da'] },
  '小': { ja: ['しょう','こ'], zh: ['xiao'] },
  '新': { ja: ['しん'], zh: ['xin'] },
  '古': { ja: ['ふる','こ'], zh: ['gu'] },
  '純': { ja: ['じゅん'], zh: ['chun'] },
  '硬': { ja: ['こう','かた'], zh: ['ying'] },
  '軟': { ja: ['なん','やわ'], zh: ['ruan'] },
  '重': { ja: ['じゅう','おも'], zh: ['zhong'] },
  '軽': { ja: ['けい','かる'], zh: ['qing'] },
  '厚': { ja: ['あつ','こう'], zh: ['hou'] },
  '薄': { ja: ['うす','はく'], zh: ['bao'] },
  '太': { ja: ['ふと','たい'], zh: ['tai'] },
  '細': { ja: ['ほそ','さい'], zh: ['xi'] },
  '高': { ja: ['こう','たか'], zh: ['gao'] },
  '良': { ja: ['りょう','よ'], zh: ['liang'] },
  '特': { ja: ['とく'], zh: ['te'] },
  '長': { ja: ['ちょう','なが'], zh: ['chang'] },
  // 形状・部品
  '線': { ja: ['せん'], zh: ['xian'] },
  '板': { ja: ['いた','ばん'], zh: ['ban'] },
  '管': { ja: ['かん','くだ'], zh: ['guan'] },
  '棒': { ja: ['ぼう'], zh: ['bang'] },
  '缶': { ja: ['かん'], zh: ['guan'] },
  '瓶': { ja: ['びん'], zh: ['ping'] },
  '皮': { ja: ['かわ','ひ'], zh: ['pi'] },
  '丸': { ja: ['まる'], zh: ['wan'] },
  '角': { ja: ['かく','かど'], zh: ['jiao'] },
  '塊': { ja: ['かたまり'], zh: ['kuai'] },
  '片': { ja: ['かた','へん'], zh: ['pian'] },
  '尺': { ja: ['しゃく'], zh: ['chi'] },
  // 分類・処理
  '雑': { ja: ['ざつ','ざっ'], zh: ['za'] },
  '品': { ja: ['ひん','しな'], zh: ['pin'] },
  '類': { ja: ['るい'], zh: ['lei'] },
  '物': { ja: ['もの','ぶつ'], zh: ['wu'] },
  '屑': { ja: ['くず'], zh: ['xie'] },
  '材': { ja: ['ざい'], zh: ['cai'] },
  '込': { ja: ['こみ','こ'], zh: ['jin'] },
  '付': { ja: ['つき','ふ'], zh: ['fu'] },
  '有': { ja: ['ゆう','あ'], zh: ['you'] },
  '無': { ja: ['む','な'], zh: ['wu'] },
  '入': { ja: ['いり','にゅう'], zh: ['ru'] },
  '切': { ja: ['きり','せつ'], zh: ['qie'] },
  '混': { ja: ['こん'], zh: ['hun'] },
  '合': { ja: ['ごう','あ'], zh: ['he'] },
  '分': { ja: ['ぶん','わけ'], zh: ['fen'] },
  '別': { ja: ['べつ'], zh: ['bie'] },
  '丹': { ja: ['たん','に'], zh: ['dan'] },
  // 機器・設備
  '家': { ja: ['か','いえ'], zh: ['jia'] },
  '電': { ja: ['でん'], zh: ['dian'] },
  '機': { ja: ['き'], zh: ['ji'] },
  '器': { ja: ['き'], zh: ['qi'] },
  '給': { ja: ['きゅう'], zh: ['gei','ji'] },
  '湯': { ja: ['とう','ゆ'], zh: ['tang'] },
  '工': { ja: ['こう'], zh: ['gong'] },
  '業': { ja: ['ぎょう'], zh: ['ye'] },
  '動': { ja: ['どう'], zh: ['dong'] },
  '具': { ja: ['ぐ'], zh: ['ju'] },
  '空': { ja: ['くう','そら'], zh: ['kong'] },
  '車': { ja: ['くるま','しゃ'], zh: ['che'] },
  '廃': { ja: ['はい'], zh: ['fei'] },
  // その他
  '本': { ja: ['ほん','もと'], zh: ['ben'] },
  '一': { ja: ['いち','いっ'], zh: ['yi'] },
  '二': { ja: ['に'], zh: ['er'] },
  '三': { ja: ['さん'], zh: ['san'] },
  '四': { ja: ['し','よん'], zh: ['si'] },
  '五': { ja: ['ご'], zh: ['wu'] },
  '六': { ja: ['ろく'], zh: ['liu'] },
  '七': { ja: ['しち','なな'], zh: ['qi'] },
  '八': { ja: ['はち'], zh: ['ba'] },
  '九': { ja: ['きゅう','く'], zh: ['jiu'] },
  '十': { ja: ['じゅう'], zh: ['shi'] },
  '百': { ja: ['ひゃく'], zh: ['bai'] },
  '率': { ja: ['りつ'], zh: ['lv'] },
  '被': { ja: ['ひ'], zh: ['bei'] },
  '覆': { ja: ['ふく'], zh: ['fu'] },
  '解': { ja: ['かい'], zh: ['jie'] },
  '体': { ja: ['たい'], zh: ['ti'] },
  '色': { ja: ['いろ','しょく'], zh: ['se'] },
  '級': { ja: ['きゅう'], zh: ['ji'] },
  '号': { ja: ['ごう'], zh: ['hao'] },
  '以': { ja: ['い'], zh: ['yi'] },
};

// ========== カタカナ外来語 → 英語 ==========
const KATAKANA_ENGLISH: Record<string, string[]> = {
  'アルミ': ['arumi', 'aluminum', 'aluminium', 'al', 'lv'],
  'ステンレス': ['sutenresu', 'stainless', 'sus', 'buxiugang'],
  'モーター': ['mootaa', 'motor', 'madianji'],
  'バッテリー': ['batterii', 'battery', 'dianchi'],
  'ケーブル': ['keeburu', 'cable', 'dianlan'],
  'トランス': ['toransu', 'transformer', 'bianyaqi'],
  'コンプレッサー': ['konpuressaa', 'compressor', 'yasuoji'],
  'ラジエーター': ['rajeetaa', 'radiator', 'sanreqi'],
  'ブレーカー': ['bureekaa', 'breaker', 'duanluqi'],
  'ガス': ['gasu', 'gas', 'qi'],
  'メーター': ['meetaa', 'meter', 'jiliang'],
  'ガラ': ['gara', 'scrap'],
  'サッシ': ['sasshi', 'sash', 'menchuang'],
  'ホイール': ['hoiiru', 'wheel', 'lungu'],
  'タイヤ': ['taiya', 'tire', 'tyre', 'luntai'],
  'パイプ': ['paipu', 'pipe', 'guanzi'],
  'プラスチック': ['purasuchikku', 'plastic', 'suliao'],
  'コイル': ['koiru', 'coil', 'xianjuan'],
  'タンク': ['tanku', 'tank', 'shuixiang'],
  'メッキ': ['mekki', 'plating', 'dujin'],
  'インチ': ['inchi', 'inch', 'cun'],
  'ピカ': ['pika', 'bright', 'shiny', 'guang'],
  'ジエーター': ['jietaa'],
};

// ========== 検索インデックス構築 ==========

/** 品名 1 件ぶんの索引。`flat` は従来の `|` 区切り全文、残りは順位付けと首字母検索用 */
interface SearchEntry {
  flat: string;
  /** 前方一致の判定に使う「通し読み」（ローマ字・拼音・英語・越南語。小文字・声調抜き） */
  readings: string[];
  /** 英語・越南語の訳語の通し読み（母語の読みより一段下げて順位付けする） */
  transReadings: string[];
  normTransReadings: string[];
  /** `readings` を normalizeRomaji で畳んだ形をつないだ全文（ゆれ吸収の部分一致用） */
  norm: string;
  normReadings: string[];
  /** 首字母（拼音・日本語・英語・越南語）。`szp` `jzp` `ktk` */
  initials: string[];
}

const entryCache = new Map<string, SearchEntry>();

const SMALL_OR_LONG = 'ゃゅょぁぃぅぇぉっー';

/** かなの 1 モーラ目のローマ字頭文字（小書き・促音・長音は前に付くので数えない）。ん は n */
function kanaInitials(hira: string): string {
  let out = '';
  for (const ch of hira) {
    if (SMALL_OR_LONG.includes(ch)) continue;
    const r = kanaToRomaji(ch);
    if (/^[a-z]/.test(r)) out += r[0];
  }
  return out;
}

interface ReadingUnit { ja: string; zh: string; kind: 'kanji' | 'kana' | 'ascii' }

/**
 * 品名を「読みの単位」に割る。漢字は 1 字 1 単位（複合語は COMPOUND_READINGS を優先）、
 * かなは 1 字ずつ、ASCII 英数字はそのまま。括弧の中・記号は単位にしない（首字母に混ぜない）。
 * `full` は通し読み用: 括弧の中も記号も読みに残す（従来の索引と同じ範囲）。
 */
function readingUnits(name: string, full = false, compound = true): ReadingUnit[] {
  const units: ReadingUnit[] = [];
  const chars = [...name];
  let depth = 0;
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (!full) {
      if (ch === '（' || ch === '(') { depth++; continue; }
      if (ch === '）' || ch === ')') { depth = Math.max(0, depth - 1); continue; }
      if (depth > 0) continue;
    }
    // 複合語（長いものから）
    let matchedCompound = false;
    for (const [word, readings] of compound ? Object.entries(COMPOUND_READINGS) : []) {
      const w = [...word];
      if (chars.slice(i, i + w.length).join('') === word) {
        w.forEach((c, k) => {
          const zh = KANJI_DICT[c]?.zh[0] ?? '';
          units.push({ ja: readings[k], zh, kind: 'kanji' });
        });
        i += w.length - 1;
        matchedCompound = true;
        break;
      }
    }
    if (matchedCompound) continue;
    const entry = KANJI_DICT[ch];
    if (entry) { units.push({ ja: entry.ja[0], zh: entry.zh[0], kind: 'kanji' }); continue; }
    if (/[ぁ-ゖァ-ヶー]/.test(ch)) {
      const h = toHiragana(ch);
      units.push({ ja: h, zh: kanaToRomaji(h), kind: 'kana' });
      continue;
    }
    if (/[A-Za-z0-9]/.test(ch)) units.push({ ja: ch.toLowerCase(), zh: ch.toLowerCase(), kind: 'ascii' });
    else if (full) units.push({ ja: ch, zh: ch, kind: 'ascii' });
  }
  return units;
}

function buildEntry(name: string): SearchEntry {
  const parts: string[] = [name];
  const readings: string[] = [];
  const initials: string[] = [];
  const transReadings: string[] = [];

  // ひらがな・カタカナ変換
  parts.push(toHiragana(name));
  parts.push(toKatakana(name));

  // カタカナ部分のローマ字
  const hiraganaName = toHiragana(name);
  const romaji = kanaToRomaji(hiraganaName);
  if (romaji !== hiraganaName) parts.push(romaji);

  // 漢字部分の日本語読み(primary) → ひらがな → ローマ字（複合語は COMPOUND_READINGS）
  const fullUnits = readingUnits(name, true);
  const jaReading = fullUnits.map((u) => u.ja).join('');
  const zhReading = fullUnits.map((u) => u.zh).join('');
  const units = readingUnits(name);
  parts.push(jaReading);
  // 複合語の読みを置き換えた場合も、字ごとの辞書読み（zatsuhin など従来の綴り）を別名として残す
  if (Object.keys(COMPOUND_READINGS).some((w) => name.includes(w))) {
    const plainFull = readingUnits(name, true, false);
    const plainJa = plainFull.map((u) => u.ja).join('');
    parts.push(plainJa, kanaToRomaji(plainJa));
    const plainCore = readingUnits(name, false, false).map((u) => u.ja).join('');
    readings.push(kanaToRomaji(plainCore));
  }
  const jaRomaji = kanaToRomaji(jaReading);
  parts.push(jaRomaji);
  parts.push(zhReading);
  // 前方一致用の通し読みは括弧の中を除いた単位から作る（括弧書きの付物・数字で前方が崩れない）
  const jaCore = units.map((u) => u.ja).join('');
  readings.push(kanaToRomaji(jaCore), units.map((u) => u.zh).join(''));
  // 促音を落とした読み（`jouzapin`＝上雑品。打つ人は っ を数えないことが多い）
  if (/[っッ]/.test(jaReading)) {
    const noSokuon = kanaToRomaji(jaReading.replace(/[っッ]/g, ''));
    parts.push(noSokuon);
    readings.push(kanaToRomaji(jaCore.replace(/[っッ]/g, '')));
  }
  // 首字母: 日本語（各単位の頭）と拼音（漢字は拼音の頭、かなはローマ字の頭）
  // 漢字は 1 字 = 1 単位なので読みの頭 1 文字（きゅう は k。う を数えない）。かなは 1 字ずつ。
  const jaInit = units
    .map((u) => (u.kind === 'ascii' ? u.ja : u.kind === 'kanji' ? kanaToRomaji(u.ja)[0] ?? '' : kanaInitials(u.ja)))
    .join('');
  const zhInit = units.map((u) => (u.kind === 'kana' ? kanaInitials(u.ja) : u.kind === 'ascii' ? u.zh : u.zh[0] ?? '')).join('');
  if (jaInit) initials.push(jaInit);
  if (zhInit) initials.push(zhInit);

  // 漢字の全読み(個別)を追加 → 部分一致用
  for (const ch of name) {
    const entry = KANJI_DICT[ch];
    if (entry) {
      entry.ja.forEach(r => {
        parts.push(r);
        parts.push(kanaToRomaji(r));
      });
      entry.zh.forEach(r => parts.push(r));
    }
  }

  // カタカナ外来語の英語・拼音対応
  for (const [kata, aliases] of Object.entries(KATAKANA_ENGLISH)) {
    if (name.includes(kata) || toKatakana(name).includes(kata)) {
      parts.push(...aliases);
    }
  }

  // 英語・越南語（辞書。越南語は声調を外した形も入れる）
  const kataName = toKatakana(name);
  for (const t of PRODUCT_TERMS) {
    if (!t.jp.some((frag) => name.includes(frag) || kataName.includes(frag))) continue;
    for (const term of [...t.en, ...t.vi]) {
      const plain = stripTones(term).toLowerCase();
      parts.push(term.toLowerCase(), plain);
      transReadings.push(plain);
      const words = plain.split(/\s+/).filter(Boolean);
      if (words.length > 1) initials.push(words.map((w) => w[0]).join(''));
    }
  }

  // 括弧内テキストも含める
  const parenMatch = name.match(/[（(](.+?)[）)]/);
  if (parenMatch) {
    parts.push(toHiragana(parenMatch[1]));
    parts.push(kanaToRomaji(toHiragana(parenMatch[1])));
  }

  const flat = [...new Set(parts)].map(p => p.toLowerCase()).join('|');
  const asciiReadings = [...new Set(readings.map((r) => r.toLowerCase()).filter((r) => r && isAsciiQuery(r)))];
  const normReadings = asciiReadings.map(normalizeRomaji);
  const asciiTrans = [...new Set(transReadings.filter((r) => r && isAsciiQuery(r)))];
  const normTrans = asciiTrans.map(normalizeRomaji);
  return {
    flat,
    readings: asciiReadings,
    transReadings: asciiTrans,
    normTransReadings: normTrans,
    norm: [...normReadings, ...normTrans].join('|'),
    normReadings,
    initials: [...new Set(initials.map((i) => i.toLowerCase()))],
  };
}

function getEntry(name: string): SearchEntry {
  let e = entryCache.get(name);
  if (!e) { e = buildEntry(name); entryCache.set(name, e); }
  return e;
}

/**
 * 商品名から検索インデックス文字列を構築
 * 含む: 原文, ひらがな, カタカナ, ローマ字, 中国語拼音, 英語, 越南語
 */
export function buildSearchIndex(name: string): string {
  return getEntry(name).flat;
}

/** 検索語をローマ字・拼音・英語・越南語として扱うための形（声調抜き・小文字・ゆれ吸収）。ASCII でなければ null */
function asciiForms(q: string): { plain: string; norm: string } | null {
  const plain = stripTones(q).toLowerCase();
  if (!plain || !isAsciiQuery(plain)) return null;
  return { plain, norm: normalizeRomaji(plain) };
}

/**
 * クエリと商品名のマッチング
 * ユーザーの入力をあらゆる表記で正規化し、インデックスと照合
 */
export function matchProduct(productName: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return false;

  const entry = getEntry(productName);
  const index = entry.flat;

  // そのまま一致
  if (index.includes(q)) return true;

  // ひらがな化して一致
  const qH = toHiragana(q);
  if (index.includes(qH)) return true;

  // カタカナ化して一致
  const qK = toKatakana(q).toLowerCase();
  if (index.includes(qK)) return true;

  // ローマ字化して一致 (入力がかなの場合)
  const qR = kanaToRomaji(qH);
  if (qR !== qH && index.includes(qR)) return true;

  // 声調抜き・ローマ字ゆれ・首字母（拼音／日本語／英語／越南語）
  const a = asciiForms(q);
  if (a) {
    if (a.plain !== q && index.includes(a.plain)) return true;
    if (a.norm && entry.norm.includes(a.norm)) return true;
    if (a.plain.length >= 2 && entry.initials.some((i) => i.startsWith(a.plain))) return true;
  }

  return false;
}

/**
 * マッチスコア計算 (ソート用)
 * 高い = より良いマッチ
 */
export function matchScore(productName: string, query: string): number {
  const q = query.trim().toLowerCase();
  if (!q) return 0;
  const nameLower = productName.toLowerCase();

  // Exact match → highest
  if (nameLower === q) return 100;

  // Starts with query → very high
  if (nameLower.startsWith(q)) return 90;

  // Contains query directly → high
  if (nameLower.includes(q)) return 80;

  // Check hiragana/katakana start
  const qH = toHiragana(q);
  const nameH = toHiragana(productName).toLowerCase();
  if (nameH.startsWith(qH)) return 75;
  if (nameH.includes(qH)) return 70;

  // 首字母の完全一致 / 通し読みの前方一致（拼音・ローマ字・英語・越南語）
  const entry = getEntry(productName);
  const a = asciiForms(q);
  if (a) {
    if (a.plain.length >= 2 && entry.initials.includes(a.plain)) return 65;
    if (entry.readings.some((r) => r.startsWith(a.plain))) return 60;
    if (a.plain.length >= 2 && entry.initials.some((i) => i.startsWith(a.plain))) return 58;
    if (entry.transReadings.some((r) => r.startsWith(a.plain))) return 57;
    if (a.norm && entry.normReadings.some((r) => r.startsWith(a.norm))) return 55;
    if (a.norm && entry.normTransReadings.some((r) => r.startsWith(a.norm))) return 54;
  }

  // Romaji/pinyin match (weaker)
  const index = entry.flat;
  if (index.includes(q) || index.includes(qH)) return 50;
  if (a && a.norm && entry.norm.includes(a.norm)) return 48;
  const qR = kanaToRomaji(qH);
  if (qR !== qH && index.includes(qR)) return 45;
  if (a && a.plain !== q && index.includes(a.plain)) return 44;

  return 0;
}

/** ★お気に入り加点の材料（useFavoriteStore の favoriteIds / useCount をそのまま渡す） */
export interface FavoriteBoost {
  ids: ReadonlySet<number>;
  useCount: ReadonlyMap<number, number>;
}

/**
 * 品名検索の**唯一の順位付け**。入力欄の候補（SlipForm）と商品選択の弾窓が同じ物を使う。
 * 順: matchScore の高い順 → ★お気に入り → ★の使用回数 → 五十音。
 * `excludeExact` は入力欄用 —— 打ち終えた名前そのものを候補に出さない。弾窓は出す。
 */
/** 学習は「同じ档」の中だけで効く（完全一致 100 は独立の档、あとは 10 点刻み）。品名そのものの一致を過去の選択が追い越さない */
function matchTier(score: number): number {
  return score >= 100 ? 100 : Math.floor(score / 10) * 10;
}

/** a が b より厳密に良いか（rankProductMatches と同じ口径: 档 → 学習 → 得点）。分類をまたいで「Enter の的」を選ぶ弾窓が使う */
export function isBetterMatch(a: { score: number; learn: number }, b: { score: number; learn: number }): boolean {
  const ta = matchTier(a.score);
  const tb = matchTier(b.score);
  if (ta !== tb) return ta > tb;
  if (a.learn !== b.learn) return a.learn > b.learn;
  return a.score > b.score;
}

export function rankProductMatches<T extends { id: number; name: string }>(
  products: readonly T[],
  query: string,
  fav?: FavoriteBoost,
  opts: { excludeExact?: boolean; limit?: number; learned?: ReadonlyMap<number, number> } = {}
): T[] {
  const input = query.trim();
  if (!input) return [];
  const lower = input.toLowerCase();
  const scored: { p: T; score: number; learn: number }[] = [];
  for (const p of products) {
    if (opts.excludeExact && p.name.toLowerCase() === lower) continue;
    if (!matchProduct(p.name, input)) continue;
    scored.push({ p, score: matchScore(p.name, input), learn: opts.learned?.get(p.id) ?? 0 });
  }
  // 学習は「同じ档」の中だけで効く（完全一致 100 は独立の档、あとは 10 点刻み）。
  // 品名そのものの一致を、過去の選択が追い越すことはない。
  const tier = matchTier;
  scored.sort((x, y) => {
    const tx = tier(x.score);
    const ty = tier(y.score);
    if (tx !== ty) return ty - tx;
    if (x.learn !== y.learn) return y.learn - x.learn;
    if (x.score !== y.score) return y.score - x.score;
    const aFav = fav?.ids.has(x.p.id) ? 1 : 0;
    const bFav = fav?.ids.has(y.p.id) ? 1 : 0;
    if (aFav !== bFav) return bFav - aFav;
    if (aFav && bFav) {
      const aCount = fav?.useCount.get(x.p.id) || 0;
      const bCount = fav?.useCount.get(y.p.id) || 0;
      if (aCount !== bCount) return bCount - aCount;
    }
    return x.p.name.localeCompare(y.p.name, 'ja');
  });
  const matched = scored.map((e) => e.p);
  return opts.limit ? matched.slice(0, opts.limit) : matched;
}

/** 品名のうち、入力がそのまま当たった範囲（無ければ null = かな・ローマ字経由の一致） */
export function matchHighlightRange(name: string, query: string): [number, number] | null {
  const q = query.trim().toLowerCase();
  if (!q) return null;
  const at = name.toLowerCase().indexOf(q);
  return at < 0 ? null : [at, at + q.length];
}
