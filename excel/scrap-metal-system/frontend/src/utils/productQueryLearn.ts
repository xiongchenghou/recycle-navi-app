/**
 * 品名検索の「この人はこの入力でこれを選ぶ」学習（IDEA-20261010-01）。
 *
 * <p>大王「每个操作员各自有各自己的输入习惯，所以各自算各自的」。保存先は人ごとの localStorage
 * （utils/productSelectorPrefs.ts・productPickLog.ts と同じ理由・同じキー規則）。後端には送らない。
 * 読めない・壊れた記録は空として扱う（学習が無いだけで、並びは従来のまま）。</p>
 *
 * <p>productPickLog.ts（商品 id と日時だけ・「最近よく使う」用）とは別に持つ。向こうは入力語を持たず、
 * こちらは入力語が主役で窓も長い。混ぜると「最近よく使う」の数え方が変わってしまう。</p>
 *
 * <p>入力語は {@link normalizeLearnQuery} で畳んだ形をキーにする（大小・全半角・ローマ字のゆれ・越南語の声調）。
 * 引くときは「記録した語が今の入力で始まる」ものを数える —— `tie` で選んだ記録は `t` `ti` でも効く。
 * 完全に同じ語の記録は 2 点、延長線上の語は 1 点。</p>
 */
import { normalizeRomaji, isAsciiQuery, stripTones } from './productSearchRomaji';

export const LEARN_WINDOW_DAYS = 90;
const MAX_ENTRIES = 2000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type LearnEntry = readonly [query: string, productId: number, at: number];

export function learnKey(prefsKey: string): string {
  return prefsKey.replace(':prefs:', ':qpicks:');
}

/** 記録・照会の両方で同じ畳み込みを掛ける */
export function normalizeLearnQuery(raw: string): string {
  const q = stripTones(raw.normalize('NFKC')).trim().toLowerCase();
  return isAsciiQuery(q) ? normalizeRomaji(q) : q.replace(/\s+/g, '');
}

export function parseLearnLog(raw: string | null, now: number): LearnEntry[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    const floor = now - LEARN_WINDOW_DAYS * DAY_MS;
    const out: LearnEntry[] = [];
    for (const e of v) {
      if (
        Array.isArray(e) && typeof e[0] === 'string' && e[0] && Number.isInteger(e[1]) &&
        typeof e[2] === 'number' && e[2] >= floor && e[2] <= now + DAY_MS
      ) {
        out.push([e[0], e[1], e[2]]);
      }
    }
    return out.slice(-MAX_ENTRIES);
  } catch {
    return [];
  }
}

/** 入力語が空・品名そのもの（学ぶことが無い）なら記録を増やさない */
export function appendLearn(
  entries: readonly LearnEntry[],
  query: string,
  product: { id: number; name: string },
  now: number
): LearnEntry[] {
  const q = normalizeLearnQuery(query);
  if (!q || q === normalizeLearnQuery(product.name)) return [...entries];
  const floor = now - LEARN_WINDOW_DAYS * DAY_MS;
  return [...entries.filter((e) => e[2] >= floor), [q, product.id, now] as LearnEntry].slice(-MAX_ENTRIES);
}

/** 今の入力に対する「商品 id → 学習点」。記録が無ければ空の Map */
export function learnedBoost(entries: readonly LearnEntry[], query: string, now: number): Map<number, number> {
  const out = new Map<number, number>();
  const q = normalizeLearnQuery(query);
  if (!q || entries.length === 0) return out;
  const floor = now - LEARN_WINDOW_DAYS * DAY_MS;
  for (const [eq, id, at] of entries) {
    if (at < floor || !eq.startsWith(q)) continue;
    out.set(id, (out.get(id) ?? 0) + (eq === q ? 2 : 1));
  }
  return out;
}

export function readLearnLog(key: string, now: number): LearnEntry[] {
  try {
    return parseLearnLog(localStorage.getItem(key), now);
  } catch {
    return [];
  }
}

/** 同じ画面で開いている別の部品（開単の品名欄 ↔ 商品弾窓）へ「学習が更新された」を知らせる */
export const LEARN_CHANGED_EVENT = 'qpicks:changed';

export function writeLearnLog(key: string, entries: readonly LearnEntry[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(entries));
  } catch {
    /* 書けない環境。学習を諦めるだけ */
  }
  // setState の更新関数の中から呼ばれることがあるので、通知は描画の外（マイクロタスク）で出す
  if (typeof window !== 'undefined') {
    queueMicrotask(() => window.dispatchEvent(new CustomEvent(LEARN_CHANGED_EVENT, { detail: key })));
  }
}
