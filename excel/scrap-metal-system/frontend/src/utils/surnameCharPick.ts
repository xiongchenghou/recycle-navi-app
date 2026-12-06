/**
 * 拼音 → 漢字1字、の逐字選字。
 *
 * <p><b>何のためにあるか。</b> 全量辞書(約9.8万姓)にも無い極めて稀な姓や、社名を
 * 拼音で打っているとき(`ABC商事` の `ABC` のような場合を除く)の最後の手段。
 * 一音節ずつ漢字を選んで積み上げれば、辞書に載っていない任意の名前でも
 * 理論上組み立てられる — 辞書の規模がどれだけ大きくても「載っていない姓」は
 * 必ず存在するので、この兜底が無いと候補ゼロで手が止まる場面が残る。</p>
 *
 * <p>データは姓に出現する頻度上位3000字（`scripts/generate-surname-dict.mjs` 生成、
 * `src/data/surnameChars.txt`）。約35KBと小さいので遅延読み込みはせず静的 import する。</p>
 */
import raw from '../data/surnameChars.txt?raw';
import { foldPinyin } from './pinyinFold';

export type CharCandidate = { char: string; pinyin: string };

type Row = readonly [key: string, char: string];

function parseRows(text: string): Row[] {
  const rows: Row[] = [];
  for (const line of text.split('\n')) {
    if (!line || line.startsWith('#')) continue;
    const tab = line.indexOf('\t');
    if (tab < 0) continue;
    rows.push([line.slice(0, tab), line.slice(tab + 1)]);
  }
  return rows;
}

const ROWS: Row[] = parseRows(raw);

/** 1音節(の拼音)に対する候補の漢字を複数返す。完全一致を先に、次に前方一致。 */
export function searchSurnameChars(rawInput: string, max = 12): CharCandidate[] {
  const q = foldPinyin((rawInput ?? '').trim().toLowerCase());
  if (!q || !/^[a-z]+$/.test(q)) return [];

  const exact: CharCandidate[] = [];
  const prefix: CharCandidate[] = [];
  for (const [key, char] of ROWS) {
    if (key === q) exact.push({ char, pinyin: key });
    else if (key.startsWith(q) && prefix.length < max * 3) prefix.push({ char, pinyin: key });
    if (exact.length + prefix.length >= max * 4) break; // ROWS は key 昇順なので十分集まったら打ち切れる
  }
  return [...exact, ...prefix].slice(0, max);
}

/**
 * 入力を「既に確定した漢字(々・ヶ含む)」+「まだ打っている途中の拼音」へ割る。
 * F-1(逐字選字)と F-3(下の名前の候補)が共通で使う。
 *
 * ```
 * splitKanjiPinyinTail('sibensong')   → { kanjiPrefix: '',   pinyinTail: 'sibensong' }
 * splitKanjiPinyinTail('四tailang')   → { kanjiPrefix: '四', pinyinTail: 'tailang' }
 * splitKanjiPinyinTail('田中')        → null (漢字だけ、拼音の尻尾が無い)
 * splitKanjiPinyinTail('')            → null
 * ```
 */
export function splitKanjiPinyinTail(input: string): { kanjiPrefix: string; pinyinTail: string } | null {
  const trimmed = (input ?? '').trim();
  const m = /^([一-龯々ヶ]*)([a-zA-Z]+)$/.exec(trimmed);
  if (!m) return null;
  return { kanjiPrefix: m[1], pinyinTail: m[2].toLowerCase() };
}
