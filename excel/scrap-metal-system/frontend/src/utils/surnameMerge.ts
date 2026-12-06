/**
 * tier0(既存200件・同期即時)と tier1(全量9.8万件・遅延読み込み)を1本の候補列へ合流する。
 *
 * <p>並び: tier0完全一致 &gt; tier1完全一致 &gt; tier0前方一致 &gt; tier1前方一致。
 * 同じ漢字が両階層に出たら先に来た方(=より上位の桶)を残す。</p>
 *
 * <p>⚠️ <b>tier1 が空(辞書が未読み込み/読み込み失敗)のとき、出力は既存の
 * `suggestSurnames()` の結果と1件ずつ完全に一致しなければならない。</b>
 * これが「読み込み中や失敗時は今までどおり」という契約そのもの — 崩れると、
 * 辞書が読めない環境(オフライン・低速回線)で候補が今までと違う形で出る。</p>
 */

import type { SurnameSuggestion } from './surnameSuggest';
import { foldPinyin } from './pinyinFold';

export function mergeSurnameSuggestions(
  rawInput: string,
  tier0: readonly SurnameSuggestion[],
  tier1: readonly SurnameSuggestion[],
  limit = 8
): SurnameSuggestion[] {
  // tier0(既存200件表)の pinyin は素の拼音。tier1(全量索引)の pinyin は
  // 検索キーそのもの(=あいまい音を折り畳んだ形)を持つ(surnameFullDict.ts の設計)。
  // 完全一致の判定はそれぞれの土俵の言葉で行う必要がある。
  const q = (rawInput ?? '').trim().toLowerCase();
  const foldedQ = foldPinyin(q);

  const tier0Exact = tier0.filter((s) => s.pinyin === q);
  const tier0Prefix = tier0.filter((s) => s.pinyin !== q);
  const tier1Exact = tier1.filter((s) => s.pinyin === foldedQ);
  const tier1Prefix = tier1.filter((s) => s.pinyin !== foldedQ);

  const seen = new Set<string>();
  const out: SurnameSuggestion[] = [];
  for (const s of [...tier0Exact, ...tier1Exact, ...tier0Prefix, ...tier1Prefix]) {
    if (seen.has(s.kanji)) continue;
    seen.add(s.kanji);
    out.push(s);
    if (out.length >= limit) break;
  }
  return out;
}
