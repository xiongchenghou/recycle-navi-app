import { create } from 'zustand';
import { toast } from 'sonner';
import type { Product, ProductCategory, MarketPrice } from '../types';
import { productApi } from '../api/products';
import { categoryApi } from '../api/categories';
import { marketPriceApi } from '../api/marketPrices';
import { getApiErrorMessage } from '../api/client';
import { resolveLocale, translate, type TranslationKey } from '../i18n';
import { useLayoutStore } from './useLayoutStore';

const ui = (key: TranslationKey) => translate(resolveLocale(useLayoutStore.getState().locale), key);

interface ProductState {
  products: Product[];
  categories: ProductCategory[];
  marketPrices: MarketPrice[];
  selectedCategory: string;
  showInactive: boolean;
  loading: boolean;

  fetchProducts: () => Promise<void>;
  fetchCategories: () => Promise<void>;
  fetchMarketPrices: () => Promise<void>;
  fetchAll: () => Promise<void>;
  setSelectedCategory: (cat: string) => void;
  setShowInactive: (show: boolean) => void;
}

export const useProductStore = create<ProductState>((set, get) => ({
  products: [],
  categories: [],
  marketPrices: [],
  selectedCategory: '',
  showInactive: false,
  loading: false,

  // 取得に失敗したときは黙って空にしない。
  // 3 つとも catch を空にしていたので、後端が落ちていても通信が切れていても
  // 「商品が 1 件も無い画面」が何食わぬ顔で出ていた — 消えたのかまだ来ていないのかが
  // 画面から判別できず、そのまま新規登録に走れてしまう。
  fetchProducts: async () => {
    const { showInactive } = get();
    try {
      const res = showInactive
        ? await productApi.getAllIncludeInactive()
        : await productApi.getAll();
      set({ products: res.data });
    } catch (err) {
      toast.error(getApiErrorMessage(err, ui('productList.loadProductsFailed')));
    }
  },

  fetchCategories: async () => {
    try {
      const res = await categoryApi.getAll();
      set({ categories: res.data });
    } catch (err) {
      toast.error(getApiErrorMessage(err, ui('productList.loadCategoriesFailed')));
    }
  },

  fetchMarketPrices: async () => {
    try {
      const res = await marketPriceApi.getLatestAll();
      set({ marketPrices: res.data });
    } catch (err) {
      toast.error(getApiErrorMessage(err, ui('productList.loadMarketPricesFailed')));
    }
  },

  fetchAll: async () => {
    set({ loading: true });
    const state = get();
    await Promise.all([
      state.fetchProducts(),
      state.fetchCategories(),
      state.fetchMarketPrices(),
    ]);
    set({ loading: false });
  },

  setSelectedCategory: (cat) => set({ selectedCategory: cat }),
  setShowInactive: (show) => set({ showInactive: show }),
}));
