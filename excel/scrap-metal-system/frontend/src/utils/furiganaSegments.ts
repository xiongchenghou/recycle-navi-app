/**
 * 顧客名のふりがなを「読みが要る区間」だけに割り当てる。
 *
 * 後端の `name_kana` は Kuromoji が名前**全体**をひらがなへ倒したもので、
 * 元から片仮名の部分にも読みが付く（「（株）クラフト」→「かぶしきがいしゃくらふと」）。
 * これは仕様どおりの動作で、しかも `name_kana` は検索にも使われている
 * （`name_kana LIKE '%keyword%'` が後端に4箇所）ため**データ側は直せない**。
 * そこで表示のときだけ、元から仮名の区間を剥がして対応を取り直す。
 *
 * 「クラフト」のように元から読める区間はアンカーになる。
 * それを読み文字列の中から見つけて切ると、前後の漢字区間へ読みが配れる。
 */

import { toHiragana } from './productSearch';

export type FuriganaSegment = {
  /** 表示する文字列 */
  text: string;
  /** その上に乗せる読み。元から仮名の区間には付かない */
  kana?: string;
};

/**
 * 平仮名・片仮名・長音符・中黒 — 読みを付ける必要が無い文字。
 *
 * ⚠️ 「ゕゖヵヶ」は**わざと外している**。「緑ヶ丘」は「みどりがおか」と読み、
 * 字面の「ヶ」に対応する仮名は読みの中に現れない。アンカーにすると必ず外れて
 * 名前まるごと諦めることになるので、漢字と同じ「読みが要る側」に入れる。
 * こうしておくと「緑ヶ丘クラフト」で「クラフト」だけは正しく剥がせる。
 * 「ヷヸヹヺ」も後端だけが特別扱いしていて前端の変換に無いので外す（極めて稀）。
 */
const KANA_CHAR = /[ぁ-ゔァ-ヴー・]/;

/** 中黒は Kuromoji の読みに出てこないので、アンカー照合の前に落とす */
const NAKAGURO = /・/g;

const isKanaChar = (ch: string): boolean => KANA_CHAR.test(ch);

type NamePart = { text: string; isKana: boolean };

/** 名前を「仮名だけの区間」と「それ以外の区間」へ交互に切る */
function splitByKana(name: string): NamePart[] {
  const parts: NamePart[] = [];
  for (const ch of name) {
    const kana = isKanaChar(ch);
    const last = parts[parts.length - 1];
    if (last && last.isKana === kana) last.text += ch;
    else parts.push({ text: ch, isKana: kana });
  }
  return parts;
}

/** アンカー照合用の正規化 — 片仮名を平仮名へ倒し、中黒を落とす */
const anchorKey = (s: string): string => toHiragana(s).replace(NAKAGURO, '');

/**
 * 仮名区間をアンカーにして読みを切り分ける。
 * 少しでも辻褄が合わなければ **null を返して呼び出し元に諦めさせる** —
 * Kuromoji の読みは字面と一致しないことがあり（「ヶ丘」→「がおか」等）、
 * 間違った対応を見せるより全体に1つ付けたほうが安全。
 */
function tryAnchorSplit(parts: NamePart[], kana: string): FuriganaSegment[] | null {
  const out: FuriganaSegment[] = [];
  let cursor = 0;

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];

    if (!part.isKana) {
      out.push({ text: part.text });   // 読みは次のアンカー（か末尾）で埋める
      continue;
    }

    const needle = anchorKey(part.text);
    if (!needle) {                      // 中黒だけの区間など
      out.push({ text: part.text });
      continue;
    }

    // 端のアンカーは端に固定する。左から貪欲に探すと
    // 「ク金属ク」/「くきんぞくく」で末尾の「く」を手前に当ててしまい、
    // 「金属」の読みが「きんぞ」に削れる。
    let at: number;
    if (i === 0) {
      at = kana.startsWith(needle) ? 0 : -1;
    } else if (i === parts.length - 1) {
      const tail = kana.length - needle.length;
      at = tail >= cursor && kana.endsWith(needle) ? tail : -1;
    } else {
      at = kana.indexOf(needle, cursor);
    }
    if (at < cursor) return null;       // 見つからない／位置が手前すぎる

    const before = kana.slice(cursor, at);
    const prev = parts[i - 1];
    if (prev && !prev.isKana) {
      if (!before) return null;         // 漢字区間なのに読みが空
      out[out.length - 1].kana = before;
    } else if (before) {
      return null;                      // 行き場のない読みが余った
    }

    out.push({ text: part.text });
    cursor = at + needle.length;
  }

  const rest = kana.slice(cursor);
  const last = parts[parts.length - 1];
  if (last && !last.isKana) {
    if (!rest) return null;             // 末尾の漢字区間に読みが無い
    out[out.length - 1].kana = rest;
  } else if (rest) {
    return null;                        // 読みが余った
  }

  return out;
}

/**
 * 名前と読みを、表示用の分節へ切る。
 *
 * ```
 * splitFurigana('（株）クラフト', 'かぶしきがいしゃくらふと')
 *   → [{ text:'（株）', kana:'かぶしきがいしゃ' }, { text:'クラフト' }]
 * splitFurigana('柳沢', 'やなぎさわ')
 *   → [{ text:'柳沢', kana:'やなぎさわ' }]
 * ```
 *
 * 切り分けに少しでも無理があれば、名前全体に読みを1つ付けた形へ落とす。
 */
export function splitFurigana(name: string, kana: string | null | undefined): FuriganaSegment[] {
  const n = name ?? '';
  const k = (kana ?? '').trim();

  if (!n) return [];
  if (!k) return [{ text: n }];

  const parts = splitByKana(n);

  // 元から全部読める → 注音しない
  if (parts.every((p) => p.isKana)) return [{ text: n }];
  // アンカーが1つも無い → 全体に1つ
  if (parts.every((p) => !p.isKana)) return [{ text: n, kana: k }];

  return tryAnchorSplit(parts, k) ?? [{ text: n, kana: k }];
}
