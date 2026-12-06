import { create } from 'zustand';
import type { Product } from '../types';
import type { FieldOrderLinkStatus } from '../hooks/useFieldOrderTabs';

/**
 * 外場→開単タブ連携の状態（PC 全頁で 1 つ・{@code FieldOrderLink} が持つ）。
 *
 * <p>輪詢は Layout で回す（開単頁の外でも来場の札と「チン」を出す・大王 2026-10-17 問答卡）。
 * 開単頁はここから状態を読んで「外場同期：未接続」の小札を出し、手元の品目一覧（単価の変更を含む）を渡す。</p>
 */
interface FieldOrderLinkState {
  status: FieldOrderLinkStatus;
  retry: () => void;
  /** 開いている開単頁が渡した品目一覧。開単頁が閉じていれば null（FieldOrderLink が自分で読む） */
  products: Product[] | null;
  setLink: (status: FieldOrderLinkStatus, retry: () => void) => void;
  shareProducts: (products: Product[] | null) => void;
}

export const useFieldOrderLinkStore = create<FieldOrderLinkState>((set) => ({
  status: 'off',
  retry: () => {},
  products: null,
  setLink: (status, retry) => set({ status, retry }),
  shareProducts: (products) => set({ products }),
}));
