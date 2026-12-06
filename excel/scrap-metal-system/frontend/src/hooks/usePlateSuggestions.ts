import { useEffect, useState } from 'react';
import { customerApi } from '../api/customers';
import { rankPlateSuggestions, type PlateSuggestionLimits, type PlateSuggestionLists } from '../utils/plateSearch';

type Fetched = { classes?: string[]; regions?: string[] } | null;

/**
 * 控え（客ごと）。{@link PLATE_SUGGESTION_TTL_MS} を過ぎたら訊き直す —— 開単の頁は一日中開いたままなので、
 * 頁の間ずっと持つと今日使い始めた値（例 580）がいつまでも「よく使う」に上がらない（大王 2026-10-11「经常用的放前面」）。
 *
 * <p>古くなっても<b>先に古い並びを出し、裏で訊き直して届いたら差し替える</b>。古い控えを捨てて穴埋めから出し直すと、
 * iPad はほぼ客ごとに（5 分以上空くので）「穴埋め → 本物」の入れ替わりが毎回見える。訊き直しが失敗したら古い控えを残す
 * （良い並びを失って穴埋めだけに落ちない）。控えには<b>届いた答えだけ</b>を置く。</p>
 */
export const PLATE_SUGGESTION_TTL_MS = 5 * 60 * 1000;
const cache = new Map<string, { at: number; data: NonNullable<Fetched> }>();
/** 訊いている途中の口（同時に開いた 2 つが二重に訊かない） */
const inflight = new Map<string, Promise<Fetched>>();

/** 試験用 */
export function __clearPlateSuggestionCache(): void { cache.clear(); inflight.clear(); }

function refresh(key: string, load: () => Promise<Fetched>): Promise<Fetched> {
  let pending = inflight.get(key);
  if (!pending) {
    // 同期に落ちても（API の替え玉に口が無い等）画面を壊さない —— 失敗は null（古い控えはそのまま）
    pending = Promise.resolve().then(load).then((v) => v ?? null).catch(() => null)
      .then((v) => {
        inflight.delete(key);
        if (v != null) cache.set(key, { at: Date.now(), data: v });
        return v;
      });
    inflight.set(key, pending);
  }
  return pending;
}

/**
 * 車牌の「よく使う」分類番号・地域（BOARD #45）。初めての答えが来るまで・一度も取れていないときは穴埋めだけを出す。
 * 判断（並べ方・穴埋め・使えない値を捨てる）は `rankPlateSuggestions`。
 *
 * @param fetcher 答えを取りに行く口。既定は PC の `/customers/plate-suggestions`。
 *   iPad は設備資格の口（`getCounterPlateSuggestions`・店全体だけ）を渡す。並べ方は同じ 1 本。
 * @param limits 出す数。既定は 12／16。開単の車牌詳細は `PLATE_ENTRY_SUGGESTION_LIMITS`（18／20）
 */
export function usePlateSuggestions(
  customerId?: number | null,
  fetcher?: { key: string; load: () => Promise<Fetched> },
  limits?: PlateSuggestionLimits,
): PlateSuggestionLists {
  const key = fetcher ? fetcher.key : customerId != null ? String(customerId) : '-';
  const classLimit = limits?.classes;
  const regionLimit = limits?.regions;
  // 控えがあれば最初の描画からそれで出す（穴埋めを一瞬も見せない）
  const [lists, setLists] = useState<PlateSuggestionLists>(() => rankPlateSuggestions(cache.get(key)?.data ?? null, limits));
  useEffect(() => {
    let alive = true;
    const shown = classLimit != null && regionLimit != null ? { classes: classLimit, regions: regionLimit } : undefined;
    const hit = cache.get(key);
    setLists(rankPlateSuggestions(hit?.data ?? null, shown));
    if (!hit || Date.now() - hit.at >= PLATE_SUGGESTION_TTL_MS) {
      const load = () => (fetcher ? fetcher.load() : customerApi.getPlateSuggestions(customerId).then((r) => r?.data ?? null));
      void refresh(key, load).then((data) => { if (alive && data != null) setLists(rankPlateSuggestions(data, shown)); });
    }
    return () => { alive = false; };
    // fetcher は呼び出しごとに作り直され得るので key だけで張り直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, customerId, classLimit, regionLimit]);
  return lists;
}
