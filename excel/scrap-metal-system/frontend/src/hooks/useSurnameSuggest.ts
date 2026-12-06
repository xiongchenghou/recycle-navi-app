import { useEffect, useMemo, useState } from 'react';
import { suggestSurnames, looksLikePinyin, type SurnameSuggestion } from '../utils/surnameSuggest';
import { loadFullSurnameDict, isFullSurnameDictReady, searchFullSurnames } from '../utils/surnameFullDict';
import { mergeSurnameSuggestions } from '../utils/surnameMerge';

/**
 * 拼音→日本姓氏 の候補(tier0=既存200件 + tier1=全量9.8万件)。
 *
 * <p><b>全量辞書をいつ読みに行くか。</b> 入力が拼音に見えたとき(`looksLikePinyin`)だけ。
 * 日本語入力の操作員はこのチャンク(約2MB)を一度もダウンロードしない。</p>
 *
 * <p><b>読み込み中/失敗の見え方。</b> tier1 が空のまま `mergeSurnameSuggestions` に渡るので、
 * 返り値は既存の `suggestSurnames()` の結果と1件ずつ完全に一致する
 * (=今までどおりの200件表だけで動く)。読み込みが終わった時点で自動的に候補が増える。</p>
 */
export function useSurnameSuggest(input: string, limit = 8): SurnameSuggestion[] {
  const active = looksLikePinyin(input);
  const [ready, setReady] = useState(isFullSurnameDictReady());

  useEffect(() => {
    if (!active || ready) return;
    let alive = true;
    loadFullSurnameDict().then((ok) => {
      if (alive && ok) setReady(true);
    });
    return () => {
      alive = false;
    };
    // input は effect 内で参照しないが、あえて deps に含める:
    // 読み込み失敗時(ready が false のまま)でも、次の一打鍵でこの effect が再実行され
    // また loadFullSurnameDict() を試せる(失敗後は inflight がクリアされるので冪等)。
  }, [active, ready, input]);

  return useMemo(() => {
    const tier0 = suggestSurnames(input, limit);
    const tier1 = active && ready ? searchFullSurnames(input, limit * 2) : [];
    return mergeSurnameSuggestions(input, tier0, tier1, limit);
  }, [input, limit, active, ready]);
}
