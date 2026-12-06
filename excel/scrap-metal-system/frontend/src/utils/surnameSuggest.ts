/**
 * 拼音から日本の名字を引く。
 *
 * <p>日本語入力を持たない操作員が、車で来た新規のお客さんを
 * その場で<b>正しい字</b>で登録できるようにするためのもの。
 * `dubian` と打てば「渡辺」が候補に出る。</p>
 *
 * <p><b>なぜ字が正しいことが重要か。</b> 顧客は名前の完全一致で引き当てられ、
 * 見つからなければ<b>自動で新規作成される</b>。中国語入力の「渡边」で登録すると、
 * 既存の「渡辺」さんとは別人として増える（V32 で実際に本番で起きた）。
 * さらに Kuromoji は「渡边」を読めず、<b>「わたり」という誤ったふりがな</b>を作る。</p>
 */

import { SURNAMES, type SurnameEntry } from './japaneseSurnames';

export type SurnameSuggestion = {
  /** 入力欄に入れる漢字 */
  kanji: string;
  /** そのまま ふりがな欄へ回せる読み */
  kana: string;
  /** 一致した拼音（画面に薄く出して、なぜ出たかを見せる用） */
  pinyin: string;
};

/** 拼音として扱えるのは半角英字だけ。日本語が混ざっていれば通常の顧客検索の仕事 */
const PINYIN_ONLY = /^[a-z]+$/;

const toEntry = ([kanji, kana, pinyin]: SurnameEntry): SurnameSuggestion => ({ kanji, kana, pinyin });

/**
 * 拼音の前方一致で名字候補を返す。
 *
 * ```
 * suggestSurnames('dubian')  → [渡辺]
 * suggestSurnames('du')      → [渡辺, 渡部]        (前方一致)
 * suggestSurnames('shichuan')→ [石川, 市川]        (同じ拼音の姓は両方出す)
 * suggestSurnames('田中')    → []                  (日本語なら普通の検索の仕事)
 * ```
 *
 * <p>完全一致を先に、そのあとは表の並び（＝多い順）を保つ。
 * 「dubian と打ちきったのに渡部が上」では困るため。</p>
 */
export function suggestSurnames(input: string, limit = 8): SurnameSuggestion[] {
  const q = (input ?? '').trim().toLowerCase();
  // 1文字だと候補が広すぎて選ぶより打つほうが速い
  if (q.length < 2 || !PINYIN_ONLY.test(q)) return [];

  const exact: SurnameSuggestion[] = [];
  const prefix: SurnameSuggestion[] = [];

  for (const e of SURNAMES) {
    const p = e[2];
    if (p === q) exact.push(toEntry(e));
    else if (p.startsWith(q)) prefix.push(toEntry(e));
    if (exact.length + prefix.length >= limit * 3) break; // 十分集まったら打ち切る
  }

  return [...exact, ...prefix].slice(0, limit);
}

/**
 * 入力が「拼音を打っている最中」に見えるか。
 *
 * <p>候補欄を出すかどうかの判定に使う。顧客名は日本語なので、
 * <b>半角英字だけ</b>を打っている間は「まだ変換していない拼音」とみなせる。
 * ただし英語社名（`ABC商事` の `ABC`）もあり得るので、
 * <b>候補が実際に見つかったときだけ</b>出すこと。</p>
 */
export function looksLikePinyin(input: string): boolean {
  const q = (input ?? '').trim().toLowerCase();
  return q.length >= 2 && PINYIN_ONLY.test(q);
}
