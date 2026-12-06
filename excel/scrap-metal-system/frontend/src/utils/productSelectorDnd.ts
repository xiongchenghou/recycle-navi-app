/**
 * 商品選択の並べ替え —— 「何を掴んで、どこへ落としたか」の判断だけを持つ純関数。
 *
 * <h2>なぜ切り出すか</h2>
 * この画面の判断を `handleDragEnd` の中に書くと、**描画テストからしか触れない**。
 * dnd-kit の並べ替えは jsdom では動かない（版面が無く `getBoundingClientRect` が
 * すべて 0 を返すので、衝突判定が成立しない）ので、実質**誰も守れない**判断になる。
 * このリポジトリの規則どおり、判断は純関数へ出してここで釘を刺す。
 *
 * <h2>id の形</h2>
 * - 分類ブロック: 分類名そのもの（`'鉄類'`）
 * - 品目: `'prod-<id>'`
 * - ★列の品目: `'pin-<id>'` —— **右側と同じ品目が並ぶ**ので別の id 空間にしてある。
 *   ★列は並べ替えを無効にしているので掴めないが、落とし先として現れることはある。
 */

export const PRODUCT_DND_PREFIX = 'prod-';
export const PINNED_DND_PREFIX = 'pin-';

export type DragIntent =
  | { kind: 'none' }
  /**
   * ★列（お気に入り）の中での並べ替え。
   * 🔴 これは**毎日いちばん最初に目が行く列**の順序なので、使う人が決められないといけない
   * （大王 2026-09-20「收藏里的商品…我可以按我最喜欢的排序任意排序才对」）。
   * 既定は後端が返す「使用頻度順」で、本人の好みは一切入らなかった。
   */
  | { kind: 'reorder-favorite'; fromIndex: number; toIndex: number }
  /** 分類ブロックの並び替え（画面の都合・localStorage に保存） */
  | { kind: 'reorder-category'; fromIndex: number; toIndex: number }
  /** 同じ分類の中で品目を並び替え（画面の都合） */
  | { kind: 'reorder-product'; catKey: string; fromIndex: number; toIndex: number };
// 🔴 分類をまたぐ付け替え（旧 `move-product`）はここから消した。入口は自前ドラッグ
//    （`useManualLayoutDrag` の見出しへ落とす → 確認バー → 取り消し可）に一本化。
//    こちらに残すと「確認なしで主档が変わる」第二の入口になる。

export interface DndCategory {
  key: string;
  items: Array<{ id: number }>;
}

const productIdOf = (id: string): number | null =>
  id.startsWith(PRODUCT_DND_PREFIX) ? Number(id.slice(PRODUCT_DND_PREFIX.length)) : null;

const pinnedIdOf = (id: string): number | null =>
  id.startsWith(PINNED_DND_PREFIX) ? Number(id.slice(PINNED_DND_PREFIX.length)) : null;

/** 落とし先の分類を求める。品目の上に落ちたならその品目が居る分類。 */
function categoryOfDropTarget(overId: string, cats: DndCategory[]): DndCategory | undefined {
  const pid = productIdOf(overId);
  if (pid !== null) return cats.find((c) => c.items.some((p) => p.id === pid));
  return cats.find((c) => c.key === overId);
}

export function resolveDragIntent(
  activeId: string,
  overId: string,
  cats: DndCategory[],
  /** ★列にいま並んでいる品目 id（順序どおり）。渡さなければ ★列の並べ替えは起きない */
  favoriteIds: number[] = []
): DragIntent {
  if (!activeId || !overId || activeId === overId) return { kind: 'none' };

  // ── ★列を掴んでいる。★列の中でだけ動かせる ──
  // ⚠️ 右側へ落としても**何もしない**。★列と右側には同じ品目が並ぶので、
  //    ここで分類の付け替えを起こすと「お気に入りを並べ替えたつもりが主档が変わった」になる。
  const activePinId = pinnedIdOf(activeId);
  if (activePinId !== null) {
    // ⚠️ 右側（`prod-`）へ落とした場合はここで `null` になり、下の `indexOf` が -1 を返して
    //    そのまま 'none' へ落ちる。**明示的な遮断は置かない** —— 置いても変異テストで
    //    1 例も落ちず（＝飾り）、二重に守っているという誤った安心のほうが有害だった。
    //    「★列から右側へ落としても分類は変わらない」は下の 2 行と test が守っている。
    const overPinId = pinnedIdOf(overId);
    const fromIndex = favoriteIds.indexOf(activePinId);
    const toIndex = overPinId === null ? -1 : favoriteIds.indexOf(overPinId);
    // ⚠️ `fromIndex === toIndex` は見ない —— 同じものへ落とす場合は関数の冒頭
    //    （`activeId === overId`）で既に弾かれており、変異テストで 1 例も落ちなかった＝飾り。
    if (fromIndex === -1 || toIndex === -1) return { kind: 'none' };
    return { kind: 'reorder-favorite', fromIndex, toIndex };
  }

  const activePid = productIdOf(activeId);
  if (activePid !== null) {
    const from = cats.find((c) => c.items.some((p) => p.id === activePid));
    const to = categoryOfDropTarget(overId, cats);
    if (!from || !to) return { kind: 'none' };

    if (from.key === to.key) {
      const overPid = productIdOf(overId);
      if (overPid === null) return { kind: 'none' }; // 自分の分類の見出しへ落とした＝何もしない
      const fromIndex = from.items.findIndex((p) => p.id === activePid);
      const toIndex = from.items.findIndex((p) => p.id === overPid);
      if (fromIndex === -1 || toIndex === -1 || fromIndex === toIndex) return { kind: 'none' };
      return { kind: 'reorder-product', catKey: from.key, fromIndex, toIndex };
    }
    return { kind: 'none' }; // 別の分類へ落とした：ここでは何もしない（付け替えは確認バー経由）
  }

  const fromIndex = cats.findIndex((c) => c.key === activeId);
  if (fromIndex === -1) return { kind: 'none' };
  const toCat = categoryOfDropTarget(overId, cats);
  if (!toCat) return { kind: 'none' };
  const toIndex = cats.findIndex((c) => c.key === toCat.key);
  if (toIndex === -1 || toIndex === fromIndex) return { kind: 'none' };
  return { kind: 'reorder-category', fromIndex, toIndex };
}
