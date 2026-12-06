import { create } from 'zustand';
import { favoriteApi } from '../api/favorites';

interface FavoriteState {
  /** 已收藏的商品ID集合 */
  favoriteIds: Set<number>;
  /** 商品使用次数 */
  useCount: Map<number, number>;
  /** 常用商品ID列表(按使用频率排序) */
  frequentIds: number[];
  /** 是否已加载 */
  loaded: boolean;

  /** 从API加载收藏数据 */
  load: (operatorId: number) => Promise<void>;
  /** 切换收藏状态(乐观更新 + API同步) */
  toggle: (operatorId: number, productId: number) => void;
  /** 记录商品使用 */
  recordUse: (operatorId: number, productId: number) => void;
}

export const useFavoriteStore = create<FavoriteState>((set, get) => ({
  favoriteIds: new Set(),
  useCount: new Map(),
  frequentIds: [],
  loaded: false,

  load: async (operatorId: number) => {
    try {
      const res = await favoriteApi.getTopProducts(operatorId, 100);
      const favs = res.data || [];
      const ids = new Set<number>();
      const counts = new Map<number, number>();
      const frequent: number[] = [];
      favs.forEach(f => {
        if (f.isFavorited) ids.add(f.productId);
        counts.set(f.productId, f.useCount);
        frequent.push(f.productId);
      });
      set({ favoriteIds: ids, useCount: counts, frequentIds: frequent, loaded: true });
    } catch {
      // ignore
    }
  },

  toggle: (operatorId: number, productId: number) => {
    const { favoriteIds } = get();
    const wasFav = favoriteIds.has(productId);

    // Optimistic update
    const next = new Set(favoriteIds);
    if (wasFav) next.delete(productId); else next.add(productId);
    set({ favoriteIds: next });

    // API call
    favoriteApi.toggleFavorite(operatorId, productId).catch(() => {
      // Revert on error
      const revert = new Set(get().favoriteIds);
      if (wasFav) revert.add(productId); else revert.delete(productId);
      set({ favoriteIds: revert });
    });
  },

  recordUse: (operatorId: number, productId: number) => {
    favoriteApi.recordUse(operatorId, productId).catch(() => {});
  },
}));
