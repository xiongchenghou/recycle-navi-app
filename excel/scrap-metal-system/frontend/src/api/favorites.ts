import client from './client';
import type { FavoriteProduct } from '../types';

export const favoriteApi = {
  /** 获取操作员的常用商品列表 */
  getTopProducts: (operatorId: number, limit = 20) =>
    client.get<FavoriteProduct[]>(`/favorites/${operatorId}`, { params: { limit } }),

  /** 记录商品使用 */
  recordUse: (operatorId: number, productId: number) =>
    client.post<void>(`/favorites/${operatorId}/use/${productId}`),

  /** 切换收藏 */
  toggleFavorite: (operatorId: number, productId: number) =>
    client.post<FavoriteProduct>(`/favorites/${operatorId}/toggle/${productId}`),
};
