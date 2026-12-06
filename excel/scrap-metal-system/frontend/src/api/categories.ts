import client from './client';
import type { ProductCategory } from '../types';

export const categoryApi = {
  getAll: () => client.get<ProductCategory[]>('/product-categories'),
  getAllIncludeInactive: () => client.get<ProductCategory[]>('/product-categories/all'),
  create: (data: Partial<ProductCategory>) =>
    client.post<ProductCategory>('/product-categories', data),
  update: (id: number, data: Partial<ProductCategory>) =>
    client.put<ProductCategory>(`/product-categories/${id}`, data),
  deactivate: (id: number) => client.put(`/product-categories/${id}/deactivate`),
  reorder: (orderedIds: number[]) =>
    client.put('/product-categories/reorder', orderedIds),
};
