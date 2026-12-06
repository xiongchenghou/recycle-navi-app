import { create } from 'zustand';
import { companySettingsApi, type CompanyNavigationDefaults } from '../api/companySettings';

interface CompanyNavigationDefaultsState {
  defaults: CompanyNavigationDefaults | null;
  loaded: boolean;
  loading: boolean;
  fetch: () => Promise<void>;
  replace: (defaults: CompanyNavigationDefaults) => void;
}

/**
 * 全社既定は localStorage に複製しない。個人設定と出どころを混ぜず、ログイン後に
 * 小さな専用端点から読む。取得に失敗しても navPrefs の内蔵既定で全入口を保つ。
 */
export const useCompanyNavigationDefaultsStore = create<CompanyNavigationDefaultsState>((set, get) => ({
  defaults: null,
  loaded: false,
  loading: false,
  fetch: async () => {
    if (get().loaded || get().loading) return;
    set({ loading: true });
    try {
      const response = await companySettingsApi.getNavigationDefaults();
      set({ defaults: response.data, loaded: true, loading: false });
    } catch {
      // サービス停止中や旧後端でもナビ自体は内蔵既定で使える。再 mount 時は再試行する。
      set({ loading: false });
    }
  },
  replace: (defaults) => set({ defaults, loaded: true, loading: false }),
}));
