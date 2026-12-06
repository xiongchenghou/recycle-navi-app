/**
 * 「最近よく使う」— この人が商品選択の弾窓で**実際に選んで明細へ入れた**回数（直近 30 日の転がり窓）。
 *
 * <p>全店の出荷量ではなく<b>人ごと</b>（大王 2026-10-09 D 草稿 v5: 出荷量の多い人に引っ張られない）。
 * 保存先は既存の作法どおり人ごとの localStorage（utils/productSelectorPrefs.ts と同じ理由・同じキー規則）。
 * 同じ回数なら最後に選んだ方を先に。読めない・壊れた記録は空として扱う。</p>
 */

export const PICK_WINDOW_DAYS = 30;
export const PICK_TOP_N = 12;
const MAX_ENTRIES = 3000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type PickEntry = readonly [productId: number, at: number];

export function pickLogKey(prefsKey: string): string {
  return prefsKey.replace(':prefs:', ':picks:');
}

export function parsePickLog(raw: string | null, now: number): PickEntry[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    if (!Array.isArray(v)) return [];
    const floor = now - PICK_WINDOW_DAYS * DAY_MS;
    const out: PickEntry[] = [];
    for (const e of v) {
      if (Array.isArray(e) && Number.isInteger(e[0]) && typeof e[1] === 'number' && e[1] >= floor && e[1] <= now + DAY_MS) {
        out.push([e[0], e[1]]);
      }
    }
    return out.slice(-MAX_ENTRIES);
  } catch {
    return [];
  }
}

export function appendPick(entries: readonly PickEntry[], productId: number, now: number): PickEntry[] {
  const floor = now - PICK_WINDOW_DAYS * DAY_MS;
  return [...entries.filter((e) => e[1] >= floor), [productId, now] as PickEntry].slice(-MAX_ENTRIES);
}

export interface TopPick { productId: number; count: number }

/** 回数の多い順（同数は最近の方）。窓の外の記録は数えない */
export function topPicks(entries: readonly PickEntry[], now: number, limit = PICK_TOP_N): TopPick[] {
  const floor = now - PICK_WINDOW_DAYS * DAY_MS;
  const agg = new Map<number, { count: number; last: number }>();
  for (const [id, at] of entries) {
    if (at < floor) continue;
    const cur = agg.get(id) ?? { count: 0, last: 0 };
    agg.set(id, { count: cur.count + 1, last: Math.max(cur.last, at) });
  }
  return [...agg.entries()]
    .sort((a, b) => b[1].count - a[1].count || b[1].last - a[1].last || a[0] - b[0])
    .slice(0, limit)
    .map(([productId, v]) => ({ productId, count: v.count }));
}

export function readPickLog(key: string, now: number): PickEntry[] {
  try {
    return parsePickLog(localStorage.getItem(key), now);
  } catch {
    return [];
  }
}
export function writePickLog(key: string, entries: readonly PickEntry[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(entries));
  } catch {
    /* 書けない環境。数えるのを諦めるだけ */
  }
}
